import { router, useFocusEffect } from 'expo-router'
import { useCallback, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { usePublicationCatalog } from '@publication-mcp-studio/react/reader'
import { accent, configured, date, ink, origin, paper, publicLink, serif } from '@/reader'

const size = 12
export default function Directory() {
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [tag, setTag] = useState('')
  const [offset, setOffset] = useState(0)
  const list = useRef<FlatList>(null)
  const loaded = useRef(false)
  const { data, isLoading, refetch, error } = usePublicationCatalog({
    origin,
    enabled: configured,
    limit: size,
    offset,
    search,
    tag,
  })
  const reload = useRef(refetch)
  reload.current = refetch
  useFocusEffect(
    useCallback(() => {
      if (loaded.current) void reload.current()
      loaded.current = true
    }, []),
  )
  const page = (next: number) => {
    setOffset(next)
    list.current?.scrollToOffset({ offset: 0, animated: false })
  }
  function submit() {
    setSearch(input.trim())
    page(0)
  }
  if (!configured)
    return (
      <Text style={s.notice}>
        Set EXPO_PUBLIC_PUBLICATION_ORIGIN to your public website before building this app.
      </Text>
    )
  return (
    <SafeAreaView edges={['left', 'right', 'bottom']} style={s.safe}>
      <FlatList
        ref={list}
        data={data?.articles ?? []}
        keyExtractor={(item) => item.slug}
        contentContainerStyle={s.frame}
        refreshing={isLoading && !!data}
        onRefresh={refetch}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View>
            <View style={s.row}>
              <TextInput
                style={s.search}
                value={input}
                onChangeText={setInput}
                onSubmitEditing={submit}
                returnKeyType="search"
                placeholder="Titles, authors or topics"
                placeholderTextColor="#5c6769"
                accessibilityLabel="Search publications"
                maxLength={150}
              />
              <Pressable accessibilityRole="button" onPress={submit} style={s.button}>
                <Text style={s.buttonLabel}>Search</Text>
              </Pressable>
            </View>
            <View style={s.topics}>
              {[...new Set(['', ...(tag ? [tag] : []), ...(data?.tags.slice(0, 4) ?? [])])].map((topic) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: topic === tag }}
                  key={topic}
                  style={[s.topic, topic === tag && s.button]}
                  onPress={() => {
                    setTag(topic)
                    page(0)
                    if (!topic) {
                      setSearch('')
                      setInput('')
                    }
                  }}
                >
                  <Text style={topic === tag ? s.buttonLabel : s.link}>{topic || 'All'}</Text>
                </Pressable>
              ))}
            </View>
            {data && (
              <Text accessibilityLiveRegion="polite" style={s.count}>
                {data.total} {data.total === 1 ? 'article' : 'articles'}
              </Text>
            )}
          </View>
        }
        renderItem={({ item, index }) => {
          const image = item.image ? publicLink(item.image, item.slug) : undefined
          const open = () => {
            if (Platform.OS === 'web')
              window.location.assign('/publications/' + encodeURIComponent(item.slug))
            else router.push({ pathname: '/read/[slug]', params: { slug: item.slug } })
          }
          return (
            <Pressable
              onPress={open}
              accessibilityRole="link"
              accessibilityLabel={item.title}
              style={({ pressed }) => [s.card, pressed && s.pressed]}
            >
              {image && <Image source={{ uri: image }} style={s.image} />}
              <Text style={s.kicker}>
                {[item.featured ? 'Featured' : '', item.category || item.tags[0] || '']
                  .filter(Boolean)
                  .join('   ·   ')}
              </Text>
              <Text accessibilityRole="header" style={[s.title, index === 0 && s.lead]}>
                {item.title}
              </Text>
              <Text style={s.byline}>
                {[item.authors.join(', '), date(item.publishedAt), item.readingMinutes + ' min read']
                  .filter(Boolean)
                  .join('   ·   ')}
              </Text>
              {item.description ? <Text style={s.description}>{item.description}</Text> : null}
              <Text style={s.link}>Read article →</Text>
            </Pressable>
          )
        }}
        ListEmptyComponent={
          isLoading ? (
            <ActivityIndicator style={s.notice} color={accent} />
          ) : (
            <View style={s.notice}>
              <Text role="alert">{error?.message || 'No matching publications.'}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (error) void refetch()
                  else {
                    setInput('')
                    setSearch('')
                    setTag('')
                    page(0)
                  }
                }}
              >
                <Text style={s.link}>{error ? 'Try again' : 'Browse all articles'}</Text>
              </Pressable>
            </View>
          )
        }
        ListFooterComponent={
          data && data.total > size ? (
            <View style={s.row}>
              <Pressable disabled={!offset} accessibilityRole="button" onPress={() => page(offset - size)}>
                <Text style={[s.link, !offset && s.disabled]}>Previous</Text>
              </Pressable>
              <Text>
                {1 + offset / size} of {Math.ceil(data.total / size)}
              </Text>
              <Pressable
                disabled={offset + size >= data.total}
                accessibilityRole="button"
                onPress={() => page(offset + size)}
              >
                <Text style={[s.link, offset + size >= data.total && s.disabled]}>Next</Text>
              </Pressable>
            </View>
          ) : undefined
        }
      />
    </SafeAreaView>
  )
}
const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: paper },
  frame: { width: '100%', maxWidth: 850, alignSelf: 'center', padding: 20, paddingBottom: 60 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  search: {
    flex: 1,
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#c2cfca',
    borderRadius: 24,
    paddingHorizontal: 16,
    minHeight: 46,
    color: ink,
    backgroundColor: 'white',
  },
  button: {
    backgroundColor: accent,
    paddingHorizontal: 18,
    minHeight: 44,
    borderRadius: 24,
    justifyContent: 'center',
  },
  buttonLabel: { color: 'white', fontWeight: '600', fontSize: 14 },
  topics: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 14 },
  topic: {
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: 24,
    backgroundColor: '#e8f0ec',
  },
  count: { color: '#516461', marginBottom: 12 },
  card: { paddingVertical: 24, borderTopWidth: 1, borderColor: '#ced9d6', gap: 10 },
  kicker: { color: accent, textTransform: 'uppercase', letterSpacing: 1.5, fontSize: 12, fontWeight: '700' },
  title: { fontSize: 28, fontFamily: serif, letterSpacing: -0.9, color: ink },
  lead: { fontSize: 36, letterSpacing: -1.4 },
  byline: { color: '#47595a', fontSize: 14, lineHeight: 22 },
  image: { width: '100%', aspectRatio: 1.8, borderRadius: 8 },
  description: { fontSize: 18, lineHeight: 27, color: '#3a4c50', fontFamily: serif },
  link: { fontWeight: '600', color: accent, paddingVertical: 8 },
  pressed: { opacity: 0.65 },
  notice: { padding: 28, gap: 14 },
  disabled: { opacity: 0.4 },
})
