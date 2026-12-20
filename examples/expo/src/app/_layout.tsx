import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { name, accent, paper, serif } from '@/reader'

export default function Layout() {
  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerTintColor: accent,
          headerStyle: { backgroundColor: paper },
          headerTitleStyle: { fontFamily: serif, fontSize: 22 },
          contentStyle: { backgroundColor: paper },
        }}
      >
        <Stack.Screen name="index" options={{ title: name }} />
        <Stack.Screen name="read/[slug]" options={{ title: 'Article' }} />
      </Stack>
    </>
  )
}
