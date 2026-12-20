import { buildPublicationDocumentIR } from './publication-document-ir'
import { getPublicationSkillWorkflow } from './publication-skills'
import {
  getPublicationPrompt,
  verifyPublicationMarkdown,
  runPublicationPreset,
} from './publication-verifiers'
import { PublicationApiError } from './errors'
import type { PublicationAuthContext, PublicationStore } from './types'

export async function resolvePublicationMarkdown(store: PublicationStore, input: Record<string, unknown>) {
  if (typeof input.markdown === 'string' && input.markdown.trim()) return input.markdown
  if (typeof input.identifier !== 'string' || !input.identifier.trim())
    throw new PublicationApiError(400, 'markdown_missing', 'Provide markdown or identifier.')
  const article = await store.getArticleByIdentifier(input.identifier)
  if (!article?.contentMarkdown)
    throw new PublicationApiError(404, 'article_markdown_missing', 'No Markdown found.')
  return article.contentMarkdown
}

export async function verifyPublicationDocument(
  store: PublicationStore,
  input: Record<string, unknown>,
  actor: PublicationAuthContext,
) {
  const markdown = await resolvePublicationMarkdown(store, input)
  const title = typeof input.fallbackTitle === 'string' ? input.fallbackTitle : ''
  const ir = buildPublicationDocumentIR(markdown, title)
  if (typeof input.presetId === 'string' && input.presetId.trim())
    return { preset: await runPublicationPreset(markdown, input.presetId.trim(), title, actor), ir }
  if (typeof input.verifierId === 'string' && input.verifierId.trim())
    return { result: await verifyPublicationMarkdown(markdown, input.verifierId.trim(), title, actor), ir }
  throw new PublicationApiError(400, 'verification_target_missing', 'Provide verifierId or presetId.')
}

export async function runPublicationSkillWorkflow(
  store: PublicationStore,
  args: Record<string, unknown>,
  auth: PublicationAuthContext,
) {
  const workflow = getPublicationSkillWorkflow(
    typeof args.workflowId === 'string' ? args.workflowId.trim() : '',
    auth,
  )
  const markdown = await resolvePublicationMarkdown(store, args)
  const fallbackTitle = typeof args.fallbackTitle === 'string' ? args.fallbackTitle : ''
  return {
    workflow,
    manifest: workflow.manifest,
    prompts: workflow.manifest.promptIds.map((promptId) => ({
      promptId,
      prompt: getPublicationPrompt(promptId, args, auth),
    })),
    resources: workflow.manifest.resourceUris.map((uri) => ({ uri })),
    verifierResults: await Promise.all(
      workflow.manifest.verifierIds.map(async (verifierId) => ({
        verifierId,
        result: await verifyPublicationMarkdown(markdown, verifierId, fallbackTitle, auth),
      })),
    ),
    presetResults: await Promise.all(
      workflow.manifest.presetIds.map(async (presetId) => ({
        presetId,
        result: await runPublicationPreset(markdown, presetId, fallbackTitle, auth),
      })),
    ),
    ir: buildPublicationDocumentIR(markdown, fallbackTitle),
  }
}
