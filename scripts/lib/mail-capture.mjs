import { createServer } from 'node:net'
import { once } from 'node:events'

// Minimal loopback SMTP receiver for integration tests. No relay or outbound delivery.
export async function mailCapture() {
  const messages = []
  const sockets = new Set()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
    socket.setTimeout(10000, () => socket.destroy())
    socket.setEncoding('utf8')
    socket.write('220 test.invalid local capture\r\n')
    let buffer = '',
      data = null
    socket.on('data', (chunk) => {
      buffer += chunk
      while (buffer.includes('\r\n')) {
        const end = buffer.indexOf('\r\n')
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (data !== null) {
          if (line === '.') {
            messages.push(data.replaceAll('=\r\n', '').replaceAll('=3D', '='))
            data = null
            socket.write('250 OK\r\n')
          } else data += line + '\r\n'
        } else if (line === 'DATA') {
          data = ''
          socket.write('354 end with dot\r\n')
        } else if (line === 'QUIT') socket.end('221 closing\r\n')
        else if (/^(?:EHLO |HELO |MAIL FROM:|RCPT TO:|RSET)/.test(line)) socket.write('250 OK\r\n')
        else socket.write('502 unsupported\r\n')
      }
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    messages,
    url: 'smtp://127.0.0.1:' + server.address().port,
    async close() {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
