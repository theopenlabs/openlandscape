// Google Search Console: how Google sends people to openlandscape.app. Once a day the website's hourly timer (src/server.js)
// asks the Search Analytics API for the last 60 days (Google revises recent days, and runs a day or two behind) and keeps
// daily totals (gsc_day) and each day's search words and pages (gsc_row). Growth (src/admin.js) shows a small summary.
// Access: a read-only Google service account added as a Restricted user on the Search Console property.
// GSC_KEY is its JSON key, base64 on one line (/etc/openpipeline.env only). Without it everything here is off.
// GSC_SITE picks the property ("sc-domain:openlandscape.app" or "https://openlandscape.app/"); empty = found by itself.
import { createSign } from 'node:crypto';
import { record } from './jobrun.js';

export const gscEnabled = () => !!process.env.GSC_KEY;
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const API = 'https://www.googleapis.com/webmasters/v3';
const DAYS = 60;
const isoDay = (d = new Date()) => d.toISOString().slice(0, 10);
const addDays = (s, k) => isoDay(new Date(Date.parse(s + 'T00:00:00Z') + k * 864e5));
const b64url = x => Buffer.from(x).toString('base64url');

export function readKey(raw = process.env.GSC_KEY) {
  const s = String(raw || '').trim();
  const key = JSON.parse(s.startsWith('{') ? s : Buffer.from(s, 'base64').toString('utf8'));
  if (!key.client_email || !key.private_key) throw new Error('GSC_KEY is not a service-account key (no client_email or private_key)');
  return key;
}

// The signed note Google swaps for an hour-long access token (RS256, no package needed).
export function signedJwt(key, now = Math.floor(Date.now() / 1000)) {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: key.token_uri || 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(key.private_key, 'base64url');
  return `${head}.${claims}.${sig}`;
}

async function call(url, opts) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(30_000) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${new URL(url).pathname}: ${r.status} ${body.error_description || body.error?.message || JSON.stringify(body.error || body).slice(0, 200)}`);
  return body;
}

async function accessToken(key) {
  const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signedJwt(key) });
  return (await call(key.token_uri || 'https://oauth2.googleapis.com/token', { method: 'POST', body })).access_token;
}

// The property: GSC_SITE, else the domain property for openlandscape.app, else its address property.
export function pickSite(list, wanted = process.env.GSC_SITE) {
  const urls = (list || []).filter(s => s.permissionLevel !== 'siteUnverifiedUser').map(s => s.siteUrl);
  if (wanted) return urls.includes(wanted) ? wanted : null;
  return urls.find(u => u === 'sc-domain:openlandscape.app') || urls.find(u => /^https:\/\/(www\.)?openlandscape\.app\/$/.test(u)) || null;
}

// Fetch and store. Returns { site, days, rows } or { off: true }.
export async function fetchSearchConsole(db, { today = isoDay() } = {}) {
  if (!gscEnabled()) return { off: true };
  const key = readKey(), token = await accessToken(key), auth = { authorization: `Bearer ${token}` };
  const sites = await call(`${API}/sites`, { headers: auth });
  const site = pickSite(sites.siteEntry);
  if (!site) throw new Error(`the service account ${key.client_email} cannot see an openlandscape.app property in Search Console (it sees: ${(sites.siteEntry || []).map(s => s.siteUrl).join(', ') || 'none'})`);
  const startDate = addDays(today, -DAYS), endDate = addDays(today, -1);
  const ask = dimensions => call(`${API}/sites/${encodeURIComponent(site)}/searchAnalytics/query`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ startDate, endDate, dimensions, rowLimit: 25000, dataState: 'all' }) }).then(r => r.rows || []);
  const [totals, queries, pages] = await Promise.all([ask(['date']), ask(['date', 'query']), ask(['date', 'page'])]);
  db.transaction(() => {
    db.prepare('DELETE FROM gsc_day WHERE day >= ?').run(startDate);
    db.prepare('DELETE FROM gsc_row WHERE day >= ?').run(startDate);
    const d = db.prepare('INSERT INTO gsc_day (day, clicks, impressions, position) VALUES (?,?,?,?)');
    for (const r of totals) d.run(r.keys[0], r.clicks, r.impressions, r.position);
    const w = db.prepare('INSERT OR REPLACE INTO gsc_row (day, kind, key, clicks, impressions, position) VALUES (?,?,?,?,?,?)');
    for (const r of queries) w.run(r.keys[0], 'query', r.keys[1], r.clicks, r.impressions, r.position);
    for (const r of pages) w.run(r.keys[0], 'page', r.keys[1], r.clicks, r.impressions, r.position);
    db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('gsc_site', ?), ('gsc_fetched', ?)").run(site, today);
  })();
  return { site, days: totals.length, rows: queries.length + pages.length };
}

// Once a day (until it works), from the hourly timer: recorded as job "gsc" so a failure emails us like the hourly job's steps (src/jobrun.js).
export async function dailySearchConsole(db, today = isoDay()) {
  if (!gscEnabled()) return null;
  if (db.prepare("SELECT v FROM meta WHERE k='gsc_fetched'").pluck().get() === today) return null;
  const at = new Date().toISOString().slice(0, 19).replace('T', ' ');
  try { const r = await fetchSearchConsole(db, { today }); record('gsc', 0, at); return r; }
  catch (e) { record('gsc', 1, at); throw e; }   // tries again next hour
}

// For Growth: the latest `days` days Google has, next to the `days` before, and the top search words and pages of the latest.
export function gscSummary(db, days = 7, top = 5) {
  const last = db.prepare('SELECT max(day) FROM gsc_day').pluck().get();
  if (!last) return null;
  const from = addDays(last, -(days - 1)), pFrom = addDays(from, -days), pTo = addDays(from, -1);
  const sum = (a, b) => db.prepare('SELECT coalesce(sum(clicks),0) AS clicks, coalesce(sum(impressions),0) AS impressions, sum(position*impressions)/nullif(sum(impressions),0) AS position FROM gsc_day WHERE day BETWEEN ? AND ?').get(a, b);
  const tops = kind => db.prepare(`SELECT key, sum(clicks) AS clicks, sum(impressions) AS impressions, sum(position*impressions)/nullif(sum(impressions),0) AS position
    FROM gsc_row WHERE kind=? AND day BETWEEN ? AND ? GROUP BY key ORDER BY clicks DESC, impressions DESC, key LIMIT ?`).all(kind, from, last, top);
  const words = tops('query'), pages = tops('page');
  // How many of our pages Google showed at least once (Google gives no count of pages it keeps, so this stands in for it).
  const shownPages = db.prepare("SELECT count(DISTINCT key) FROM gsc_row WHERE kind='page' AND impressions > 0 AND day BETWEEN ? AND ?").pluck().get(from, last);
  const site = db.prepare("SELECT v FROM meta WHERE k='gsc_site'").pluck().get() || 'sc-domain:openlandscape.app';
  return { from, to: last, now: sum(from, last), before: sum(pFrom, pTo), words, pages, shownPages,
    link: `https://search.google.com/search-console/performance/search-analytics?resource_id=${encodeURIComponent(site)}` };
}
