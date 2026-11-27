// Drugs people search for, checked by hand (seed/searched.js, step 20): the seed file is complete and loaded, and on a throwaway
// database a drug's old unchecked address ("/drugs/auto:lecanemab|eisaiinc") moves to its checked one, which is indexed and in
// the sitemap; an unchecked row renamed when its owner became a known company moves too; an unknown name is not found.
import { tempDir } from './tmp.js';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) process.exitCode = 1; };

// ---- the seed file ----
const S = await import('../seed/searched.js');
const { SEEDS } = await import('../seed/index.js');
ok(SEEDS.includes(S), 'seed/searched.js is loaded with the other seed files');
ok(S.drugs.length === 30, `30 drugs (${S.drugs.length})`);
const companyIds = new Set(SEEDS.flatMap(s => s.companies.map(c => c[0])));
const bad = S.drugs.filter(([name, cos, aliases, mech, , src]) => !cos.length || !cos.every(c => companyIds.has(c)) || !/^https:\/\//.test(src || '') || !mech || !Array.isArray(aliases));
ok(!bad.length, `every drug has known owners, a mechanism and a source (${bad.map(d => d[0]).join(', ') || 'all fine'})`);
const names = d => [d[0], ...d[2].map(a => a.replace(/\?$/, '').replace(/^~/, ''))].map(n => n.toLowerCase().replace(/[^a-z0-9]+/g, ''));
const others = new Map();
for (const s of SEEDS) if (s !== S) for (const d of s.drugs) for (const n of names(d)) others.set(n, d[0]);
const clash = S.drugs.flatMap(d => names(d).filter(n => others.has(n)).map(n => `${d[0]}/${others.get(n)}`));
ok(!clash.length, `no name or code is shared with a drug in another seed file (${clash.join(', ') || 'none'})`);
ok(S.statuses.every(([d, , level, url]) => S.drugs.some(x => x[0] === d) && [4, 5].includes(level) && /^https:\/\//.test(url)), 'every status names a drug in the file, a level and a source');

// ---- old addresses on a throwaway database ----
const PORT = 8000 + Math.floor(Math.random() * 900), BASE = `http://localhost:${PORT}`;
const DB_PATH = process.env.DB_PATH = join(tempDir('ol-searched-'), 'test.db');
const { getDb, norm } = await import('../src/db.js');
const Q = await import('../src/query.js');
const db = getDb();
const program = (id, name, curated, nct) => {
  db.prepare("INSERT INTO program (id, drug_id, name, aliases, company, company_ids, curated, mechanism) VALUES (?,?,?,'[]','Eisai','[]',?,'Amyloid antibody')").run(id, curated ? id : null, name, curated);
  db.prepare("INSERT INTO trial (nct, phase, phase_label, status, title, sponsor, conditions, primary_completion) VALUES (?,3,'Phase 3','RECRUITING','A study','Eisai Inc.','[\"Alzheimer Disease\"]','2028-06')").run(nct);
  db.prepare('INSERT INTO trial_program (nct, program_id, matched_on) VALUES (?,?,?)').run(nct, id, id);
};
db.prepare("INSERT INTO drug (id, name, companies, curated) VALUES ('lecanemab', 'lecanemab', '[]', 1)").run();
program('lecanemab', 'lecanemab', 1, 'NCT00000001');
db.prepare("INSERT INTO drug_alias (alias_norm, alias, drug_id, confirmed, source, kind, lang, auto) VALUES (?,?,?,1,'canonical name','canonical','en',0), (?,?,?,1,'x','code','en',0)")
  .run(norm('lecanemab'), 'lecanemab', 'lecanemab', norm('BAN2401'), 'BAN2401', 'lecanemab');
program('auto:otherdrug|acme', 'Otherdrug', 0, 'NCT00000002');
program('auto:twindrug|acme', 'Twindrug', 0, 'NCT00000003');
program('auto:twindrug|zenith', 'Twindrug', 0, 'NCT00000004');

ok(Q.drug('auto:lecanemab|eisaiinc')?.id === 'lecanemab', 'an old unchecked address opens the checked drug');
ok(Q.drug('auto:ban2401|eisaiinc')?.id === 'lecanemab', 'so does an old address under one of its codes');
ok(Q.drug('auto:otherdrug|acme')?.id === 'auto:otherdrug|acme', 'an unchecked row still opens itself');
ok(Q.drug('auto:nosuchdrug|acme') === null, 'an unknown name: no drug');
ok(Q.drug('auto:otherdrug|acmepharmaceuticalsinc')?.id === 'auto:otherdrug|acme', 'a row renamed when its owner became a known company: the old address opens it');
ok(Q.drug('auto:twindrug|acmeinc') === null, 'two rows left with that name: the old address opens neither');

const env = { ...process.env, PORT, DB_PATH, PUBLIC_URL: '', DASHBOARD_URL: '', COOKIE_DOMAIN: '', NODE_ENV: 'test', RESEND_API_KEY: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' };
const srv = spawn(process.execPath, ['src/server.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
let log = '';
srv.stdout.on('data', d => { log += d; });
await new Promise((res, fail) => { srv.stdout.on('data', () => /running on/.test(log) && res()); srv.on('exit', c => fail(new Error('server exited ' + c))); });
const get = path => fetch(BASE + path, { redirect: 'manual' });
try {
  let r = await get('/drugs/auto%3Alecanemab%7Ceisaiinc');
  ok(r.status === 301 && r.headers.get('location') === '/drugs/lecanemab', `old address moves to /drugs/lecanemab (${r.status} ${r.headers.get('location')})`);
  r = await get('/drugs/auto%3Alecanemab%7Ceisaiinc?x=1');
  ok(r.status === 301 && r.headers.get('location') === '/drugs/lecanemab?x=1', 'the query string goes along');
  r = await get('/drugs/lecanemab');
  const html = await r.text();
  ok(r.status === 200 && !/noindex/.test(html), 'the checked page opens and is not noindex');
  r = await get('/drugs/auto%3Aotherdrug%7Cacme');
  ok(r.status === 200 && /noindex/.test(await r.text()), 'an unchecked row stays at its address, noindex');
  ok((await get('/drugs/auto%3Anosuchdrug%7Cacme')).status === 404, 'an unknown old address: not found');
  r = await get('/drugs/auto%3Aotherdrug%7Cacmepharmaceuticalsinc');
  ok(r.status === 301 && r.headers.get('location') === '/drugs/auto%3Aotherdrug%7Cacme', `a renamed row's old address moves to the new one (${r.headers.get('location')})`);
  const map = await (await get('/sitemap.xml')).text();
  ok(map.includes('/drugs/lecanemab</loc>') && !map.includes('otherdrug'), 'the checked drug is in the sitemap, the unchecked row is not');
} finally {
  srv.kill();
}
