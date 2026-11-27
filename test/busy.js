// A job that reads and then writes inside one transaction must not die when the live site writes in between (20 Nov 2026:
// a deploy's regroup stopped with "database is locked"). Transactions take the write lock when they begin, so the other
// writer waits its turn instead.
import { tempDir } from './tmp.js';
import { join } from 'node:path';
import Database from 'better-sqlite3';

process.env.DB_PATH = join(tempDir('ol-busy-'), 'test.db');
const { getDb } = await import('../src/db.js');
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) process.exitCode = 1; };

const db = getDb(), site = new Database(process.env.DB_PATH, { timeout: 0 });
const set = c => c.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('busy_test', ?)");
let siteSaid = '', jobSaid = '';
try {
  db.transaction(() => {
    db.prepare('SELECT count(*) FROM meta').get();                     // the job reads
    try { set(site).run('site'); } catch (e) { siteSaid = e.code; }    // the live site writes in between
    set(db).run('job');                                                // the job writes
  })();
} catch (e) { jobSaid = e.code; }
ok(!jobSaid, `a read-then-write job finishes while the site writes${jobSaid ? ` (got ${jobSaid})` : ''}`);
ok(siteSaid === 'SQLITE_BUSY', 'the site is told to wait its turn meanwhile');
ok(db.prepare("SELECT v FROM meta WHERE k='busy_test'").pluck().get() === 'job', "the job's write is kept");
set(site).run('site');
ok(db.prepare("SELECT v FROM meta WHERE k='busy_test'").pluck().get() === 'site', 'the site writes once the job is done');
