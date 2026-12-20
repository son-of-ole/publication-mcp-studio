import { router, useLocalSearchParams } from 'expo-router'
import { marked, type Token, type Tokens } from 'marked'
import { useMemo, useState, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { usePublishedArticle } from '@publication-mcp-studio/react/reader'
import { accent, configured, date, ink, origin, paper, publicLink, serif } from '@/reader'

function Follow({ href, children, internal }: { href?: string; children: ReactNode; internal?: boolean }) {
  const [failed, setFailed] = useState(false)
  if (!href) return <Text>{children}</Text>
  const follow = () => {
    if (internal && Platform.OS !== 'web' && origin) {
      const url = new URL(href)
      const next = /^\/publications\/([a-z0-9_-]+)\/?$/.exec(url.pathname)?.[1]
      if (next && !url.hash && !url.search && url.origin === new URL(origin).origin) {
        router.push({ pathname: '/read/[slug]', params: { slug: next } })
        return
      }
    }
    void Linking.openURL(href).catch(() => setFailed(true))
  }
  return (
    <Text accessibilityRole="link" style={styles.link} onPress={follow}>
      {children}
      {failed ? ' (link unavailable)' : ''}
    </Text>
  )
}

function inline(tokens: Token[], slug: string): ReactNode {
  return tokens.map((token, index) => {
    if (token.type === 'br') return '\n'
    if (token.type === 'image' || token.type === 'link')
      return (
        <Follow internal key={index} href={publicLink(token.href, slug)}>
          {token.text || token.href}
        </Follow>
      )
    if (token.type === 'html') return null
    const children =
      'tokens' in token && token.tokens
        ? inline(token.tokens ?? [], slug)
        : 'text' in token
          ? token.text
          : token.raw
    return (
      <Text
        key={index}
        style={
          token.type === 'strong'
            ? styles.strong
            : token.type === 'em'
              ? styles.em
              : token.type === 'codespan'
                ? styles.code
                : token.type === 'del'
                  ? styles.deleted
                  : undefined
        }
      >
        {children}
      </Text>
    )
  })
}

function Blocks({ tokens, slug }: { tokens: Token[]; slug: string }) {
  return tokens.map((token, index) => {
    switch (token.type) {
      case 'heading':
        return (
          <Text key={index} accessibilityRole="header" style={styles.heading}>
            {inline(token.tokens ?? [], slug)}
          </Text>
        )
      case 'paragraph':
      case 'text': {
        const paragraph = token as Tokens.Paragraph
        if (paragraph.tokens?.length === 1 && paragraph.tokens[0].type === 'image') {
          const item = paragraph.tokens[0] as Tokens.Image
          const uri = publicLink(item.href, slug)
          return uri ? (
            <Image
              key={index}
              style={styles.figure}
              source={{ uri }}
              accessibilityLabel={item.text}
              resizeMode="contain"
            />
          ) : null
        }
        if (/^::\w+\{/.test(paragraph.text))
          return (
            <View key={index} style={styles.note}>
              <Follow href={publicLink('/publications/' + slug)}>
                View this figure or interactive block on the website
              </Follow>
            </View>
          )
        return (
          <Text selectable key={index} style={styles.text}>
            {paragraph.tokens ? inline(paragraph.tokens, slug) : paragraph.text}
          </Text>
        )
      }
      case 'blockquote':
        return (
          <View style={styles.note} key={index}>
            <Blocks tokens={token.tokens ?? []} slug={slug} />
          </View>
        )
      case 'list':
        return (
          <View key={index}>
            {(token as Tokens.List).items.map((item, i) => (
              <View key={i} style={styles.row}>
                <Text style={styles.text}>{token.ordered ? i + Number(token.start) + '.' : '•'}</Text>
                <View style={styles.item}>
                  <Blocks tokens={item.tokens} slug={slug} />
                </View>
              </View>
            ))}
          </View>
        )
      case 'code':
        return (
          <Text selectable key={index} style={[styles.code, styles.note]}>
            {token.text}
          </Text>
        )
      case 'table': {
        const table = token as Tokens.Table
        return (
          <ScrollView key={index} horizontal>
            <View>
              {[table.header, ...table.rows].map((row, i) => (
                <View key={i} style={styles.row}>
                  {row.map((cell, j) => (
                    <Text key={j} style={[styles.cell, i === 0 && styles.strong]}>
                      {inline(cell.tokens, slug)}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>
        )
      }
      case 'hr':
        return <View key={index} style={styles.rule} />
      default:
        return null
    }
  })
}

export default function Article() {
  const { slug } = useLocalSearchParams<{ slug: string }>()
  const { data, isLoading, error, refetch } = usePublishedArticle(slug, { origin, enabled: configured })
  const tokens = useMemo(
    () =>
      marked.lexer(
        (data?.article.contentMarkdown || '').replace(/^---\s*\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n)?/, ''),
      ),
    [data],
  )
  if (!data)
    return isLoading ? (
      <ActivityIndicator color={accent} style={styles.notice} />
    ) : (
      <View style={styles.notice}>
        <Text role="alert">{error?.message || 'This publication is unavailable.'}</Text>
        <Pressable accessibilityRole="button" onPress={refetch}>
          <Text style={styles.link}>Try again</Text>
        </Pressable>
      </View>
    )
  const { article, card } = data
  const image = card.image ? publicLink(card.image, slug) : undefined
  return (
    <SafeAreaView edges={['left', 'right', 'bottom']} style={styles.safe}>
      <ScrollView
        contentContainerStyle={styles.frame}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} />}
      >
        <Text style={styles.kicker}>{card.category || card.tags.join('   ·   ')}</Text>
        <Text accessibilityRole="header" selectable style={styles.title}>
          {card.title}
        </Text>
        {card.subtitle ? <Text style={styles.text}>{card.subtitle}</Text> : null}
        <Text style={styles.byline}>
          {[card.authors.join(', '), date(card.publishedAt), card.readingMinutes + ' min read']
            .filter(Boolean)
            .join('   ·   ')}
        </Text>
        <View style={styles.links}>
          <Follow href={publicLink('/publications/' + slug)}>Full web edition ↗</Follow>
          <Follow href={publicLink('/publications/' + slug + '.md')}>Markdown ↗</Follow>
        </View>
        {image && <Image source={{ uri: image }} style={styles.figure} resizeMode="contain" />}
        <Blocks slug={slug} tokens={tokens} />
        {article.metadata.attachments.length > 0 && (
          <Text accessibilityRole="header" style={styles.heading}>
            Supporting materials
          </Text>
        )}
        {article.metadata.attachments.map((item) => (
          <View key={item.id} style={styles.note}>
            <Follow href={publicLink(item.url, slug)}>{item.label}</Follow>
            {item.description ? <Text style={styles.text}>{item.description}</Text> : null}
            {item.textContent ? (
              <Text selectable style={styles.code}>
                {item.textContent}
              </Text>
            ) : null}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  )
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: paper },
  frame: { width: '100%', maxWidth: 800, alignSelf: 'center', padding: 22, paddingBottom: 74, gap: 14 },
  kicker: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', color: accent, letterSpacing: 1.4 },
  title: { fontSize: 36, color: ink, letterSpacing: -1.4, fontFamily: serif },
  byline: { fontSize: 14, lineHeight: 22, color: '#47595a' },
  heading: { fontSize: 27, letterSpacing: -0.6, fontFamily: serif, color: ink, marginTop: 14 },
  text: { fontFamily: serif, fontSize: 19, lineHeight: 30, color: ink },
  link: { fontSize: 16, color: accent, fontWeight: '600', textDecorationLine: 'underline', lineHeight: 25 },
  links: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 18,
    paddingVertical: 12,
    borderBottomColor: '#c8d7d2',
    borderBottomWidth: 1,
  },
  figure: { width: '100%', aspectRatio: 1.7 },
  note: { padding: 14, borderLeftWidth: 2, borderColor: accent, backgroundColor: '#edf4f1', gap: 10 },
  strong: { fontWeight: 'bold' },
  em: { fontStyle: 'italic' },
  deleted: { textDecorationLine: 'line-through' },
  code: { fontFamily: 'monospace', fontSize: 15, lineHeight: 23, color: ink },
  row: { flexDirection: 'row', gap: 10 },
  cell: { width: 116, paddingVertical: 9, borderBottomWidth: 1, borderColor: '#ced9d6', color: ink },
  item: { flex: 1 },
  rule: { borderTopWidth: 1, borderColor: '#ced9d6' },
  notice: { padding: 24, gap: 16 },
})
