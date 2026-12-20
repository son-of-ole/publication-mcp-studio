-- Canonical publication schema. Also exported as NEON_PUBLICATION_SCHEMA_SQL.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.articles (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  title text NOT NULL,
  slug text NOT NULL UNIQUE,
  content_markdown text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  category text NULL,
  tags text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public.articles
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS category text NULL,
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS articles_category_idx ON public.articles (category);
CREATE INDEX IF NOT EXISTS articles_tags_gin_idx ON public.articles USING gin (tags);

CREATE TABLE IF NOT EXISTS public.publication_api_audit_log (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  action text NOT NULL,
  actor_label text NOT NULL,
  actor_type text NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}',
  route text NOT NULL,
  method text NOT NULL,
  article_id uuid NULL REFERENCES public.articles(id) ON DELETE SET NULL,
  article_slug text NULL,
  status text NOT NULL DEFAULT 'success',
  metadata jsonb NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.publication_api_tokens (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  label text NOT NULL,
  token_type text NOT NULL DEFAULT 'signed',
  scopes text[] NOT NULL DEFAULT '{}',
  profile_id text NULL,
  profile_label text NULL,
  profile_enabled_skill_ids text[] NOT NULL DEFAULT '{}',
  token_enabled_skill_ids text[] NULL,
  allow_profile_skill_overrides boolean NOT NULL DEFAULT false,
  issued_at timestamp with time zone NOT NULL,
  expires_at timestamp with time zone NOT NULL,
  revoked_at timestamp with time zone NULL,
  last_used_at timestamp with time zone NULL,
  last_used_route text NULL,
  last_used_method text NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public.publication_api_tokens
  ADD COLUMN IF NOT EXISTS profile_id text NULL,
  ADD COLUMN IF NOT EXISTS profile_label text NULL,
  ADD COLUMN IF NOT EXISTS profile_enabled_skill_ids text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS token_enabled_skill_ids text[] NULL,
  ADD COLUMN IF NOT EXISTS allow_profile_skill_overrides boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.publication_article_versions (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  article_id uuid NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
  version_number integer NOT NULL,
  source_action text NOT NULL,
  title text NOT NULL,
  slug text NOT NULL,
  content_markdown text NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  actor_label text NULL,
  actor_type text NULL,
  metadata jsonb NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  UNIQUE(article_id, version_number)
);

CREATE TABLE IF NOT EXISTS public.publication_media_assets (
  path text PRIMARY KEY,
  bucket text NOT NULL,
  public_url text NOT NULL,
  file_name text NOT NULL,
  content_type text NOT NULL,
  size_bytes bigint NULL,
  kind text NOT NULL CHECK (kind IN ('image', 'video', 'audio', 'document', 'other')),
  article_slug text NOT NULL,
  embed_markdown text NOT NULL DEFAULT '',
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE OR REPLACE FUNCTION update_modified_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ language 'plpgsql';

CREATE OR REPLACE FUNCTION public.publication_article_time_v1()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $time$
BEGIN
    -- Editorial notes and index repairs never change an edition's modification date.
    IF NEW.publication_event->>'sourceAction' = 'index.rebuild' OR
       (NEW.title = OLD.title AND NEW.slug = OLD.slug AND NEW.content_markdown = OLD.content_markdown
         AND NEW.status = OLD.status AND NEW.tags = OLD.tags AND NEW.category IS NOT DISTINCT FROM OLD.category
         AND NEW.metadata-'publicationReview'-'publicationHistory' = OLD.metadata-'publicationReview'-'publicationHistory') THEN
      NEW.updated_at = OLD.updated_at;
    ELSIF NEW.updated_at = OLD.updated_at THEN
      NEW.updated_at = now();
    END IF;
    RETURN NEW;
END;
$time$;
DROP TRIGGER IF EXISTS update_articles_modtime ON public.articles;
CREATE TRIGGER update_articles_modtime
  BEFORE UPDATE ON public.articles
  FOR EACH ROW EXECUTE FUNCTION public.publication_article_time_v1();

DROP TRIGGER IF EXISTS update_publication_api_tokens_modtime ON public.publication_api_tokens;
CREATE TRIGGER update_publication_api_tokens_modtime
  BEFORE UPDATE ON public.publication_api_tokens
  FOR EACH ROW EXECUTE PROCEDURE update_modified_column();

DROP TRIGGER IF EXISTS update_publication_media_assets_modtime ON public.publication_media_assets;
CREATE TRIGGER update_publication_media_assets_modtime
  BEFORE UPDATE ON public.publication_media_assets
  FOR EACH ROW EXECUTE PROCEDURE update_modified_column();

ALTER TABLE public.articles
  ADD COLUMN IF NOT EXISTS publication_card jsonb,
  ADD COLUMN IF NOT EXISTS publication_event jsonb;
CREATE INDEX IF NOT EXISTS articles_cursor_idx ON public.articles (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS articles_discovery_idx ON public.articles ((publication_card->>'publishedAt') DESC, slug) WHERE status='published';

-- The article row lock serializes version assignment. Any insert failure
-- aborts the article mutation in the same database transaction.
CREATE OR REPLACE FUNCTION public.publication_snapshot_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $snapshot$
BEGIN
  IF NEW.publication_event IS NOT NULL THEN
    INSERT INTO public.publication_article_versions (
      article_id, version_number, source_action, title, slug, content_markdown,
      status, actor_label, actor_type, metadata
    ) VALUES (
      NEW.id, 1 + coalesce((SELECT max(version_number) FROM public.publication_article_versions WHERE article_id=NEW.id),0),
      NEW.publication_event->>'sourceAction', NEW.title, NEW.slug, NEW.content_markdown,
      NEW.status, NEW.publication_event->>'actorLabel', NEW.publication_event->>'actorType',
      coalesce(NEW.publication_event->'metadata','{}'::jsonb) ||
        jsonb_build_object('articleMetadata',NEW.metadata-'publicationReview'-'publicationHistory','category',NEW.category,'tags',NEW.tags)
    );
  END IF;
  RETURN NEW;
END;
$snapshot$;
DROP TRIGGER IF EXISTS publication_snapshot ON public.articles;
CREATE TRIGGER publication_snapshot AFTER INSERT OR UPDATE OF publication_event ON public.articles
FOR EACH ROW EXECUTE FUNCTION public.publication_snapshot_v1();

-- A POST body avoids PostgREST URL limits on long Markdown and attachment fields.
CREATE OR REPLACE FUNCTION public.publication_update_v1(expected jsonb, replacement jsonb)
RETURNS SETOF public.articles LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $update$
  UPDATE public.articles AS a SET
    title=r.title, slug=r.slug, content_markdown=r.content_markdown,
    metadata=r.metadata, category=r.category, status=r.status, tags=r.tags,
    updated_at=r.updated_at, publication_event=r.publication_event, publication_card=r.publication_card
  FROM jsonb_populate_record(null::public.articles,expected) e,
       jsonb_populate_record(null::public.articles,replacement) r
  WHERE a.id=e.id AND a.title=e.title AND a.slug=e.slug
    AND a.content_markdown=e.content_markdown AND a.metadata=e.metadata
    AND a.status=e.status AND a.tags=e.tags AND a.category IS NOT DISTINCT FROM e.category
  RETURNING a.*;
$update$;
REVOKE EXECUTE ON FUNCTION public.publication_update_v1(jsonb,jsonb) FROM PUBLIC;

-- Lock both editions before committing the live snapshot. A stale review,
-- concurrent cancel, edit or withdrawal returns no row and changes neither.
CREATE OR REPLACE FUNCTION public.publication_revision_v1(original jsonb, revision jsonb, replacement jsonb, retired jsonb)
RETURNS SETOF public.articles LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $revision$
BEGIN
  PERFORM a.id FROM public.articles a, jsonb_populate_record(null::public.articles,revision) r
    WHERE a.id=r.id AND a.status='draft' AND a.title=r.title AND a.slug=r.slug
      AND a.content_markdown=r.content_markdown AND a.metadata=r.metadata
      AND a.tags=r.tags AND a.category IS NOT DISTINCT FROM r.category
    FOR UPDATE OF a;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY SELECT changed.* FROM public.publication_update_v1(original,replacement) AS changed;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM id FROM public.publication_update_v1(revision,retired);
  IF NOT FOUND THEN RAISE EXCEPTION 'Revision changed during publication'; END IF;
  RETURN;
END;
$revision$;
REVOKE EXECUTE ON FUNCTION public.publication_revision_v1(jsonb,jsonb,jsonb,jsonb) FROM PUBLIC;
CREATE INDEX IF NOT EXISTS articles_due_idx ON public.articles ((metadata->'publicationReview'->>'scheduledFor'))
  WHERE status='draft' AND (metadata->'publicationReview'->>'scheduledFor') IS NOT NULL;

CREATE OR REPLACE FUNCTION public.publication_catalog_v1(filters jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $catalog$
  WITH cards AS MATERIALIZED (
    SELECT coalesce(publication_card,jsonb_build_object(
      'title',title,'tags',tags,'category',category,'publishedAt',created_at,
      'readingMinutes',1,'description','','subtitle','','authors','[]'::jsonb,
      'collections','[]'::jsonb,'featured',false
    )) || jsonb_build_object('slug',slug,'updatedAt',updated_at) AS card
    FROM public.articles WHERE status='published'
  ), matches AS (
    SELECT card FROM cards
    WHERE (filters->>'exclude' IS NULL OR card->>'slug' <> filters->>'exclude')
      AND (filters->>'category' IS NULL OR card->>'category'=filters->>'category')
      AND (filters->>'author' IS NULL OR (card->'authors') ? (filters->>'author'))
      AND (filters->>'tag' IS NULL OR (card->'tags') ? (filters->>'tag'))
      AND (filters->>'collection' IS NULL OR (card->'collections') ? (filters->>'collection'))
      AND (filters->>'search' IS NULL OR strpos(lower(concat_ws(' ',card->>'title',card->>'subtitle',card->>'description',
        card->>'category',card->>'authors',card->>'collections',card->>'tags')), lower(filters->>'search')) > 0)
  ), page AS (
    SELECT card FROM matches
    ORDER BY CASE WHEN filters->>'recent'='true' THEN false ELSE (card->>'featured')::boolean END DESC,
        card->>'publishedAt' DESC, card->>'slug'
    LIMIT least(100,greatest(1,(filters->>'limit')::int)) OFFSET greatest(0,(filters->>'offset')::int)
  )
  SELECT jsonb_build_object(
    'articles',coalesce((SELECT jsonb_agg(card) FROM page),'[]'::jsonb),
    'total',(SELECT count(1) FROM matches),'limit',(filters->>'limit')::int,'offset',(filters->>'offset')::int,
    'tags',ARRAY(SELECT DISTINCT jsonb_array_elements_text(card->'tags') FROM cards ORDER BY 1 LIMIT 60),
    'categories',ARRAY(SELECT DISTINCT card->>'category' FROM cards WHERE card->>'category' IS NOT NULL ORDER BY 1 LIMIT 60),
    'collections',ARRAY(SELECT DISTINCT jsonb_array_elements_text(card->'collections') FROM cards ORDER BY 1 LIMIT 60)
  );
$catalog$;
REVOKE EXECUTE ON FUNCTION public.publication_catalog_v1(jsonb) FROM PUBLIC;
