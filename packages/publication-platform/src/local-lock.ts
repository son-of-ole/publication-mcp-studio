import { lock } from 'proper-lockfile'

const mutations = new Map<string, Promise<void>>()

/** The engine, scheduler, CLI and backup process may share a local data directory. */
export async function withLocalPublicationLock<T>(stateDir: string, work: () => Promise<T>) {
  const queued = (mutations.get(stateDir) ?? Promise.resolve()).then(async () => {
    const release = await lock(stateDir, {
      stale: 30_000,
      update: 10_000,
      retries: { retries: 30, minTimeout: 20, maxTimeout: 400, factor: 1.5, randomize: true },
    })
    try {
      return await work()
    } finally {
      await release()
    }
  })
  const ready = queued.then(
    () => undefined,
    () => undefined,
  )
  mutations.set(stateDir, ready)
  try {
    return await queued
  } finally {
    if (mutations.get(stateDir) === ready) mutations.delete(stateDir)
  }
}
