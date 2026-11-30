// Read-only pass-through to SofaScore for the BTTS scanner app.
// Deployed as Supabase Edge Function "sofa-proxy" (verify_jwt = false).
// Only the two football endpoints the app needs are allowed, GET only.
const ALLOWED = [
  /^\/api\/v1\/sport\/football\/scheduled-events\/\d{4}-\d{2}-\d{2}$/,
  /^\/api\/v1\/team\/\d+\/events\/last\/\d+$/,
];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: CORS });

  const url = new URL(req.url);
  const i = url.pathname.indexOf('/api/v1/');
  const path = i >= 0 ? url.pathname.slice(i) : '';
  if (!ALLOWED.some((r) => r.test(path))) {
    return new Response('Not allowed', { status: 403, headers: CORS });
  }

  const upstream = await fetch(`https://api.sofascore.com${path}`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      'Referer': 'https://www.sofascore.com/',
      'Origin': 'https://www.sofascore.com',
      'Accept': 'application/json',
    },
  });

  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: {
      ...CORS,
      'Content-Type': 'application/json',
      'Cache-Control': path.includes('/team/') ? 'public, max-age=600' : 'public, max-age=120',
    },
  });
});
