import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

export async function startExpoServer(project, webPort, env) {
  const server = spawn(process.execPath, ['node_modules/expo/bin/cli', 'serve', '--port', String(webPort)], {
    cwd: project,
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  async function close() {
    if (server.exitCode !== null || server.signalCode) return
    const exited = once(server, 'exit')
    server.kill('SIGTERM')
    const deadline = setTimeout(() => server.kill('SIGKILL'), 5000)
    try {
      await exited
    } finally {
      clearTimeout(deadline)
    }
  }
  try {
    for (let count = 0; count < 80 && server.exitCode === null; count++) {
      const ready = await fetch('http://127.0.0.1:' + webPort + '/healthz', {
        signal: AbortSignal.timeout(2000),
      }).catch(() => null)
      await ready?.body?.cancel()
      if (ready?.ok) return { close }
      await delay(250)
    }
    throw new Error('Expo server did not become ready.')
  } catch (error) {
    await close()
    throw error
  }
}
