import express from 'express'
import { fileURLToPath } from 'node:url'
import { createPublicationWebsiteNodeHandler } from '@publication-mcp-studio/reader/node'
import { port, publicationOptions } from './config.mjs'

const app = express()
app.disable('x-powered-by')
// Optional custom React catalog. Everything else uses the server-rendered edition.
app.use('/explore', express.static(fileURLToPath(new URL('./vite/dist', import.meta.url))))
app.use(createPublicationWebsiteNodeHandler(publicationOptions()))
app.listen(port, process.env.HOST || '127.0.0.1', () => console.log('Publication website on port ' + port))
