// Checks the founder's check-in emails (src/checkins.js) on a throwaway database: who gets which one and when, never twice, never to
// old accounts, test accounts or people who unsubscribed from everything; copy mode sends to the founder only and gives no Solo;
// the limit email gives Solo for 14 days.
import { tempDir } from './tmp.js';
import { join } from 'node:path';
process.env.DB_PATH = join(tempDir('ol-checkins-'), 'test.db');
process.env.PUBLIC_URL = 'https://openlandscape.test';
delete process.env.RESEND_API_KEY; delete process.env.CHECKINS; delete process.env.TODAY;
const { getDb } = await import('../src/db.js');
const C = await import('../src/checkins.js');
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) process.exitCode = 1; };
const log = console.log; const quiet = async f => { console.log = () => {}; try { return await f(); } finally { console.log = log; } };

const db = getDb();
const H = 36e5, NOW = Date.parse('2026-12-01T10:30:00Z');
const ago = h => new Date(NOW - h * H).toISOString().slice(0, 19).replace('T', ' ');
const user = (email, hoursAgo, more = {}) => {
  db.prepare('INSERT INTO user (email, created_at, came_from, test, digest_off, news_off) VALUES (?,?,?,?,?,?)')
    .run(email, ago(hoursAgo), more.came_from || null, more.test || 0, more.off || 0, more.off || 0);
  return db.prepare('SELECT * FROM user WHERE email=?').get(email);
};
const use = (u, kind, detail, hoursAgo = 20) => db.prepare('INSERT INTO usage (user_id, kind, detail, at) VALUES (?,?,?,?)').run(u.id, kind, detail, ago(hoursAgo));
const kinds = id => db.prepare('SELECT kind FROM mail_log WHERE user_id=? ORDER BY id').pluck().all(id);
const at = (h, f) => quiet(() => C.runCheckins({ now: new Date(NOW + h * H), ...f }));

// Turned on 30 days ago; one account from before that.
db.prepare("INSERT INTO meta (k, v) VALUES ('checkins_from', ?)").run(ago(30 * 24));
const old = user('old@x.test', 40 * 24);
const used = user('used@x.test', 24, { came_from: 'ai:Claude' });
use(used, 'mcp', 'whoami {}'); use(used, 'mcp', 'landscape {"area":"obesity","phase_min":2}'); use(used, 'mcp', 'landscape {"area":"Obesity"}'); use(used, 'mcp', 'drug {"name":"tirzepatide"}');
const web = user('web@x.test', 24); use(web, 'search', 'heart failure');
const notyet = user('notyet@x.test', 10);          // used it, but only 10 hours old
use(notyet, 'search', 'nsclc');
const quietAi = user('quiet@x.test', 72, { came_from: 'ai:Claude' });
const quietWeb = user('quietweb@x.test', 72);
const early = user('early@x.test', 48);            // nothing done, only 2 days old
const testAcct = user('test@x.test', 72, { test: 1 });
const unsub = user('unsub@x.test', 72, { off: 1 });
const stale = user('stale@x.test', 12 * 24 + 0);   // 12 days, too late for a first check-in
const otherHour = user('hour@x.test', 75);         // 3 days and 3 hours: not their hour of day
const stopped = user('stopped@x.test', 5 * 24); use(stopped, 'search', 'obesity', 5 * 24); use(stopped, 'drugs_stopped', '30 new', 3);
const justStopped = user('juststopped@x.test', 6 * 24); use(justStopped, 'drugs_stopped', '5 new', 0.5);
const handled = user('handled@x.test', 6 * 24); use(handled, 'drugs_stopped', '5 new', 5);
db.prepare("INSERT INTO follow_up (user_id, kind, done_at) VALUES (?, 'allowance', ?)").run(handled.id, ago(2));
use(old, 'drugs_stopped', '9 new', 24 * 35);       // stopped before check-ins were turned on

// ---- the words ----
ok(JSON.stringify(C.topicsOf(used.id)) === '["obesity","tirzepatide"]', `topics: an AI app's lookups, whoami left out, case merged (${C.topicsOf(used.id)})`);
const u1 = C.buildUsed(used);
ok(u1.text.includes('I saw you asked Claude about obesity and tirzepatide.'), 'used, AI app: names the app and what they asked');
ok(C.buildUsed(web).text.includes('I saw you looked up heart failure.'), 'used, website: what they searched');
const q1 = C.buildQuiet(quietAi), q2 = C.buildQuiet(quietWeb);
ok(q1.text.includes('through Claude') && q1.text.includes('ask Claude:') && q1.text.includes('1. What made you want to try it?'), 'quiet, AI app: the three questions and a question to ask Claude');
ok(!q2.text.includes('Claude') && q2.text.includes('/app/welcome'), 'quiet, website: no AI app, a link to pick a landscape');
const l1 = C.buildLimit(stopped, '2026-12-15');
ok(l1.text.includes('until 15 December') && l1.subject === 'Your OpenLandscape limit', 'limit: the Solo end date in words');
ok([u1, q1, l1].every(d => d.html.includes('mail-logo.png') && d.text.startsWith('Hi,') && d.text.includes('Founder, OpenLandscape')), 'every one: Hi, a signature, HTML and plain text');
ok([u1, q1, l1].every(d => /Unsubscribe<\/a>/.test(d.html) && /Unsubscribe: https:\/\/openlandscape\.test\/unsubscribe\/all\?t=\S+$/.test(d.text)), 'every one: a small unsubscribe line, to unsubscribe from everything');
ok(!C.buildUsed(user('x<y@x.test', 24)).html.includes('x<y'), 'HTML is escaped');
db.prepare("DELETE FROM user WHERE email='x<y@x.test'").run();

// ---- who is due ----
const p = await at(0, { preview: true });
const due = Object.fromEntries(p.due.map(d => [d.to, d.kind]));
ok(due['used@x.test'] === 'checkin_used' && due['web@x.test'] === 'checkin_used', 'used it, a day old, at their hour: checkin_used');
ok(due['quiet@x.test'] === 'checkin_quiet' && due['quietweb@x.test'] === 'checkin_quiet', 'did nothing, 3 days old: checkin_quiet');
ok(due['stopped@x.test'] === 'checkin_limit', 'stopped by the free allowance 3 hours ago: checkin_limit');
ok(!['old@x.test', 'notyet@x.test', 'early@x.test', 'test@x.test', 'unsub@x.test', 'stale@x.test', 'hour@x.test', 'juststopped@x.test', 'handled@x.test'].some(e => due[e]),
  'nobody else: old account, too new, test, unsubscribed, too late, wrong hour, stopped under an hour ago, already dealt with on Today');
ok(!kinds(used.id).length, 'preview sends and logs nothing');

// ---- off, copy, on ----
ok((await at(0)).sent === 0 && !kinds(used.id).length, 'CHECKINS unset: nothing sent');
process.env.CHECKINS = 'copy';
const c = await at(0);
ok(c.sent === 5, `copy: the five due are "sent" (to the founder) (${c.sent})`);
ok(db.prepare('SELECT solo_until FROM user WHERE id=?').pluck().get(stopped.id) === null, 'copy: no Solo given');
ok((await at(0)).sent === 0, 'second run: nothing twice');
db.prepare('DELETE FROM mail_log').run();
process.env.CHECKINS = 'on';
ok((await at(0)).sent === 5, 'on: the five are sent');
const s = db.prepare('SELECT plan, solo_until FROM user WHERE id=?').get(stopped.id);
ok(s.plan === 'solo' && s.solo_until === new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10), `limit: Solo given for 14 days (${s.solo_until})`);
await at(1); await at(14); await at(24 * 3);
ok([used, web, quietAi, quietWeb, stopped].every(u => kinds(u.id).length === 1), 'later runs: no second check-in');
ok(kinds(early.id).join() === 'checkin_quiet' && kinds(notyet.id).join() === 'checkin_used', 'the two that were too new get theirs later, at their hour');
ok(kinds(used.id).join() === 'checkin_used', 'one check-in each, logged');

// Someone who got checkin_used and later hits the limit still gets the limit email; someone who got the limit email gets no other.
use(used, 'drugs_stopped', '20 new', -48);
await at(24 * 3);
ok(kinds(used.id).join() === 'checkin_used,checkin_limit', 'used first, then the limit: both, once each');
const late = user('late@x.test', 2); use(late, 'drugs_stopped', '1 new', 1.5);
await at(0);
ok(kinds(late.id).join() === 'checkin_limit', 'stopped on day one: the limit email');
await at(22);
ok(kinds(late.id).join() === 'checkin_limit', 'and no checkin_used after it');
delete process.env.CHECKINS;
