// PostHog read back for Growth (src/posthogstats.js): off without the key; asks the query API of the right project with the key;
// leaves out test accounts and the ones it is told to; turns the answers into Growth's numbers; keeps them 10 minutes; a part that
// fails stays empty, and when nothing answers Growth says so. Then Growth itself, drawn with those numbers.
import { tempDir } from './tmp.js';
import { join } from 'node:path';
process.env.DB_PATH = join(tempDir('ol-phread-'), 'test.db');
delete process.env.POSTHOG_PERSONAL_KEY; delete process.env.POSTHOG_PROJECT_ID; delete process.env.POSTHOG_API_HOST; delete process.env.POSTHOG_KEY;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) process.exitCode = 1; };
const P = await import('../src/posthogstats.js');
const { getDb } = await import('../src/db.js');
const ADM = await import('../src/admin.js');
const db = getDb();

ok(!P.phReadEnabled() && (await P.posthogGrowth(7)).off, 'no key: off, nothing asked');
process.env.POSTHOG_PERSONAL_KEY = 'phx_test'; process.env.POSTHOG_PROJECT_ID = 'abc';
ok(!P.phReadEnabled(), 'a project ID that is not a number: off');
process.env.POSTHOG_PROJECT_ID = '12345';
ok(P.phReadEnabled() && P.phLinks().heatmaps === 'https://eu.posthog.com/project/12345/heatmaps', 'reads from eu.posthog.com (not the events address), links to the project');

const TODAY = '2026-11-21', day = k => new Date(Date.parse(TODAY) - k * 864e5).toISOString().slice(0, 10);
const asked = [];
let mode = 'ok';
const answer = q => {
  if (/GROUP BY d$/.test(q.trim()) && /uniq\(person_id\)/.test(q)) return Array.from({ length: 14 }, (_, k) => [day(k), 10 + k]);
  if (/^SELECT uniqIf\(person_id, timestamp/.test(q)) return [[38, 15]];
  if (/countIf\(pv = 1\)/.test(q)) return [[day(0), 4, 100, 1], [day(1), 6, 150, 3], [day(8), 2, 60, 2]];
  if (/checkout_started/.test(q)) return [[38, 21, 9, 2, 0]];
  if (/INTERVAL 5 MINUTE/.test(q)) return [[2]];
  if (/\$rageclick/.test(q)) return [['/pricing', 3], ['/', 1]];
  if (/session_replay_events/.test(q)) { if (mode === 'part') throw new Error('no table'); return [[23]]; }
  if (/prev_pageview_duration/.test(q)) return [['/landscapes/obesity', 110, 0], ['/', 40, 1]];
  if (/count\(\) AS c, .* AS dash FROM events WHERE event = '\$pageview'/.test(q)) return [['/landscapes/obesity', 64, 0], ['/drugs/:id', 9, 0], ['/', 5, 1]];
  if (/\$browser/.test(q)) return [['Chrome', 27], ['Safari', 12]];
  if (/\$autocapture/.test(q)) return [['/pricing', 'Choose Solo', 9], ['/pricing', '', 4], ['/', 'Search', 22]];
  return [];
};
globalThis.fetch = async (url, opts = {}) => {
  const body = JSON.parse(opts.body), q = body.query.query;
  asked.push({ url: String(url), auth: opts.headers.authorization, kind: body.query.kind, q });
  if (mode === 'down') return { ok: false, status: 503, json: async () => ({ detail: 'down for a bit' }) };
  try { const results = answer(q); return { ok: true, status: 200, json: async () => ({ results }) }; }
  catch (e) { return { ok: false, status: 400, json: async () => ({ detail: e.message }) }; }
};

const g = await P.posthogGrowth(7, [3, 7], { today: TODAY });
ok(asked.length === 11 && asked.every(a => a.url === 'https://eu.posthog.com/api/projects/12345/query/' && a.auth === 'Bearer phx_test' && a.kind === 'HogQLQuery'), 'eleven HogQL questions to the project, with the key');
ok(asked.filter(a => /FROM events/.test(a.q)).every(a => a.q.includes("person.properties.test_account") && a.q.includes("distinct_id IN ('u3','u7')")), 'test accounts and the ones passed in (admins) left out of every question about events');
ok(asked.some(a => a.q.includes(`toDateTime('${day(6)} 00:00:00')`)) && asked.some(a => a.q.includes(`toDateTime('${day(13)} 00:00:00')`)), 'this week from 6 days ago, the week before from 13 days ago');
ok(g.people.now.length === 7 && g.people.now[6] === 10 && g.people.last[0] === 23 && g.people.total === 38 && g.people.before === 15, 'people per day and in all, this week and the week before');
ok(g.time.total === Math.round((4 * 100 + 6 * 150) / 10) && g.time.before === 60 && g.onePage.one === 4 && g.onePage.of === 10, 'time on site and one-page visits, weighted by visits');
ok(g.path.join() === '38,21,9,2,0' && g.live === 2 && g.recordings === 23 && g.angry[0].path === '/pricing', 'the path through the website, live now, recordings, angry clicks');
ok(g.viewed[0].path === '/landscapes/obesity' && g.viewed[0].secs === 110 && g.viewed[1].secs === null && g.browsers[0].name === 'Chrome', 'most viewed with time on page, browsers');
ok(g.clicks['/pricing'][0].text === 'Choose Solo' && g.clicks['/pricing'][1].text === '' && g.clicks['/'][0].c === 22, 'most clicked on Pricing and Home (no words when signed in)');
ok(g.viewed[2].path === '/' && g.viewed[2].dash && g.viewed[2].secs === 40, 'a page in the dashboard is told apart from the same address on the website ("/" is not the Home page there)');
await P.posthogGrowth(7, [3, 7], { today: TODAY });
ok(asked.length === 11, 'kept: asking again within 10 minutes asks PostHog nothing');

// The questions themselves, as on the live site (two addresses). Each of these was wrong until 23 Nov 2026.
{
  const none = P.questions(7, [3], TODAY);
  ok(!Object.values(none).some(q => q.includes('$host IN')), 'run on one address (no PUBLIC_URL): nothing is left out by address');
  process.env.PUBLIC_URL = 'https://openlandscape.app'; process.env.DASHBOARD_URL = 'https://dashboard.openlandscape.app';
  const q = P.questions(7, [3], TODAY), HOSTS = "properties.$host IN ('openlandscape.app','www.openlandscape.app','dashboard.openlandscape.app')";
  const events = Object.entries(q).filter(([, v]) => / FROM events/.test(v));
  ok(events.length === 10 && events.every(([, v]) => v.includes(`(properties.$host IS NULL OR ${HOSTS})`)), 'every question about events counts only our two live addresses (a copy on someone\'s computer sends its visits to the same PostHog), and keeps the server\'s own events');
  ok(q.recordings.includes('start_time >=') && !q.recordings.includes('min_first_timestamp') && q.recordings.includes("domain(first_url) IN ('openlandscape.app'") && q.recordings.includes("distinct_id NOT IN ('u3')"), 'recordings: asked by a field PostHog has, the live addresses only, without the admins\' own');
  const deep = new RegExp(q.path.match(/match\(properties\.\$pathname, '([^']+)'\)/)[1]);
  ok(['/landscapes/obesity', '/drugs/:id', '/diseases/obesity', '/companies/amgen', '/targets/her3', '/l/:id', '/search', '/app/drugs/x'].every(p => deep.test(p)) && !['/', '/pricing', '/landscapes', '/signin', '/connect'].some(p => deep.test(p)),
    'a data page is any landscape, drug, company, disease or target page, or a search or kept landscape in the dashboard; not the list of landscapes');
  ok(q.live.includes("properties.$lib = 'web'"), 'live now: people on a page, not accounts whose AI app asked something');
  ok(q.clicks.includes("NOT (properties.$host = 'dashboard.openlandscape.app')") && q.viewed.includes("properties.$host = 'dashboard.openlandscape.app' AS dash"), 'Home page clicks are the website\'s; most viewed keeps the dashboard\'s pages apart');
  delete process.env.PUBLIC_URL; delete process.env.DASHBOARD_URL;
}

P.clearPhCache(); mode = 'part';
const part = await P.posthogGrowth(7, [], { today: TODAY });
ok(part.recordings === null && part.live === 2, 'one question fails: only its part is empty');
P.clearPhCache(); mode = 'down'; asked.length = 0;
const down = await P.posthogGrowth(7, [], { today: TODAY });
ok(/503 down for a bit/.test(down.error), 'PostHog down: said plainly');
await P.posthogGrowth(7, [], { today: TODAY });
ok(asked.length === 11, 'and not asked again on every page load (a minute)');

// Growth with PostHog's numbers
P.clearPhCache(); mode = 'ok';
const html = await ADM.PAGES_BY_ROUTE['/admin/growth'](db, { token: '', query: {}, params: {} });
ok(['class="g3-funnel"', 'Opened a data page', '<code>/</code> <small>dashboard</small>', '>38<', '2 people', '23 <a href="https://eu.posthog.com/project/12345/replay/home"', 'Choose Solo', 'No words (an icon, or a signed-in click)',
  '<code>/landscapes/obesity</code>', '1m 50s', 'Chrome', 'project/12345/heatmaps'].every(w => html.includes(w)) && !html.includes('PostHog is not connected'), 'Growth shows PostHog\'s numbers in its cards, with links into PostHog');
ok(!/posthog\.init/.test(html), 'and still never loads PostHog in the admin page');
