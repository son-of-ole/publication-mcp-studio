import { Platform } from 'react-native'
import { createPublicationReader } from '@publication-mcp-studio/client/reader'

export const origin =
  Platform.OS === 'web'
    ? undefined
    : process.env.EXPO_PUBLIC_PUBLICATION_ORIGIN ||
      (__DEV__ ? (Platform.OS === 'android' ? 'http://10.0.2.2:8082' : 'http://127.0.0.1:8082') : undefined)
export const configured = Platform.OS === 'web' || Boolean(origin)
export const name = process.env.EXPO_PUBLIC_PUBLICATION_NAME || 'Publications'
export const accent = '#106658'
export const ink = '#17252b'
export const paper = '#fcfcf9'
export const serif = Platform.select({ ios: 'Georgia', android: 'serif', web: 'Georgia, serif' })

export function publicLink(value: string, slug?: string) {
  try {
    return createPublicationReader({ origin }).resolveUrl(value, slug)
  } catch {
    return undefined
  }
}
export function date(value: string) {
  return new Date(value).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
}
