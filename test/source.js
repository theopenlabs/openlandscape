// Where a new account came from, on two addresses (the website and the dashboard), as on the live site. On 23 Nov 2026 every
// account made through the website got "direct" and the sign-in page: the first visit was kept in the browser's storage, which
// the two addresses do not share. Here a pretend browser (cookies shared by both addresses, storage per address) loads real pages
// from a real server, runs the visit script each page carries, and signs up. On a throwaway database.
import { tempDir } from './tmp.js';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import Database from 'better-sqlite3';

const PORT = 9000 + Math.floor(Math.random() * 900), SITE = `openlandscape.localhost:${PORT}`, DASHB = `dashboard.openlandscape.localhost:${PORT}`;
const DB_PATH = join(tempDir('ol-source-'), 'test.db');
const env = { ...process.env, PORT, DB_PATH, PUBLIC_URL: `http://${SITE}`, DASHBOARD_URL: `http://${DASHB}`, COOKIE_DOMAIN: 'openlandscape.localhost', NODE_ENV: 'test', RESEND_API_KEY: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', POSTHOG_KEY: '' };
const srv = spawn(process.execPath, ['src/server.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
let log = '';
srv.stdout.on('data', d => { log += d; });
await new Promise((ok, fail) => { srv.stdout.on('data', () => /running on/.test(log) && ok()); srv.on('exit', c => fail(new Error('server exited ' + c))); });

const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) process.exitCode = 1; };
// The sign-in link and code the server printed for this address (waits for the line: it can come a moment after the answer).
const sent = async email => {
  for (let i = 0; i < 100; i++) {
    const m = [...log.matchAll(/Sign-in link for (\S+): (\S+)\s+code (\d{6})/g)].filter(x => x[1] === email).pop();
    if (m) return { token: new URL(m[2]).searchParams.get('token'), code: m[3] };
    await new Promise(r => setTimeout(r, 20));
  }
  throw new Error('no sign-in link printed for ' + email);
};
const account = email => { const db = new Database(DB_PATH, { readonly: true }); try { return db.prepare('SELECT came_from, first_ref, first_page FROM user WHERE email=?').get(email); } finally { db.close(); } };

// One request to the local server under the name `host` (the two names need no DNS this way).
const ask = (host, method, path, { headers = {}, body = '' } = {}) => new Promise((done, fail) => {
  const q = http.request({ host: '127.0.0.1', port: PORT, method, path, headers: { host, ...(body ? { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) } : {}), ...headers } }, r => {
    let text = ''; r.on('data', d => { text += d; }); r.on('end', () => done({ status: r.statusCode, headers: r.headers, text }));
  });
  q.on('error', fail); q.end(body);
});
function browser() {
  const jar = {}, storage = {};   // cookies: one jar for both addresses (Domain=openlandscape.localhost); storage: one per address
  const cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  const put = line => { const [kv, ...rest] = String(line).split(';'), i = kv.indexOf('='), k = kv.slice(0, i).trim(), v = kv.slice(i + 1); if (/max-age=0/i.test(rest.join(';')) || !v) delete jar[k]; else jar[k] = v; };
  const send = async (host, method, path, opts = {}) => {
    const r = await ask(host, method, path, { ...opts, headers: { 'user-agent': 'Mozilla/5.0 Chrome/130', ...(cookie() ? { cookie: cookie() } : {}), ...opts.headers } });
    for (const c of r.headers['set-cookie'] || []) put(c);
    return r;
  };
  // Open a page as a browser does: follow redirects (the referrer stays), then run the page's visit script.
  const open = async (address, referrer = '') => {
    let u = new URL(address), r;
    for (let i = 0; i < 5; i++) { r = await send(u.host, 'GET', u.pathname + u.search); if (r.status < 300 || r.status >= 400) break; u = new URL(r.headers.location, u); }
    let counted = null;
    const script = r.text.match(/<script>(\(function\(\)\{try\{var s=[01],k='ol_first'[\s\S]*?)<\/script>/)?.[1];
    if (script) {
      const store = (storage[u.host] ||= {});
      vm.runInNewContext(script, { URL, URLSearchParams, JSON, String, location: { host: u.host, pathname: u.pathname, search: u.search, protocol: u.protocol },
        document: { referrer, get cookie() { return cookie(); }, set cookie(v) { put(v); } },
        localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
        // The page tells /v it was opened, as a browser does from the page's own address.
        fetch: (path, o) => { counted = send(u.host, 'POST', path, { body: o.body, headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' } }); return { catch() {} }; } });
    }
    await counted;
    return { at: u, ran: !!script, status: r.status };
  };
  return { jar, storage, open, post: (host, path, o, headers) => send(host, 'POST', path, { body: String(new URLSearchParams(o)), headers }) };
}

try {
  // 1. Google → a disease page on the website → the page limit sends them to sign in (on the dashboard) → email link.
  let b = browser();
  let p = await b.open(`http://${SITE}/diseases/obesity`, 'https://www.google.com/search?q=a+private+search');
  ok(p.ran && p.at.host === SITE, 'a disease page on the website, signed out, carries the visit script');
  const kept = decodeURIComponent(b.jar.ol_first || '');
  ok(kept === '{"r":"www.google.com","p":"/diseases/obesity","v":""}', 'the first visit is kept in a cookie: the sending site by name only (no address after "?"), and the page');
  p = await b.open(`http://${SITE}/signin?limit=1&next=${encodeURIComponent('/diseases/heart-failure')}`, `http://${SITE}/diseases/obesity`);
  ok(p.ran && p.at.host === DASHB && p.at.pathname === '/signin', 'sign-in is on the dashboard, another address');
  ok(decodeURIComponent(b.jar.ol_first) === kept && !b.storage[DASHB]?.ol_first, 'the sign-in page does not write its own first visit over it');
  await b.post(DASHB, '/auth/start', { email: 'google@biotest.example', next: '/diseases/heart-failure' });
  let r = await b.post(DASHB, '/auth/verify', { token: (await sent('google@biotest.example')).token, next: '/diseases/heart-failure' });
  ok(r.status === 302 && !!b.jar.op_session, 'signed up through the emailed link');
  let u = account('google@biotest.example');
  ok(u.first_ref === 'google.com' && u.first_page === '/diseases/obesity' && u.came_from === 'limit:diseases', `the account keeps Google and the disease page it landed on, and that the page limit sent it to sign in (got ${u.first_ref}, ${u.first_page})`);
  p = await b.open(new URL(r.headers.location, `http://${DASHB}`).href);
  ok(p.ran && !b.jar.ol_first, 'the first signed-in page removes the cookie');

  // 1b. The pages counted on the way (page_view): one person across both addresses, the outside site as the source and never our
  // own other address, and the pages after sign-in marked signed in (Growth leaves those out of its visits).
  const views = (() => { const db = new Database(DB_PATH, { readonly: true }); try { return db.prepare('SELECT path, ref, signed_in, visitor FROM page_view ORDER BY id').all(); } finally { db.close(); } })();
  ok(views.length === 3 && new Set(views.map(v => v.visitor)).size === 1 && views.map(v => v.signed_in).join('') === '001', `the website page, the dashboard's sign-in page and the first signed-in page are counted as one visitor, signed out then in (got ${views.map(v => v.path + ':' + v.signed_in).join(', ')})`);
  ok(views[0].ref === 'google.com' && views.slice(1).every(v => v.ref === ''), `moving between our two addresses is not "a site that sent them": only Google is (got ${views.map(v => v.ref || '-').join(', ')})`);

  // 2. A tagged link (?via=) → the landscapes page → the sign-in box over the page, with the code typed in: never leaves the website.
  b = browser();
  p = await b.open(`http://${SITE}/landscapes?via=mcp-so`, 'https://mcp.so/server/openlandscape');
  const box = { 'X-Signin-Box': '1' }, next = '/follow?q=obesity&p=2';
  await b.post(SITE, '/auth/start', { email: 'tagged@biotest.example', next }, box);
  r = await b.post(SITE, '/auth/code', { email: 'tagged@biotest.example', code: (await sent('tagged@biotest.example')).code, next }, box);
  u = account('tagged@biotest.example');
  ok(p.ran && !!b.jar.op_session && u.first_ref === 'via:mcp-so' && u.first_page === '/landscapes', `a tagged link reaches the account, over the sending site (got ${u.first_ref}, ${u.first_page})`);

  // 3. Typed the address: no sending site.
  b = browser();
  await b.open(`http://${SITE}/pricing`);
  await b.open(`http://${SITE}/signin`, `http://${SITE}/pricing`);
  await b.post(DASHB, '/auth/start', { email: 'typed@biotest.example' });
  await b.post(DASHB, '/auth/verify', { token: (await sent('typed@biotest.example')).token });
  u = account('typed@biotest.example');
  ok(u.first_ref === 'direct' && u.first_page === '/pricing', 'no sending site: direct, with the real first page');

  ok(u.came_from === 'signin', 'and the reason is a plain sign-in');

  // 3b. Why they signed in from a page: "Sign in free" under a cut list (?all=1) is not the page limit (?limit=1), and a reason
  // from an earlier look at the sign-in page is not kept for a later sign-up.
  const viaPage = async (email, first, then = '') => {
    const b = browser(), next = '/diseases/obesity';
    await b.open(`http://${SITE}/signin?${first}next=${encodeURIComponent(next)}`);
    if (then) await b.open(`http://${SITE}/signin?${then === 'plain' ? '' : then}next=${encodeURIComponent(next)}`);
    await b.post(DASHB, '/auth/start', { email, next });
    await b.post(DASHB, '/auth/verify', { token: (await sent(email)).token, next });
    return account(email).came_from;
  };
  ok(await viaPage('list@biotest.example', 'all=1&') === 'list:diseases', '"See all drugs" under a cut list: its own reason');
  ok(await viaPage('later@biotest.example', 'limit=1&', 'plain') === 'page:diseases', 'any other sign-in from a disease page is just that, and a page limit seen earlier is not kept for it');   // 5 accounts in all: the most one computer may make in a day

  // 4. A first visit still in the browser's storage from before the cookie: the website's is moved over, the sign-in page's is not.
  b = browser();
  b.storage[SITE] = { ol_first: JSON.stringify({ r: 'https://www.bing.com/search?q=x', p: '/drugs/tirzepatide', v: '' }) };
  await b.open(`http://${SITE}/pricing`);
  ok(decodeURIComponent(b.jar.ol_first) === '{"r":"www.bing.com","p":"/drugs/tirzepatide","v":""}' && !b.storage[SITE].ol_first, 'an older first visit kept by the website is moved into the cookie');
  b = browser();
  b.storage[DASHB] = { ol_first: JSON.stringify({ r: `http://${SITE}/`, p: '/signin', v: '' }) };
  await b.open(`http://${SITE}/signin`);
  ok(JSON.parse(decodeURIComponent(b.jar.ol_first)).r === '' && !b.storage[DASHB].ol_first, 'the sign-in page\'s old note is dropped, not moved');
} finally { srv.kill(); }
