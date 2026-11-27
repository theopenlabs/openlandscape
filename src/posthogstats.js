// PostHog, read back for the admin Growth page (src/admin.js): people and time on site per day, the path through the website,
// live now, one-page visits, angry clicks, recordings, most viewed pages, browsers and the most clicked things on Home and Pricing.
// The server asks PostHog's query API (HogQL) with a personal API key that can only read (scope query:read, this project).
// POSTHOG_PERSONAL_KEY and POSTHOG_PROJECT_ID live in /etc/openpipeline.env only; without them everything here is off and Growth
// says "PostHog is not connected". Answers are kept 10 minutes (a failure 1 minute), and each question waits at most a few
// seconds, so Growth stays fast. Heatmaps have no read API: Growth shows the most clicked things and links to PostHog's Heatmaps page.
// Left out: test accounts (test_account on the PostHog person) and the accounts passed in `skip` (the admins' own and test, as u<id>).
// Only the live site: pages opened on the website's and the dashboard's own addresses (PUBLIC_URL, DASHBOARD_URL). A copy run on
// someone's computer with the PostHog key sends its visits to the same project (23 Nov 2026: "localhost" was 4 of the week's people).
// The two addresses are told apart (`dash`): "/" is the Home page on the website and the app's first screen on the dashboard, so
// they are never added together, and Home's clicks are the website's only.
// Privacy: signed-in addresses reach PostHog already cut to /drugs/:id and their clicks keep no words (src/analytics.js), so nothing
// read here names a drug, company or landscape a signed-in person looked at.
const KEY = () => process.env.POSTHOG_PERSONAL_KEY || '';
const PROJECT = () => String(process.env.POSTHOG_PROJECT_ID || '').trim();
// The app's address (eu.posthog.com), not the one events go to (eu.i.posthog.com). POSTHOG_API_HOST overrides it.
const APP = () => (process.env.POSTHOG_API_HOST || (process.env.POSTHOG_HOST || 'https://eu.i.posthog.com').replace('.i.posthog.com', '.posthog.com')).replace(/\/$/, '');
export const phReadEnabled = () => !!(KEY() && /^\d+$/.test(PROJECT()));
export const phLinks = () => ({ home: `${APP()}/project/${PROJECT()}`, replay: `${APP()}/project/${PROJECT()}/replay/home`, heatmaps: `${APP()}/project/${PROJECT()}/heatmaps`,
  web: `${APP()}/project/${PROJECT()}/web` });

const TTL = 10 * 60e3, FAIL_TTL = 60e3, WAIT = 6000;
const cache = new Map();   // days -> { at, ttl, data }
export const clearPhCache = () => cache.clear();

async function hogql(query) {
  const r = await fetch(`${APP()}/api/projects/${PROJECT()}/query/`, {
    method: 'POST', headers: { authorization: `Bearer ${KEY()}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(WAIT),
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query }, name: 'admin growth' }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${r.status} ${String(body.detail || body.error || '').slice(0, 160)}`);
  return body.results || [];
}

const isoDay = (d = new Date()) => d.toISOString().slice(0, 10);
const addDays = (s, k) => isoDay(new Date(Date.parse(s + 'T00:00:00Z') + k * 864e5));
const num = x => Number(x || 0);
const hostOf = u => { try { return new URL(u).host.toLowerCase(); } catch { return ''; } };
const SITE = () => hostOf(process.env.PUBLIC_URL), DASH = () => hostOf(process.env.DASHBOARD_URL);

// Every question, for the latest `days` days (today included) next to the `days` before. `skip`: account numbers to leave out.
export function questions(days, skip = [], today = isoDay()) {
  const from = addDays(today, -(days - 1)), pfrom = addDays(from, -days);
  const ids = [...new Set(skip.map(Number).filter(Number.isInteger))].map(i => `'u${i}'`).join(',');
  // Events from a browser carry the address they happened on ($host); the server's own (signed_up, paid, …) carry none.
  const hosts = [SITE(), SITE() && 'www.' + SITE(), DASH()].filter(Boolean).map(h => `'${h.replace(/[^a-z0-9.:-]/g, '')}'`).join(',');
  const out = `ifNull(toString(person.properties.test_account), '') NOT IN ('true', '1')${ids ? ` AND person_id NOT IN (SELECT person_id FROM person_distinct_ids WHERE distinct_id IN (${ids}))` : ''}${hosts ? ` AND (properties.$host IS NULL OR properties.$host IN (${hosts}))` : ''}`;
  const web = "properties.$lib = 'web'";   // from a browser, not sent by our server
  const dash = DASH() ? `properties.$host = '${DASH().replace(/[^a-z0-9.:-]/g, '')}'` : '0';
  const since = d => `timestamp >= toDateTime('${d} 00:00:00')`;
  // A data page: a landscape, drug, company, disease or target page, or a search or kept landscape in the dashboard (/search, /l/12).
  // Until 23 Nov 2026 only /landscapes and /drugs counted, so someone reading disease pages "left without opening" anything.
  const deep = "match(properties.$pathname, '^/(app/)?((landscapes|drugs|companies|diseases|targets|l)/.|search)')";
  return {
    from, pfrom,
    daily: `SELECT toString(toDate(timestamp)) AS d, uniq(person_id) FROM events WHERE event = '$pageview' AND ${since(pfrom)} AND ${out} GROUP BY d`,
    people: `SELECT uniqIf(person_id, ${since(from)}), uniqIf(person_id, timestamp < toDateTime('${from} 00:00:00')) FROM events WHERE event = '$pageview' AND ${since(pfrom)} AND ${out}`,
    sessions: `SELECT d, count(), avg(dur), countIf(pv = 1) FROM (SELECT $session_id AS s, toString(toDate(min(timestamp))) AS d, dateDiff('second', min(timestamp), max(timestamp)) AS dur,
      countIf(event = '$pageview') AS pv FROM events WHERE ${since(pfrom)} AND $session_id IS NOT NULL AND $session_id != '' AND ${out} GROUP BY s) GROUP BY d`,
    path: `SELECT uniqIf(person_id, event = '$pageview'), uniqIf(person_id, event = '$pageview' AND ${deep}), uniqIf(person_id, event = '$pageview' AND properties.$pathname LIKE '/pricing%'),
      uniqIf(person_id, event = 'checkout_started'), uniqIf(person_id, event = 'paid') FROM events WHERE ${since(from)} AND ${out}`,
    live: `SELECT uniq(person_id) FROM events WHERE timestamp > now() - INTERVAL 5 MINUTE AND ${web} AND ${out}`,
    angry: `SELECT properties.$pathname AS p, count() AS c FROM events WHERE event = '$rageclick' AND ${since(from)} AND ${out} GROUP BY p ORDER BY c DESC LIMIT 5`,
    // start_time: the field PostHog's query API has (min_first_timestamp, used until 23 Nov 2026, is not one, so the count was always "–").
    recordings: `SELECT count(DISTINCT session_id) FROM session_replay_events WHERE start_time >= toDateTime('${from} 00:00:00')${hosts ? ` AND domain(first_url) IN (${hosts})` : ''}${ids ? ` AND distinct_id NOT IN (${ids})` : ''}`,
    viewed: `SELECT properties.$pathname AS p, count() AS c, ${dash} AS dash FROM events WHERE event = '$pageview' AND ${since(from)} AND ${out} GROUP BY p, dash ORDER BY c DESC LIMIT 8`,
    stay: `SELECT properties.$prev_pageview_pathname AS p, avg(toFloat(properties.$prev_pageview_duration)), ${dash} AS dash FROM events WHERE event IN ('$pageview', '$pageleave') AND ${since(from)}
      AND properties.$prev_pageview_duration IS NOT NULL AND ${out} GROUP BY p, dash`,
    browsers: `SELECT properties.$browser AS b, uniq($session_id) AS c FROM events WHERE event = '$pageview' AND ${since(from)} AND ${out} GROUP BY b ORDER BY c DESC LIMIT 8`,
    clicks: `SELECT properties.$pathname AS p, ifNull(properties.$el_text, '') AS t, count() AS c FROM events WHERE event = '$autocapture' AND properties.$event_type = 'click'
      AND properties.$pathname IN ('/', '/pricing') AND NOT (${dash}) AND ${since(from)} AND ${out} GROUP BY p, t ORDER BY c DESC LIMIT 30`,
  };
}

// Ask everything at once; a question that fails leaves its part empty (null) instead of failing the rest.
async function ask(days, skip, today) {
  const q = questions(days, skip, today), names = Object.keys(q).filter(k => !['from', 'pfrom'].includes(k));
  const got = await Promise.allSettled(names.map(k => hogql(q[k])));
  const r = Object.fromEntries(names.map((k, i) => [k, got[i].status === 'fulfilled' ? got[i].value : null]));
  if (names.every(k => r[k] === null)) throw got[0].reason;
  const span = (start, n) => Array.from({ length: n }, (_, i) => addDays(start, i));
  const now = span(q.from, days), last = span(q.pfrom, days);
  const dmap = Object.fromEntries((r.daily || []).map(([d, c]) => [d, num(c)]));
  const smap = Object.fromEntries((r.sessions || []).map(([d, c, avg, one]) => [d, { c: num(c), avg: num(avg), one: num(one) }]));
  const sum = list => list.reduce((a, d) => ({ c: a.c + (smap[d]?.c || 0), secs: a.secs + (smap[d]?.c || 0) * (smap[d]?.avg || 0), one: a.one + (smap[d]?.one || 0) }), { c: 0, secs: 0, one: 0 });
  const sn = sum(now), sl = sum(last);
  const stay = Object.fromEntries((r.stay || []).map(([p, s, d]) => [`${num(d)}${p}`, num(s)]));
  const clicks = { '/': [], '/pricing': [] };
  for (const [p, t, c] of r.clicks || []) if (clicks[p] && clicks[p].length < 5) clicks[p].push({ text: String(t || '').trim().slice(0, 80), c: num(c) });
  return {
    people: r.daily && { now: now.map(d => dmap[d] || 0), last: last.map(d => dmap[d] || 0), total: r.people ? num(r.people[0]?.[0]) : null, before: r.people ? num(r.people[0]?.[1]) : null },
    time: r.sessions && { now: now.map(d => Math.round(smap[d]?.avg || 0)), last: last.map(d => Math.round(smap[d]?.avg || 0)),
      total: sn.c ? Math.round(sn.secs / sn.c) : 0, before: sl.c ? Math.round(sl.secs / sl.c) : 0 },
    onePage: r.sessions && { one: sn.one, of: sn.c },
    path: r.path && r.path[0] ? r.path[0].map(num) : null,
    live: r.live ? num(r.live[0]?.[0]) : null,
    angry: r.angry && r.angry.map(([p, c]) => ({ path: String(p || ''), c: num(c) })),
    recordings: r.recordings ? num(r.recordings[0]?.[0]) : null,
    viewed: r.viewed && r.viewed.map(([p, c, d]) => ({ path: String(p || ''), dash: !!num(d), c: num(c), secs: stay[`${num(d)}${p}`] == null ? null : Math.round(stay[`${num(d)}${p}`]) })),
    browsers: r.browsers && r.browsers.map(([b, c]) => ({ name: String(b || 'Not known'), c: num(c) })),
    clicks: r.clicks && clicks,
  };
}

// For Growth: { off } without the key, { error } when PostHog did not answer, else the numbers. Kept 10 minutes per period.
export async function posthogGrowth(days = 7, skip = [], { today = isoDay() } = {}) {
  if (!phReadEnabled()) return { off: true };
  const k = `${days}:${today}`, hit = cache.get(k);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.data;
  let data, ttl = TTL;
  try { data = await ask(days, skip, today); }
  catch (e) { data = { error: String(e.name === 'TimeoutError' ? 'no answer within a few seconds' : e.message || e).slice(0, 200) }; ttl = FAIL_TTL; console.error('posthog read', data.error); }
  cache.set(k, { at: Date.now(), ttl, data });
  return data;
}
