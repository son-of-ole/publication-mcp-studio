// Keep web requests on server-rendered URLs. Native navigation stays in the app.
export default function middleware(request: Request) {
  const { pathname, search } = new URL(request.url)
  const article = /^\/read\/([\w-]+)\/?$/.exec(pathname)
  if ((request.method === 'GET' || request.method === 'HEAD') && (pathname === '/' || article)) {
    const target = article ? '/publications/' + article[1] : '/publications'
    return new Response(null, {
      status: 302,
      headers: { Location: target + search, 'Cache-Control': 'no-store' },
    })
  }
}
