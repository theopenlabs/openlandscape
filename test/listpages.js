// List pages for a signed-in Free account (23 Nov 2026): a disease, company or target page opens with its top 50 drugs and counts
// only those toward the 500 free drugs a month; "Show 50 more" and "Show all" show and count the rest. Before, one disease page
// counted its whole list (up to 500) the moment it opened. Solo still gets the whole list. Also: the pages an account opens are
// kept with it (once a day per page), and the day it was seen. On a throwaway copy of the local data, with a real server.
import { tempDir } from './tmp.js';
import { spawn } from 'node:child_process';
import { copyFileSync, constants, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import Database from 'better-sqlite3';

const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) process.exitCode = 1; };
const { DB_PATH: DATA } = await import('../src/db.js');
const has = existsSync(DATA) && (() => { const d = new Database(DATA, { readonly: true }); try { return d.prepare('SELECT count(*) FROM trial_mesh').pluck().get() > 0; } catch { return false; } finally { d.close(); } })();
if (!has) { console.log('SKIP  list pages: no trial data in this database'); process.exit(0); }

const DB_PATH = join(tempDir('ol-listpages-'), 'test.db');
copyFileSync(DATA, DB_PATH, constants.COPYFILE_FICLONE);   // the data without its unsaved tail is enough: pages are read from saved tables
const db = new Database(DB_PATH);
const sha = s => createHash('sha256').update(s).digest('hex');
const account = (email, plan) => {
  const id = db.prepare('INSERT INTO user (email, plan) VALUES (?, ?)').run(email, plan).lastInsertRowid;
  db.prepare("INSERT INTO session (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now','+1 day'))").run(sha('s-' + email), id);
  return { id, cookie: `op_session=s-${email}` };
};
const free = account('free@list.test', 'free'), solo = account('solo@list.test', 'solo');

const PORT = 8000 + Math.floor(Math.random() * 900), BASE = `http://localhost:${PORT}`;
const env = { ...process.env, PORT, DB_PATH, PUBLIC_URL: '', DASHBOARD_URL: '', COOKIE_DOMAIN: '', NODE_ENV: 'test', RESEND_API_KEY: '', POSTHOG_KEY: '' };
const srv = spawn(process.execPath, ['src/server.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
let log = '';
srv.stdout.on('data', d => { log += d; });
await new Promise((res, fail) => { srv.stdout.on('data', () => /running on/.test(log) && res()); srv.on('exit', c => fail(new Error('server exited ' + c))); });

const open = async (path, who) => { const r = await fetch(BASE + path, { redirect: 'manual', headers: { cookie: who.cookie } }); return { status: r.status, html: await r.text() }; };
const rowsOf = h => (h.match(/<tr [^>]*data-f=/g) || []).length;
const seen = who => db.prepare('SELECT count(*) FROM drug_seen WHERE user_id=?').pluck().get(who.id);
const pagesKept = who => db.prepare("SELECT detail FROM usage WHERE user_id=? AND kind='page' ORDER BY id").pluck().all(who.id);

try {
  // A disease with more than 150 drugs (and at most 500, so "all" is the whole list).
  const { diseaseDrugs } = await import('../src/diseasemap.js');
  const slug = ['psoriasis', 'obesity', 'asthma', 'breast-neoplasms', 'heart-failure'].find(s => { try { const n = diseaseDrugs(s)?.stats.programs; return n > 150 && n <= 500; } catch { return false; } });
  ok(!!slug, `a disease page with 150 to 500 drugs in this data: ${slug}`);
  const total = diseaseDrugs(slug).stats.programs, path = `/diseases/${slug}`;

  let p = await open(path, free);
  ok(p.status === 200 && rowsOf(p.html) === 50 && seen(free) === 50, `Free: ${slug} (${total} drugs) opens with its top 50, and 50 count toward the allowance, not ${total} (shown ${rowsOf(p.html)}, counted ${seen(free)})`);
  ok(p.html.includes(`Showing the top 50 of ${total.toLocaleString('en-US')} drugs`) && p.html.includes(`href="${path}?show=100"`) && p.html.includes('Show 50 more') && p.html.includes(`href="${path}?show=all"`), 'under the 50: how many there are, "Show 50 more" and "Show all"');
  p = await open(path, free);
  ok(seen(free) === 50, 'opening it again costs nothing');
  p = await open(`${path}?show=100`, free);
  ok(rowsOf(p.html) === 100 && seen(free) === 100 && p.html.includes(`href="${path}?show=150"`), 'Show 50 more: 100 shown, 100 counted, the next step offered');
  p = await open(`${path}?show=all`, free);
  ok(rowsOf(p.html) === total && seen(free) === total && !p.html.includes('Show 50 more'), `Show all: the whole list, all ${total} counted`);
  ok((await open(`${path}?show=-5`, free)).status === 200 && (await open(`${path}?show=abc`, free)).status === 200, 'a wrong ?show= still opens the page');

  // Past the allowance the page still works as before: the top 20 and the meter.
  db.prepare('DELETE FROM drug_seen WHERE user_id=?').run(free.id);
  const fill = db.prepare("INSERT INTO drug_seen (user_id, program_id, first_day) VALUES (?, ?, date('now'))");
  for (let i = 0; i < 480; i++) fill.run(free.id, 'filler-' + i);
  p = await open(path, free);
  ok(rowsOf(p.html) === 20 && p.html.includes('Showing the top 20 of') && seen(free) === 480, 'with 20 free drugs left, the next 50 do not fit: the top 20 and the meter, nothing counted');

  p = await open(path, solo);
  ok(rowsOf(p.html) === total && seen(solo) === total && !p.html.includes('Show 50 more'), 'Solo: the whole list at once, as before');

  // The pages an account opens, kept once a day per page; and the day it was seen.
  ok(pagesKept(free).join() === path && pagesKept(solo).join() === path, `the page is kept with the account, once however often it is opened today (got ${pagesKept(free).join(', ')})`);
  await open('/diseases/no-such-disease-at-all', free);
  ok(pagesKept(free).length === 1, 'a page that does not exist is not kept');
  ok(db.prepare("SELECT count(*) FROM seen_day WHERE user_id=? AND day=date('now')").pluck().get(free.id) === 1, 'the day the account was seen is kept, once');
} finally { srv.kill(); db.close(); }
