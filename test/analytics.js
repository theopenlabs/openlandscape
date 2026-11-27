// PostHog (src/analytics.js): nothing without a key; Europe asked first; signed in, known by account number only, with words hidden.
// A throwaway database, set before anything loads src/db.js (which reads DB_PATH once).
import { tempDir } from './tmp.js';
import { join } from 'node:path';
process.env.DB_PATH = join(tempDir('ol-analytics-'), 'test.db');
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) process.exitCode = 1; };
const { posthogScript } = await import('../src/analytics.js');
delete process.env.POSTHOG_KEY;
ok(posthogScript(null) === '' && posthogScript({ id: 7 }) === '', 'no key: no PostHog');
process.env.POSTHOG_KEY = 'phc_test';
const out = posthogScript(null), inn = posthogScript({ id: 7, email: 'someone@pharma.test' });
ok(out.includes("c.cookieless_mode='always'") && out.includes("c.persistence='localStorage+cookie'") && out.includes('ol_consent') && out.includes('"api_host":"/ingest"') && out.includes('"ui_host":"https://eu.posthog.com"') && !out.includes('identify('), 'signed out: Europe asked first (no cookies until yes), elsewhere cookies; through our /ingest; nobody named');
ok(out.includes('"capture_heatmaps":true') && inn.includes('"capture_heatmaps":true'), 'heatmaps on, signed in or not');
// A copy on someone's computer never reaches PostHog, even with the key set (23 Nov 2026: such copies were counted as people).
{
  const local = new RegExp(out.match(/\(function\(\)\{if\(\/(.+?)\/\.test\(location\.hostname\)\)return;/)?.[1] || '$never');
  ok(out.indexOf('.test(location.hostname))return;') < out.indexOf('posthog.init(') && ['localhost', '127.0.0.1', 'openlandscape.localhost', 'dashboard.openlandscape.localhost', 'app.test'].every(h => local.test(h))
    && !['openlandscape.app', 'dashboard.openlandscape.app', 'testing.com', 'localhost.evil.com'].some(h => local.test(h)), 'on a local address the page stops before PostHog starts; on the live addresses it runs');
  const { track } = await import('../src/analytics.js'), realFetch = globalThis.fetch;
  let sent = 0; globalThis.fetch = async () => { sent++; return { ok: true }; };
  process.env.PUBLIC_URL = 'http://openlandscape.localhost:8791';
  const a = await track(7, 'signed_up');
  process.env.PUBLIC_URL = 'https://openlandscape.app';
  const b = await track(7, 'signed_up');
  delete process.env.PUBLIC_URL; globalThis.fetch = realFetch;
  ok(a === false && b === true && sent === 1, 'the server sends its own events from the live site only, not from a copy on a local address');
}
ok(inn.includes('identify("u7",') && !inn.includes('pharma.test'), 'signed in: account number, never the email');
ok(inn.includes('"maskTextSelector":"*"') && inn.includes('"mask_all_text":true') && !out.includes('maskTextSelector'), 'signed in: words hidden in recordings and clicks; signed out: only what is typed');
const { adminDoc } = await import('../src/pages/shared.js');
ok(!adminDoc({ title: 'x', side: '', body: '' }).includes('posthog'), 'admin pages carry no PostHog');
const inPlan = posthogScript({ id: 8, plan: 'solo' });
ok(inPlan.includes(`if(!eu||said==='yes')posthog.identify("u8",{"plan":"solo"})`), 'signed in: named u8 with the plan, and in Europe only after a yes');
ok(inPlan.includes('posthog.reset()') && inPlan.includes('auth\\/logout') && !out.includes('posthog.reset()'), 'signed in: Sign out forgets the name in the browser');

// The server's own events (track): EU capture address, account number only, nothing without a key, never throws.
const { track } = await import('../src/analytics.js');
const sent = [], realFetch = globalThis.fetch;
globalThis.fetch = async (url, o) => { sent.push({ url, body: JSON.parse(o.body) }); return { ok: true }; };
ok(await track(7, 'signed_up', { via: 'email', came_from: 'ai:Claude' }, { set: { plan: 'free' }, setOnce: { joined: '2026-11-21' } }) === true, 'track: sent');
const e = sent[0];
ok(e.url === 'https://eu.i.posthog.com/i/v0/e/' && e.body.api_key === 'phc_test' && e.body.event === 'signed_up' && e.body.distinct_id === 'u7', 'track: EU capture address, same name as the browser (u7)');
ok(e.body.properties.$set.plan === 'free' && e.body.properties.$set_once.joined === '2026-11-21' && e.body.properties.came_from === 'ai:Claude', 'track: person facts in $set / $set_once');
ok(!JSON.stringify(e.body).includes('@'), 'track: no email');
ok(await track(null, 'paid') === false && sent.length === 1, 'track: no account, nothing sent');
globalThis.fetch = async () => { throw new Error('down'); };
ok(await track(7, 'paid') === false, 'track: PostHog down loses the event, never fails the caller');
delete process.env.POSTHOG_KEY;
globalThis.fetch = async (...a) => { sent.push(a); return { ok: true }; };
ok(await track(7, 'paid') === false && sent.length === 1, 'track: no key, nothing sent');
globalThis.fetch = realFetch;

// "used": every kind of real use sends the kind only, never what was searched or opened (src/auth.js logUsage).
{
  process.env.POSTHOG_KEY = 'phc_test';
  const { getDb } = await import('../src/db.js');
  const A = await import('../src/auth.js');
  const uid = getDb().prepare("INSERT INTO user (email) VALUES ('used@pharma.test')").run().lastInsertRowid;
  const got = [];
  globalThis.fetch = async (url, o) => { got.push(JSON.parse(o.body)); return { ok: true }; };
  A.logUsage(uid, 'search', 'secret obesity search');
  A.logUsage(uid, 'landscape', 'semaglutide');
  A.logUsage(uid, 'checkout', '/pricing');
  await new Promise(r => setTimeout(r, 10));
  ok(got.length === 2 && got.every(e => e.event === 'used' && e.distinct_id === `u${uid}`) && got[0].properties.what === 'search' && got[1].properties.what === 'kept landscape', 'used: a search and a kept landscape each send used, with the kind only');
  ok(!JSON.stringify(got).match(/obesity|semaglutide|pharma/), 'used: never the search, landscape or email');
  // Mark as test account (admin People) tells PostHog, so its internal-user filter can drop them.
  const { ACTIONS } = await import('../src/admin.js');
  got.length = 0;
  ACTIONS['/admin/people/:id/test'](getDb(), { params: { id: String(uid) }, body: { test: '1' } });
  ACTIONS['/admin/people/:id/test'](getDb(), { params: { id: String(uid) }, body: { test: '0' } });
  await new Promise(r => setTimeout(r, 10));
  ok(got.length === 2 && got[0].event === '$set' && got[0].distinct_id === `u${uid}` && got[0].properties.$set.test_account === true && got[1].properties.$set.test_account === false, 'test account on and off: PostHog person gets test_account true, then false');
  globalThis.fetch = realFetch;
}

// /ingest passes the browser's calls on to PostHog's EU servers with the visitor's own address, and the library from its file address.
{
  const { ingestProxy } = await import('../src/analytics.js');
  const calls = [];
  globalThis.fetch = async (url, o) => { calls.push({ url, o }); return new Response('{"status":1}', { status: 200, headers: { 'content-type': 'application/json', 'set-cookie': 'x=1' } }); };
  const run = (method, originalUrl, body, hdrs = {}) => new Promise(done => {
    const res = { code: 0, h: {}, status(c) { this.code = c; return this; }, set(k, v) { this.h[k] = v; }, send(b) { this.body = b; done(this); }, end() { done(this); } };
    ingestProxy({ method, originalUrl, body, ip: '203.0.113.9', headers: hdrs, get: k => hdrs[k.toLowerCase()] }, res);
  });
  process.env.POSTHOG_KEY = 'phc_test';
  const gz = Buffer.from([0x1f, 0x8b, 1, 2, 3]);
  let r = await run('POST', '/ingest/e/?compression=gzip-js&ver=1', gz, { 'content-type': 'text/plain', cookie: 'op_session=secret', 'user-agent': 'UA1', 'posthog-sdk': 'web' });
  const c = calls[0];
  ok(c.url === 'https://eu.i.posthog.com/e/?compression=gzip-js&ver=1' && c.o.method === 'POST' && c.o.body === gz, 'ingest: event goes to the EU capture address, body untouched');
  ok(c.o.headers['x-forwarded-for'] === '203.0.113.9' && c.o.headers['user-agent'] === 'UA1' && c.o.headers['posthog-sdk'] === 'web' && !c.o.headers.cookie, 'ingest: visitor address, browser and PostHog headers passed on, our cookies never');
  ok(r.code === 200 && r.h['content-type'] === 'application/json' && !r.h['set-cookie'] && String(r.body) === '{"status":1}', 'ingest: answer comes back, no cookies from PostHog');
  await run('GET', '/ingest/static/array.js', {}, {});
  ok(calls[1].url === 'https://eu-assets.i.posthog.com/static/array.js' && calls[1].o.body === undefined, 'ingest: the library from the EU file address');
  await run('GET', '/ingest/array/phc_test/config', {}, {});
  ok(calls[2].url === 'https://eu-assets.i.posthog.com/array/phc_test/config', 'ingest: the library settings from the EU file address too');
  globalThis.fetch = async () => { throw new Error('down'); };
  r = await run('POST', '/ingest/e/', gz, {});
  ok(r.code === 502, 'ingest: PostHog down gives 502, never a crash');
  delete process.env.POSTHOG_KEY;
  r = await run('GET', '/ingest/static/array.js', {}, {});
  ok(r.code === 404, 'ingest: no key, nothing passed on');
  globalThis.fetch = realFetch;
}
