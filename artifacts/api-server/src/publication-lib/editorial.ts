import type { Request } from 'express'
import {
  runDuePublications,
  type EditorialOptions,
  type PublicationPlatform,
} from '@publication-mcp-studio/platform'
import { logger } from '../lib/logger.js'

/** Email is optional, fixed to an operator-configured destination and never sent by the website. */
export function editorialOptions(req?: Request, env: NodeJS.ProcessEnv = process.env): EditorialOptions {
  const origin = env.PUBLICATION_ENGINE_ORIGIN || (req ? req.protocol + '://' + req.get('host') : '')
  const options: EditorialOptions = { reviewUrl: origin + '/api/publications/review' }
  const {
    PUBLICATION_SMTP_URL: smtp,
    PUBLICATION_REVIEW_EMAIL_TO: to,
    PUBLICATION_REVIEW_EMAIL_FROM: from,
  } = env
  if (smtp && from && to) {
    options.notify = async (notice) => {
      const { default: mail } = await import('nodemailer')
      const transport = mail.createTransport(smtp, { disableFileAccess: true, disableUrlAccess: true })
      const action = notice.action.replaceAll('_', ' ')
      const link = notice.reviewUrl
        ? '\n\nOpen this private review\n' +
          notice.reviewUrl +
          '\n\nOnly share this link with the intended reviewer.'
        : ''
      await transport.sendMail({
        from,
        to,
        subject: 'Publication ' + action + ' — ' + notice.title.slice(0, 150),
        text:
          [notice.title, action + ' by ' + notice.actor, notice.scheduledFor || notice.at].join('\n') + link,
      })
    }
  }
  return options
}

/** Only the private engine runs the scheduler. Across replicas each publication is conditional. */
export function startPublicationWorker(platform: PublicationPlatform, intervalMs = 30_000) {
  let running: Promise<void> | undefined
  const tick = () => {
    if (running) return
    running = runDuePublications(platform, editorialOptions())
      .then((results) => {
        for (const item of results) {
          if (item.status === 'failed' || item.notification === 'failed')
            logger.warn(item, 'Scheduled publication needs attention')
          else logger.info(item, 'Scheduled publication checked')
        }
      })
      .catch(() => {
        logger.error('Publication scheduler could not reach the store. Pending work will retry.')
      })
      .finally(() => {
        running = undefined
      })
  }
  const timer = setInterval(tick, intervalMs)
  timer.unref()
  tick()
  return async () => {
    clearInterval(timer)
    await running
  }
}
