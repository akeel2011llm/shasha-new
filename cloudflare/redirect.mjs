export default {
  fetch(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    const incoming = new URL(request.url);
    const destination = new URL('https://shasha1.vercel.app/');
    destination.pathname = incoming.pathname;
    destination.search = incoming.search;
    return new Response(null, {
      status: 307,
      headers: { Location: destination.href, 'Cache-Control': 'no-store' },
    });
  },
};
