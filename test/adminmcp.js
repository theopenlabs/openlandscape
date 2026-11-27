// The admin MCP server (src/adminmcp.js, POST /admin/mcp), on a throwaway database with a few rows of each kind:
// only the read token opens it, and everyone else (signed out, a normal account, an admin's browser, the admin pages' own
// token, the public MCP) gets the same answer as for an address that does not exist; it cannot write; and each tool says
// what its admin page shows.
import { tempDir } from './tmp.js';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const PORT = 9000 + Math.floor(Math.random() * 900), BASE = `http://localhost:${PORT}`;
const DB_PATH = process.env.DB_PATH = join(tempDir('ol-adminmcp-'), 'test.db');
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) process.exitCode = 1; };
const { getDb } = await import('../src/db.js');
const V = await import('../src/visits.js');
const { pageText, readOnlyDb } = await import('../src/adminmcp.js');

// ---- a little of everything ----
const db = getDb(), run = (sql, ...a) => db.prepare(sql).run(...a);
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
V.recordView({ p: '/pricing', r: 'https://www.linkedin.com/' }, { ip: '81.2.69.142', ua: CHROME, host: 'openlandscape.app' });
V.recordView({ p: '/', v: 'li-dm' }, { ip: '81.2.69.143', ua: CHROME, host: 'openlandscape.app' });
run("INSERT INTO user (email, came_from, first_ref, first_page, last_seen) VALUES ('admin@x.test','signin','direct','/',datetime('now'))");
const payer = run("INSERT INTO user (email, plan, founding, came_from, first_ref, first_page, last_seen, stripe_customer, digest_token) VALUES ('payer@x.test','solo',1,'follow:drug','google.com','/drugs/tirzepatide',datetime('now'),'cus_T1','unsub-secret')").lastInsertRowid;
run("INSERT INTO payment (user_id, email, plan, amount, currency, stripe_session, livemode) VALUES (?, 'payer@x.test', 'solo', 4900, 'usd', 'cs_1', 1)", payer);
run("INSERT INTO usage (user_id, kind, detail) VALUES (?, 'search', 'obesity'), (?, 'search_none', 'zzqx'), (?, 'landscape', 'NASH')", payer, payer, payer);
run("INSERT INTO saved_landscape (user_id, query) VALUES (?, 'obesity')", payer);
run("INSERT INTO mail_log (user_id, kind, day) VALUES (?, 'welcome', date('now'))", payer);
run("INSERT INTO area_request (email, area, page, message, company) VALUES ('ask@x.test', 'Talk to us', 'talk', 'Do you cover <b>China</b>?', 'Acme')");
run("INSERT INTO billing_event (kind, email, customer, amount, currency, detail, stripe_id) VALUES ('payment_failed', 'payer@x.test', 'cus_T1', 4900, 'usd', 'A payment failed.', 'evt_1')");
run("INSERT INTO job_run (name, started_at, finished_at, ok, code, mailed) VALUES ('ema', datetime('now'), datetime('now'), 0, 1, 1), ('fetch', datetime('now'), datetime('now'), 1, 0, 1)");
for (let i = 3; i < 17; i++) run("INSERT INTO gsc_day (day, clicks, impressions, position) VALUES (date('now', ?), ?, ?, 8.5)", `-${i} days`, i < 10 ? 12 : 4, 300);
run("INSERT INTO gsc_row (day, kind, key, clicks, impressions, position) VALUES (date('now','-4 days'), 'query', 'tirzepatide pipeline', 9, 120, 3.2)");
run("INSERT INTO user (email, first_ref, first_page) VALUES ('tagged@x.test', 'via:li-dm', '/')");
const left = run("INSERT INTO user (email, came_from, first_ref) VALUES ('left@x.test', 'pricing', 'google.com')").lastInsertRowid;
run("INSERT INTO usage (user_id, kind, detail) VALUES (?, 'checkout', '/pricing'), (?, 'landscape', 'obesity')", left, left);
const other = run("INSERT INTO user (email) VALUES ('nobody@x.test')").lastInsertRowid;
const hash = s => createHash('sha256').update(s).digest('hex');
run("INSERT INTO session (token_hash, user_id, expires_at) VALUES (?, 1, datetime('now','+1 day')), (?, ?, datetime('now','+1 day'))", hash('admin-session'), hash('other-session'), other);

// ---- the server ----
const ADMIN = 't0k-0123456789-0123456789-0123456789', READ = 'r3ad-0123456789-0123456789-0123456789';
const env = { ...process.env, PORT, DB_PATH, PUBLIC_URL: '', DASHBOARD_URL: '', COOKIE_DOMAIN: '', NODE_ENV: 'test', RESEND_API_KEY: '', DIGEST_TO: '', POSTHOG_KEY: '', POSTHOG_PERSONAL_KEY: '', GSC_KEY: '',
  ADMIN_TOKEN: ADMIN, ADMIN_READ_TOKEN: READ, ADMIN_EMAILS: 'admin@x.test' };
const start = e => new Promise((res, fail) => {
  const srv = spawn(process.execPath, ['src/server.js'], { env: e, stdio: ['ignore', 'pipe', 'inherit'] });
  let log = '';
  srv.stdout.on('data', d => { log += d; if (/running on/.test(log)) res(srv); });
  srv.on('exit', c => fail(new Error('server exited ' + c)));
});
let srv = await start(env);
const post = (path, headers = {}, body = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) => fetch(BASE + path, { method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) });
const bearer = t => ({ authorization: `Bearer ${t}` });
let id = 1;
const rpc = async (method, params = {}) => { const r = await post('/admin/mcp', bearer(READ), { jsonrpc: '2.0', id: ++id, method, params }); return (await r.json()).result; };
const call = async (name, args = {}) => { const r = await rpc('tools/call', { name, arguments: args }); return r.isError ? `ERROR ${r.content[0].text}` : r.content[0].text; };
const same = async (a, b) => a.status === b.status && a.headers.get('content-type') === b.headers.get('content-type') && a.headers.get('www-authenticate') === b.headers.get('www-authenticate') && (await a.text()) === (await b.text());

try {
  // ---- who gets in ----
  const nowhere = () => post('/admin/no-such-address');
  ok((await nowhere()).status === 404, 'an address that does not exist: 404');
  for (const [who, headers] of [['signed out', {}], ['a wrong token', bearer('x'.repeat(36))], ["the admin pages' own token", bearer(ADMIN)], ['a normal account', { cookie: 'op_session=other-session' }],
    ["an admin's browser, without the token", { cookie: 'op_session=admin-session' }]])
    ok(await same(await post('/admin/mcp', headers), await nowhere()), `${who}: the same answer as an address that does not exist`);
  const g = await fetch(BASE + '/admin/mcp', { headers: bearer(READ) });
  ok(g.status === 404 && (await g.text()) === 'Not found', 'opened like a page (GET), even with the token: Not found');
  ok((await fetch(BASE + '/admin/money', { headers: bearer(READ) })).status === 404, 'the read token does not open the admin pages');
  ok((await post(`/admin/people/${other}/test`, { ...bearer(READ), 'Content-Type': 'application/x-www-form-urlencoded' }, {})).status === 404
    && db.prepare('SELECT test FROM user WHERE id=?').pluck().get(other) === 0, 'the read token does not press the admin buttons');
  const pub = await post('/mcp', bearer(READ));
  ok(pub.status === 401 && !/admin/i.test(await pub.text()), 'the public MCP does not take the read token, and says nothing about admin');
  const wk = await (await fetch(BASE + '/.well-known/oauth-protected-resource')).text();
  ok(!/admin/i.test(wk) && !/admin\/mcp/.test(await (await fetch(BASE + '/llms.txt')).text()), 'nothing public names it (sign-in documents, llms.txt)');

  // ---- the tools ----
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } });
  ok(init.serverInfo.name === 'openlandscape-admin', 'the read token opens it');
  const tools = (await rpc('tools/list')).tools;
  ok(tools.map(t => t.name).join() === 'today,people,person,growth,interest,money,health', `seven tools (${tools.map(t => t.name).join(', ')})`);
  ok(tools.every(t => t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint === false), 'every tool is marked read only');

  // Each tool against its page, opened the way a script opens it (the admin token), turned to text the same way.
  const version = () => db.pragma('data_version', { simple: true }), before = version();
  const pageOf = async path => pageText(await (await fetch(BASE + path, { headers: bearer(ADMIN) })).text());
  const cases = [
    ['today', {}, '/admin', ['# Today', 'Talk to us: ask@x.test, Acme', 'Do you cover <b>China</b>?', 'Payment failed: payer@x.test', `left@x.test (account ${left}) pressed Choose Solo today and did not pay.`, 'Data update failing: EMA decisions', 'Paying: 1', '$49 a month']],
    ['today', { done_lately: true }, '/admin?done=1', ['## Done lately']],
    ['people', {}, '/admin/people', [`payer@x.test (account ${payer})`, 'Solo, early customer', 'from google.com', 'from link tagged li-dm', 'payment failed']],
    ['people', { q: 'paye' }, '/admin/people?q=paye', ['Matching "paye"', 'payer@x.test']],
    ['person', { id: payer }, `/admin/people/${payer}`, ['# payer@x.test', 'How they joined: Follow on a drug page', 'Came from: Google. First page: Drug: Tirzepatide.', 'paid $49 in all', 'Searched | obesity', 'Opened a landscape | NASH', 'Got an email | Welcome']],
    ['growth', {}, '/admin/growth', ['New accounts this week | 4', 'Visited: 2 (was 0; where it starts)', 'Signed up: 4 (was 0;', '(the biggest drop: 3 left before this step)', '## Where they came from', 'LinkedIn', 'Link tagged li-dm', `tagged@x.test (account`, 'Steps: Signed up: yes · Used it: not yet', 'Left at checkout', '### Day by day', 'Visits, this period:', 'Today 2',
      'Sign-ups, the period before:', 'tirzepatide pipeline', 'Clicks | 84 | was 28', 'United Kingdom', 'PostHog is not connected', '(Note: ']],
    ['growth', { days: 30 }, '/admin/growth?days=30', ['New accounts this month | 4']],
    ['interest', {}, '/admin/interest', ['## Searched and found nothing', 'zzqx', `payer@x.test (account ${payer})`, 'NASH', 'obesity']],
    ['interest', { days: 30 }, '/admin/interest?days=30', ['this month']],
    ['money', {}, '/admin/money', ['Monthly revenue now: $49', 'Paying accounts: 1', 'Payment failed', 'payer@x.test', 'solo | $49 | Real']],
    ['health', {}, '/admin/health', ['EMA decisions failing', 'Failed (exit code 1)', 'What to do:', '## Disk and backups']],
  ];
  for (const [name, args, path, words] of cases) {
    let text = await call(name, args), want = await pageOf(path);
    if (!text.startsWith(want)) { text = await call(name, args); want = await pageOf(path); }   // a minute may turn between the two
    const missing = words.filter(w => !text.includes(w));
    ok(text.startsWith(want) && (name === 'person' || text === want) && !missing.length, `${name}${Object.keys(args).length ? ' ' + JSON.stringify(args) : ''}: says what ${path} shows${missing.length ? ` (missing: ${missing.join(' | ')})` : ''}`);
    ok(!/<\/?[a-z][^>]*>/i.test(text.replace('<b>China</b>', '')) && !/&(amp|lt|gt|quot|#39);/.test(text) && !/\b(Ignore|Sign out everywhere|Give Solo free|Delete for good)\b/.test(text), `${name}: text, without HTML or the page's buttons`);
  }
  const one = await call('person', { email: 'PAYER@x.test' });
  ok(one.includes('## The account as recorded') && one.includes('came_from: follow:drug') && one.includes('first_ref: google.com') && one.includes('first_page: /drugs/tirzepatide') && !one.includes('unsub-secret'),
    'person, by email: ends with the account as recorded (source, first page), without their unsubscribe code');
  ok((await call('person', { id: 99999 })) === 'No such account.' && /Give an account number/.test(await call('person', {})), 'person: an account that is not there, or nothing given, says so');
  ok(version() === before, 'calling every tool wrote nothing to the database');
  let threw = '';
  try { readOnlyDb().prepare('UPDATE user SET test=1').run(); } catch (e) { threw = e.message; }
  ok(readOnlyDb().readonly === true && /readonly/.test(threw) && db.prepare('SELECT count(*) FROM user WHERE test=1').pluck().get() === 0, 'its database connection can only read: a write is refused by SQLite');

  // ---- no token set, or the placeholder: the address does not exist ----
  srv.kill(); await new Promise(r => srv.on('exit', r));
  for (const [what, value] of [['not set', ''], ['the placeholder', 'change-me-to-another-long-random-string'], ['too short', 'short-token']]) {
    srv = await start({ ...env, ADMIN_READ_TOKEN: value });
    ok(await same(await post('/admin/mcp', bearer(value || 'x'.repeat(36))), await nowhere()), `ADMIN_READ_TOKEN ${what}: the address does not exist`);
    srv.kill(); await new Promise(r => srv.on('exit', r));
  }
} finally {
  srv.kill();
}
