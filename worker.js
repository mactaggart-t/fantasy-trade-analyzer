// Cloudflare Worker: serves the analyzer page (from /public) and a thin proxy to ESPN's fantasy API.
// The proxy only adds ESPN cookies and CORS; it does not parse or store anything.
const ESPN = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons';

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    // Shareable links: the analyzed league data is stored in KV under an unguessable id.
    if (u.pathname === '/api/save' && req.method === 'POST') {
      if (!env.LEAGUES) return new Response('KV not configured', { status: 503 });
      const body = await req.text();
      if (body.length > 4e6 || !body.startsWith('{"settings"')) return new Response('Bad data', { status: 400 });
      const id = [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, '0')).join('');
      await env.LEAGUES.put(id, body);
      return Response.json({ id });
    }
    if (u.pathname.startsWith('/api/league/')) {
      const id = u.pathname.slice(12), v = /^[a-f0-9]{16}$/.test(id) && env.LEAGUES ? await env.LEAGUES.get(id) : null;
      return v ? new Response(v, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } })
               : new Response('Not found', { status: 404 });
    }
    if (u.pathname.startsWith('/api/sleeper/')) {
      const apiPath = u.pathname.slice('/api/sleeper/'.length);
      if (!/^[a-zA-Z0-9_\/.-]+$/.test(apiPath)) return new Response('Bad request', { status: 400 });
      const sleeperUrl = `https://api.sleeper.app/v1/${apiPath}`;
      const response = await fetch(sleeperUrl, { headers: { Accept: 'application/json' }, cf: { cacheTtl: 300, cacheEverything: true } });
      return new Response(response.body, {
        status: response.status,
        headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' },
      });
    }
    if (u.pathname !== '/espn') return env.ASSETS.fetch(req); // static page

    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type',
      'Vary': 'Origin',
    };
    const fail = (s, m) => new Response(m, { status: s, headers: cors });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return fail(405, 'POST only');
    if (env.ALLOWED_ORIGIN && origin && origin !== env.ALLOWED_ORIGIN) return fail(403, 'Origin not allowed');

    let b;
    try { b = await req.json(); } catch { return fail(400, 'Bad JSON'); }
    const { leagueId, year, kind, query, filter, swid, s2 } = b;
    if (!/^\d{1,12}$/.test(String(leagueId || '')) || !/^20\d\d$/.test(String(year)) ||
        !['league', 'comm'].includes(kind) || !/^[\w=&.-]{1,300}$/.test(query || '')) return fail(400, 'Bad request');

    const url = `${ESPN}/${year}/segments/0/leagues/${leagueId}${kind === 'comm' ? '/communication/' : ''}?${query}`;
    const headers = { 'User-Agent': 'Mozilla/5.0 (compatible; trade-analyzer)', Accept: 'application/json' };

    let sw = swid, s = s2;
    // Optional: cookies saved as Worker secrets are used only for the league named in LEAGUE_ID.
    if (!sw && !s && env.ESPN_SWID && env.ESPN_S2 && String(leagueId) === env.LEAGUE_ID) { sw = env.ESPN_SWID; s = env.ESPN_S2; }
    if (sw && s) {
      if (/[\r\n;]/.test(sw + s)) return fail(400, 'Bad cookie');
      headers.Cookie = `SWID=${sw}; espn_s2=${s}`;
    }
    if (filter && filter.length < 2000) headers['x-fantasy-filter'] = filter;

    const r = await fetch(url, { headers });
    return new Response(r.body, { status: r.status, headers: { ...cors, 'content-type': 'application/json' } });
  },
};
