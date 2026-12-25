// Deliberately serve only the browser experiment, never scripts, logs or tests.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { pathToFileURL } from 'node:url'

const permitted = /^\/(?:index\.html|style\.css|src\/(?:(?:scan|tracking|ui|view|vision)\/)?[a-z-]+\.js)$/

const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
}
export function serve(port = 4173) {
  const server = createServer(async (req, res) => {
    const path = req.url === '/' ? '/index.html' : req.url
    if (!['GET', 'HEAD'].includes(req.method) || !permitted.test(path)) {
      res.writeHead(404).end()
      return
    }
    try {
      const data = await readFile(new URL('.' + path, import.meta.url))
      res.writeHead(200, {
        'Content-Type': types[extname(path)],
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; media-src 'self' blob:; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      })
      res.end(data)
    } catch {
      res.writeHead(404).end()
    }
  })
  return server.listen(port, '127.0.0.1')
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  serve()
    .once('listening', () => console.log('http://localhost:4173'))
    .once('error', (err) => {
      if (err.code !== 'EADDRINUSE') throw err
      console.error('Port 4173 is busy. Check http://localhost:4173 for a running copy of the app.')
      process.exitCode = 1
    })
}
