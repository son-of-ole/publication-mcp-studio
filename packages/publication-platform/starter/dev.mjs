import { spawn } from 'node:child_process'

// The reader runs in its own process with no engine configuration.
const engine = spawn(process.execPath, ['--env-file=.env.engine', 'engine.mjs'], { stdio: 'inherit' })
const website = spawn(process.execPath, ['website.mjs'], {
  stdio: 'inherit',
  env: {
    PUBLICATION_SITE_URL: process.env.PUBLICATION_SITE_URL,
    PUBLICATION_PUBLISHED_ORIGIN: process.env.PUBLICATION_PUBLISHED_ORIGIN,
    NODE_ENV: 'development',
  },
})
let stopped = false
function stop(code) {
  if (stopped) return
  stopped = true
  process.exitCode = code
  for (const child of [engine, website])
    if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM')
}
for (const child of [engine, website]) child.on('exit', (code) => stop(code ?? 1))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0))
