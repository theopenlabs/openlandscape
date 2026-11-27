// What Google may keep (20 Nov): nothing on the dashboard's address, and no Follow links. Two addresses on one throwaway
// server: localhost is the website, 127.0.0.1 the dashboard.
import { tempDir } from './tmp.js';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const PORT = 8000 + Math.floor(Math.random() * 900), SITE = `http://localhost:${PORT}`, DASH = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, PORT, DB_PATH: join(tempDir('ol-indexing-'), 'test.db'), PUBLIC_URL: SITE, DASHBOARD_URL: DASH, COOKIE_DOMAIN: '', NODE_ENV: 'test', RESEND_API_KEY: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' };
const srv = spawn(process.execPath, ['src/server.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
let log = '';
await new Promise((ok, fail) => { srv.stdout.on('data', d => { log += d; /running on/.test(log) && ok(); }); srv.on('exit', c => fail(new Error('server exited ' + c))); });

const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) process.exitCode = 1; };
const get = url => fetch(url, { redirect: 'manual' });
const tag = r => r.headers.get('x-robots-tag');

try {
  let r = await get(DASH + '/robots.txt'), t = await r.text();
  ok(r.status === 200 && !/^Disallow: \/$/m.test(t), 'dashboard robots.txt lets Google fetch its pages');
  r = await get(DASH + '/landscapes');
  ok(r.status === 302 && r.headers.get('location') === SITE + '/landscapes' && tag(r) === 'noindex', 'dashboard /landscapes, signed out: to the website, noindex');
  r = await get(DASH + '/signin');
  ok(r.status === 200 && tag(r) === 'noindex', 'dashboard sign-in page: noindex');
  r = await get(SITE + '/landscapes');
  ok(r.status === 200 && !tag(r), 'website /landscapes: no noindex');
  t = await (await get(SITE + '/robots.txt')).text();
  ok(!t.includes('/follow') && t.includes('Disallow: /search'), 'website robots.txt lets Google fetch /follow');
  const follow = '/follow?kind=company&id=hansoh';
  r = await get(SITE + follow);
  ok(r.status === 302 && r.headers.get('location') === DASH + follow, 'website Follow link: to the dashboard');
  r = await get(DASH + follow);
  const next = r.headers.get('location');
  ok(r.status === 302 && next.startsWith('/signin?next=') && tag(r) === 'noindex', 'dashboard Follow link, signed out: to sign-in');
  r = await get(DASH + next); t = await r.text();
  ok(r.status === 200 && tag(r) === 'noindex' && t.includes('<meta name="robots" content="noindex">'), 'where a Follow link ends: a noindex page');
} finally { srv.kill(); }
