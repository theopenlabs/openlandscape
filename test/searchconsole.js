// Google Search Console (src/searchconsole.js): off without a key; the signed note Google checks; the property found by itself;
// 60 days stored and replaced; once a day, recorded as job gsc; Growth's numbers (this week next to the week before, top words).
import { tempDir } from './tmp.js';
import { join } from 'node:path';
import { generateKeyPairSync, createVerify } from 'node:crypto';
process.env.DB_PATH = join(tempDir('ol-gsc-'), 'test.db');
delete process.env.GSC_KEY; delete process.env.GSC_SITE;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) process.exitCode = 1; };
const { getDb } = await import('../src/db.js');
const G = await import('../src/searchconsole.js');
const db = getDb();

ok(!G.gscEnabled() && (await G.fetchSearchConsole(db)).off && (await G.dailySearchConsole(db)) === null && G.gscSummary(db) === null, 'no key: off, nothing asked, nothing shown');

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = { type: 'service_account', client_email: 'robot@proj.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' };
process.env.GSC_KEY = Buffer.from(JSON.stringify(key)).toString('base64');
ok(G.readKey().client_email === key.client_email && G.readKey(JSON.stringify(key)).client_email === key.client_email, 'key read from base64 or plain JSON');
const jwt = G.signedJwt(key, 1000), [h, c, sig] = jwt.split('.');
const claims = JSON.parse(Buffer.from(c, 'base64url'));
ok(createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, sig, 'base64url'), 'the note is signed with the key (RS256)');
ok(claims.iss === key.client_email && claims.scope === 'https://www.googleapis.com/auth/webmasters.readonly' && claims.exp === 4600, 'read-only scope, an hour long');

ok(G.pickSite([{ siteUrl: 'https://openlandscape.app/', permissionLevel: 'siteRestrictedUser' }, { siteUrl: 'sc-domain:openlandscape.app', permissionLevel: 'siteRestrictedUser' }]) === 'sc-domain:openlandscape.app', 'domain property first');
ok(G.pickSite([{ siteUrl: 'https://openlandscape.app/', permissionLevel: 'siteRestrictedUser' }]) === 'https://openlandscape.app/', 'else the address property');
ok(G.pickSite([{ siteUrl: 'sc-domain:openlandscape.app', permissionLevel: 'siteUnverifiedUser' }, { siteUrl: 'sc-domain:other.com', permissionLevel: 'siteOwner' }]) === null, 'not another site, not an unverified one');
ok(G.pickSite([{ siteUrl: 'sc-domain:openlandscape.app' }], 'https://openlandscape.app/') === null, 'GSC_SITE given: only that one');

// Google, pretend: 14 days, the latest 7 with 10 clicks a day, the 7 before with 5
const TODAY = '2026-11-21', day = k => new Date(Date.parse(TODAY) - k * 864e5).toISOString().slice(0, 10);
const asked = [];
let fail = false;
globalThis.fetch = async (url, opts = {}) => {
  asked.push({ url: String(url), body: opts.body ? String(opts.body) : '' });
  const json = (b, status = 200) => ({ ok: status < 300, status, json: async () => b });
  if (fail) return json({ error: 'invalid_grant', error_description: 'bad key' }, 400);
  if (/oauth2/.test(url)) return json({ access_token: 'tok' });
  if (/\/sites$/.test(url)) return json({ siteEntry: [{ siteUrl: 'sc-domain:openlandscape.app', permissionLevel: 'siteRestrictedUser' }] });
  const dims = JSON.parse(opts.body).dimensions, rows = [];
  for (let k = 3; k < 17; k++) {
    const d = day(k), cl = k < 10 ? 10 : 5;
    if (dims.length === 1) rows.push({ keys: [d], clicks: cl, impressions: 100, position: k < 10 ? 6 : 12 });
    else if (dims[1] === 'query') rows.push({ keys: [d, 'glp-1 pipeline'], clicks: cl - 1, impressions: 50, position: 4 }, { keys: [d, 'obesity drugs'], clicks: 1, impressions: 50, position: 9 });
    else rows.push({ keys: [d, 'https://openlandscape.app/'], clicks: cl, impressions: 100, position: 6 });
  }
  return json({ rows });
};
db.prepare("INSERT INTO gsc_day (day, clicks, impressions, position) VALUES (?, 99, 99, 1)").run(day(5));   // an old guess, replaced
const r = await G.dailySearchConsole(db, TODAY);
ok(r.site === 'sc-domain:openlandscape.app' && r.days === 14 && r.rows === 42, 'fetched: 14 days, words and pages');
const q = JSON.parse(asked.find(a => /searchAnalytics/.test(a.url)).body);
ok(q.startDate === day(60) && q.endDate === day(1) && asked.some(a => a.url.includes('sc-domain%3Aopenlandscape.app')), 'asks for the last 60 days of that property');
ok(asked[0].body.includes('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer'), 'swaps the signed note for a token');
ok(db.prepare('SELECT clicks FROM gsc_day WHERE day=?').pluck().get(day(5)) === 10 && db.prepare('SELECT count(*) FROM gsc_day').pluck().get() === 14, 'days replaced, not doubled');
ok(db.prepare("SELECT ok FROM job_run WHERE name='gsc'").pluck().get() === 1, 'recorded as job gsc, worked');
const n = asked.length;
ok((await G.dailySearchConsole(db, TODAY)) === null && asked.length === n, 'once a day: the second hour asks nothing');

const s = G.gscSummary(db, 7);
ok(s.to === day(3) && s.from === day(9), 'the latest 7 days Google has');
ok(s.now.clicks === 70 && s.before.clicks === 35 && s.now.impressions === 700 && Math.abs(s.now.position - 6) < 1e-9 && Math.abs(s.before.position - 12) < 1e-9, 'clicks, seen and average place, this week and the week before');
ok(s.words[0].key === 'glp-1 pipeline' && s.words[0].clicks === 63 && s.words.length === 2, 'top search words by clicks');
ok(s.link.endsWith('resource_id=sc-domain%3Aopenlandscape.app'), 'links to that property in Search Console');
ok(s.pages.length === 1 && s.pages[0].key === 'https://openlandscape.app/' && s.pages[0].clicks === 70 && s.shownPages === 1, 'top pages, and how many of our pages Google showed');

fail = true;
let err = '';
try { await G.dailySearchConsole(db, '2026-11-22'); } catch (e) { err = e.message; }
ok(/400 bad key/.test(err) && db.prepare("SELECT ok FROM job_run WHERE name='gsc' ORDER BY id DESC LIMIT 1").pluck().get() === 0, 'a failure is said plainly and recorded (the hourly timer emails once)');
ok(db.prepare('SELECT count(*) FROM gsc_day').pluck().get() === 14, 'a failure keeps the numbers already there');
