// Read-only proxy to football-data.org (v4) for the BTTS scanner app.
// Deployed as Supabase Edge Function "sofa-proxy" (verify_jwt = false).
// The API key lives in the FOOTBALL_DATA_KEY function secret, never in the browser.
// Only the two endpoints the app needs are allowed, GET only. Responses are cached
// in memory to stay under the free plan's 10 requests/minute.

const ALLOWED: { path: RegExp; params: string[]; ttl: number }[] = [
  { path: /^\/v4\/matches$/, params: ['dateFrom', 'dateTo'], ttl: 120 },
  { path: /^\/v4\/competitions\/[A-Z0-9]+\/matches$/, params: ['status'], ttl: 600 },
];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Expose-Headers': 'X-RequestCounter-Reset',
};

const cache = new Map<string, { until: number; status: number; body: string }>();

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: CORS });

  const key = Deno.env.get('FOOTBALL_DATA_KEY');
  if (!key) return json(500, { message: 'FOOTBALL_DATA_KEY secret is not set' });

  const url = new URL(req.url);
  const i = url.pathname.indexOf('/v4/');
  const path = i >= 0 ? url.pathname.slice(i) : '';
  const rule = ALLOWED.find((r) => r.path.test(path));
  if (!rule) return json(403, { message: 'Not allowed' });

  const qs = new URLSearchParams();
  for (const p of rule.params) {
    const v = url.searchParams.get(p);
    if (v && /^[A-Za-z0-9-]+$/.test(v)) qs.set(p, v);
  }
  const target = `https://api.football-data.org${path}${qs.size ? '?' + qs : ''}`;

  const hit = cache.get(target);
  if (hit && hit.until > Date.now()) return reply(hit.status, hit.body, rule.ttl);

  const upstream = await fetch(target, { headers: { 'X-Auth-Token': key } });
  const body = await upstream.text();
  if (upstream.ok) {
    cache.set(target, { until: Date.now() + rule.ttl * 1000, status: 200, body });
  } else {
    console.log('upstream', upstream.status, target, body.slice(0, 200));
  }
  const extra: Record<string, string> = {};
  const reset = upstream.headers.get('X-RequestCounter-Reset');
  if (reset) extra['X-RequestCounter-Reset'] = reset;
  return reply(upstream.status, body, upstream.ok ? rule.ttl : 0, extra);
});

function reply(status: number, body: string, ttl: number, extra: Record<string, string> = {}) {
  return new Response(body, {
    status,
    headers: {
      ...CORS,
      ...extra,
      'Content-Type': 'application/json',
      'Cache-Control': ttl ? `public, max-age=${ttl}` : 'no-store',
    },
  });
}

function json(status: number, obj: unknown) {
  return reply(status, JSON.stringify(obj), 0);
}
