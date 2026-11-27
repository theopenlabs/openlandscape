// Admin dashboard: the product's own dashboard frame,
// organised around what the admin comes to do. Today (what needs you, with the button that finishes it; what broke; is it working),
// People (help one person: give Solo free, emails off, sign out everywhere, delete), then the numbers: Growth, Interest, Money,
// Health. Each page is a function of the database and the request ({ token, query, params }) returning HTML, or null for
// "Not found"; each action takes ({ params, body, by }) and says where to go next. src/server.js checks access (isAdmin).
import { readFileSync, statSync, statfsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promises as dns } from 'node:dns';
import { isIPv4 } from 'node:net';
import { DB_PATH } from './db.js';
import { track } from './analytics.js';
import { esc } from '../web/table.js';
import { icon, logo } from '../web/icons.js';
import { BRAND, adminDoc, menuButton, themeSwitch } from './pages/shared.js';
import { reviewSummary, reviewBody } from './review.js';
import { BOT_AGENT } from './visits.js';
import { country } from './country.js';
import { DRUGS, PAGES } from './limits.js';
import { LABEL as JOB_LABEL } from './jobrun.js';
import { suggest } from './suggest.js';
import { drug } from './query.js';
import { gscEnabled, gscSummary } from './searchconsole.js';
import { posthogGrowth, phReadEnabled, phLinks } from './posthogstats.js';

export const FOUNDING_PLACES = 50;
const PRICE = { solo: 49, solo_year: 490 / 12 };   // monthly revenue per plan, dollars
const DUE_HOURS = 48;                               // an item waiting longer is late (red); custom orders: the 48-hour clock

// ---------- the funnel (/admin/metrics JSON and Usage) ----------
// Accounts made in the last `days`, by why they were made (user.came_from), and how many of each went on to each step.
const CAME = { 'follow:drug': 'Follow on a drug page', 'follow:company': 'Follow on a company page', 'follow:landscape': 'Follow on a landscape',
  'follow:solo': 'Choose Solo in a Follow box', pricing: 'Choose Solo on Pricing', 'shared:landscape': 'A shared landscape', 'shared:search': 'A shared search link',
  'landing:search': 'The landing page search', signin: 'Start free or Sign in', other: 'Another page', '': 'Not recorded (older accounts)' };
// From a drug, company, target, disease or landscape page (src/server.js cameFrom). "pagelimit:" is what all of these were kept
// as until 23 Nov 2026, whatever the reason, so it reads as what we know: they signed in from such a page.
const PAGE_WHY = { list: 'See all drugs on', limit: 'Page limit on', page: 'Signed in from', pagelimit: 'Signed in from' };
const PAGE_KIND = { drugs: 'drug', companies: 'company', targets: 'target', diseases: 'disease', landscapes: 'landscape' };
export const cameLabel = c => CAME[c ?? ''] || (/^ai:/.test(c) ? `AI app: ${c.slice(3)}` : PAGE_WHY[c.split(':')[0]] ? `${PAGE_WHY[c.split(':')[0]]} a ${PAGE_KIND[c.split(':')[1]] || 'data'} page` : c);
export function funnel(db, days) {
  const has = (sql) => `sum(CASE WHEN EXISTS (${sql}) THEN 1 ELSE 0 END)`;
  return db.prepare(`SELECT coalesce(u.came_from, '') AS came_from, count(*) AS accounts,
      ${has("SELECT 1 FROM usage x WHERE x.user_id=u.id AND x.kind='landscape'")} AS picked_landscape,
      ${has("SELECT 1 FROM usage x WHERE x.user_id=u.id AND x.kind='search'")} AS searched,
      ${has("SELECT 1 FROM oauth_token t WHERE t.user_id=u.id UNION SELECT 1 FROM usage x WHERE x.user_id=u.id AND x.kind='mcp'")} AS connected_ai,
      ${has("SELECT 1 FROM saved_landscape f WHERE f.user_id=u.id AND u.plan != 'free'")} AS followed,
      ${has("SELECT 1 FROM usage x WHERE x.user_id=u.id AND x.kind='checkout'")} AS started_payment,
      ${has("SELECT 1 FROM payment pm WHERE pm.user_id=u.id")} AS paid,
      ${has("SELECT 1 FROM user v WHERE v.id=u.id AND v.last_seen IS NOT NULL AND date(v.last_seen) > date(v.created_at, '+6 days')")} AS came_back
    FROM user u WHERE u.created_at >= datetime('now', ?) AND coalesce(u.test,0)=0 GROUP BY coalesce(u.came_from, '') ORDER BY accounts DESC`).all(`-${days} days`)
    .map(r => ({ ...r, label: cameLabel(r.came_from) }));
}

// ---------- small helpers ----------
const n = x => Number(x || 0).toLocaleString('en-US');
const plural = (c, one, many = one + 's') => `${n(c)} ${c === 1 ? one : many}`;
const day = s => (s ? String(s).slice(0, 10) : '');
const when = s => (s ? String(s).slice(0, 16).replace('T', ' ') : '');
const money = (cents, cur = 'usd') => (String(cur).toLowerCase() === 'usd' ? '$' : '') + (Number(cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + (String(cur).toLowerCase() === 'usd' ? '' : ' ' + String(cur).toUpperCase());
const toDate = s => new Date(String(s).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(String(s)) || String(s).length <= 10 ? '' : 'Z'));
const hoursSince = s => (Date.now() - toDate(s).getTime()) / 36e5;
const ago = s => { if (!s) return ''; const h = hoursSince(s); return h < 1 ? 'just now' : h < 48 ? `${Math.floor(h)} h ago` : `${Math.floor(h / 24)} days ago`; };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dShort = s => { if (!s) return ''; const d = toDate(day(s)); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };              // 17 Nov
const dDay = s => { if (!s) return ''; const d = toDate(day(s)); return `${WD[d.getUTCDay()]} ${dShort(s)}`; };                        // Tue 17 Nov
const dTime = s => (s ? `${dShort(s)} ${String(s).slice(11, 16)}` : '');                                                              // 17 Nov 14:02
const stripeUrl = (path, live) => `https://dashboard.stripe.com/${live ? '' : 'test/'}${path}`;
const KIND = { landscape: 'Opened a landscape', search: 'Searched', search_none: 'Search found nothing', mcp: 'AI app asked', csv: 'Downloaded a CSV',
  checkout: 'Pressed Choose Solo', page: 'Opened a page', drugs_stopped: 'Stopped by the drug allowance', drugs_alert: 'Near the drug allowance', follow: 'Followed', slide: 'Made a slide' };
const MAIL = { welcome: 'Welcome', hello: 'Hello (at sign-up)', news: 'Big news (Free)', upgrade: 'Thank you for Solo', monday: 'Monday email',
  checkin_used: 'Check-in from Lush: did it help', checkin_quiet: 'Check-in from Lush: did it work', checkin_limit: 'Check-in from Lush: limit, Solo given',
  signin: 'Sign-in email', talk: 'Talk to us (to us)', admin: 'Note to us', other: 'Other' };
const TROUBLE = { payment_failed: 'Payment failed', cancel_planned: 'Cancelled', ended: 'Solo ended' };
const clientName = info => { try { return JSON.parse(info || '{}').client_name || 'An app'; } catch { return 'An app'; } };
const red = s => `<span class="bad">${s}</span>`;
const isoDay = (d = new Date()) => d.toISOString().slice(0, 10);
const addDays = (s, k) => isoDay(new Date(Date.parse(s + 'T00:00:00Z') + k * 864e5));
const dayWords = s => { const d = day(s), t = isoDay(); return d === t ? 'today' : d === addDays(t, -1) ? 'yesterday' : `on ${dDay(s)}`; };   // today, yesterday, on Tue 17 Nov


// A link inside the admin area, keeping ?token= when the page was opened with one.
export const link = (token, path, params = {}) => {
  const p = new URLSearchParams(Object.entries({ ...params, ...(token ? { token } : {}) }).filter(([, v]) => v !== '' && v != null));
  return `/admin${path}${[...p].length ? '?' + p : ''}`;
};
// The product's parts: a box with its header, labelled rows, a feed, a stat.
const box = (title, ic, inner, { count, more = '', id = '', cls = '' } = {}) => `<section class="box${cls ? ' ' + cls : ''}"${id ? ` id="${id}"` : ''}><div class="boxhead">${ic ? icon(ic) : ''}<h2>${title}${count != null ? `<span class="count">${n(count)}</span>` : ''}</h2>${more}</div>${inner}</section>`;
const nothing = s => `<p class="nothing">${s}</p>`;
const rows = (items, empty = 'Nothing here.') => (items.length ? `<dl class="rows">${items.map(r => `<div><dt${r.late ? ' class="late"' : ''}>${r.dt}</dt><dd>${r.dd}${r.d ? `<span class="d">${r.d}</span>` : ''}</dd>${r.acts ? r.acts : ''}</div>`).join('')}</dl>` : nothing(empty));
const feed = (items, empty = 'Nothing yet.') => (items.length ? `<ul class="feed">${items.map(([w, who, ev]) => `<li><span class="when">${w}</span><span class="who"><b>${who}</b></span><span class="ev">${ev}</span></li>`).join('')}</ul>` : nothing(empty));
const stat = (k, v, s = '') => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
const head = (title, desc = '', intro = '') => `<div class="phead"><h1>${title}</h1>${intro ? `<p class="intro">${intro}</p>` : ''}${desc ? `<p class="desc">${desc}</p>` : ''}</div>`;
// A table inside a box: cells are HTML already escaped; numbers are right-aligned.
function table(headRow, body, empty = 'Nothing yet.') {
  if (!body.length) return nothing(empty);
  const label = i => String(headRow[i] ?? '').replace(/<[^>]+>/g, '').replace(/"/g, '');
  const cell = (c, i) => `<td${typeof c === 'number' ? ' class="n"' : ''}${label(i) ? ` data-l="${label(i)}"` : ''}>${typeof c === 'number' ? n(c) : c ?? ''}</td>`;
  const numeric = i => body.some(r => typeof r[i] === 'number');
  return `<div class="tw"><table><tr>${headRow.map((h, i) => `<th${numeric(i) ? ' class="n"' : ''}>${h}</th>`).join('')}</tr>${body.map(r => `<tr>${r.map(cell).join('')}</tr>`).join('')}</table></div>`;
}
// A plain bar beside a number: [label, count, note] rows, longest = full width.
function bars(list, empty = 'Nothing yet.') {
  if (!list.length) return nothing(empty);
  const max = Math.max(1, ...list.map(r => r[1]));
  return `<div class="bars">${list.map(([label, v, note]) => `<div class="b"><span class="l" title="${esc(label)}">${esc(label)}</span><span class="t"><i style="width:${Math.max(1, Math.round((100 * v) / max))}%"></i></span><span class="v">${n(v)}${note ? ` <small>${esc(note)}</small>` : ''}</span></div>`).join('')}</div>`;
}
const note = s => `<p class="note">${s}</p>`;
// A one-button form that does one thing (POST, admin only; src/server.js).
const act = (token, path, label, { cls = '', fields = '' } = {}) => `<form class="ra" method="post" action="${link(token, path)}">${fields}<button class="btn sm${cls ? ' ' + cls : ''}" type="submit">${label}</button></form>`;

// A "⋯" menu of more actions (a <details>, so it opens without a script; web/admin.js closes it on a click elsewhere).
const DOTS = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
const menu = items => `<details class="pm"><summary class="pm-btn" aria-label="More actions" title="More">${DOTS}</summary><div class="pm-list">${items}</div></details>`;
// Test accounts (Today's "Test account", or the person's page): left out of Today and every admin number.
const testEmails = db => new Set(db.prepare('SELECT lower(email) FROM user WHERE test=1').pluck().all());
// Today's Review row: how many items wait, by what the review page suggests.
const reviewLine = rv => [rv.news && `${plural(rv.news, 'regulator news item')} ${rv.news === 1 ? 'waits' : 'wait'} for you${rv.news ? `: ${[rv.publish && `${n(rv.publish)} ${rv.publish === 1 ? 'looks' : 'look'} new`, rv.dismiss && `${n(rv.dismiss)} ${rv.dismiss === 1 ? 'looks' : 'look'} like old news`, rv.check && `${n(rv.check)} ${rv.check === 1 ? 'is' : 'are'} your call`].filter(Boolean).join(', ')}` : ''}.`,
  rv.rows && `${plural(rv.rows, 'drug row')} a reader doubted.`].filter(Boolean).join(' ');

// What an action says afterwards (?ok= or ?err= in the address it goes back to).
const SAID = {
  done: 'Marked done.', ignored: 'Ignored. It is under Done lately.', test: 'Marked as a test account: left out of Today and every number. Undo it on their page.', untest: 'No longer a test account.', delivered: 'Marked delivered.', solo: 'Solo given. It goes back to Free by itself after the date.', soloend: 'Back on Free.',
  emailsoff: 'All their emails are off.', signout: 'Signed out on every browser.', deleted: 'Account deleted. Only a line that an account was deleted stays.',
  baddate: 'Pick a day after today, within two years.', paying: 'They pay for Solo in Stripe. Change or cancel it there.', wrongemail: 'That is not their email, so nothing was deleted.',
};
const flash = query => (SAID[query.ok] ? `<div class="flash">${SAID[query.ok]}</div>` : SAID[query.err] ? `<div class="flash error">${SAID[query.err]}</div>` : '');

// ---------- the frame ----------
const NAV = [['', 'Today', 'home'], ['/people', 'People', 'user'], ['/review', 'Review', 'check']];
const NUMBERS = [['/growth', 'Growth', 'pulse'], ['/interest', 'Interest', 'search'], ['/money', 'Money', 'card'], ['/health', 'Health', 'database']];
function sidebar(db, here, token) {
  const counts = { '': needs(db, token).length, '/review': (c => (c ? n(c) : ''))(reviewSummary(db).total), '/money': dollars(mrr(payers(db).filter(p => p.live === 1))),
    '/growth': (c => (c ? `${n(c)} new` : ''))(cohort(db, addDays(isoDay(), -6), isoDay()).length),
    '/interest': (c => (c ? n(c) : ''))(new Set(db.prepare("SELECT lower(x.detail) AS d, u.email, u.test FROM usage x JOIN user u ON u.id=x.user_id WHERE x.kind='search_none' AND date(x.at) >= date('now','-6 days')").all().filter(notAdmin).map(r => r.d)).size),
    '/health': healthChecks(db).some(c => c.state === 'bad') ? dotHtml('bad', 'Something needs a look') : dotHtml('ok', 'Everything is working') };
  const it = ([p, label, ic]) => `<a class="it${p === here ? ' on' : ''}" href="${link(token, p)}"${p === here ? ' aria-current="page"' : ''}>${icon(ic)}<span class="t">${label}</span>${counts[p] ? `<span class="n">${counts[p]}</span>` : ''}</a>`;
  return `<aside class="side">
  <div class="side-bar"><a class="logo" href="${link(token, '')}">${logo()}Admin</a>${menuButton('sidebody')}</div>
  <div class="side-body" id="sidebody"><div class="side-scroll">
  <nav class="grp" aria-label="Admin">${NAV.map(it).join('')}</nav>
  <nav class="grp" aria-label="Numbers"><div class="lbl">Numbers</div>${NUMBERS.map(it).join('')}</nav>
  </div>
  <div class="side-foot"><div class="it themerow">${icon('contrast')}<span class="t">Theme</span>${themeSwitch()}</div><a class="it" href="/app">${icon('arrow')}<span class="t">Back to ${BRAND}</span></a></div></div>
</aside>`;
}
function shell(db, title, here, body, token, cls = '') {
  return adminDoc({ title: `${title} | Admin | ${BRAND}`, side: sidebar(db, here, token), body: `<section class="panel on ds adm${cls ? ' ' + cls : ''}">${body}</section>` });
}

// ---------- shared counts ----------
// Paying accounts now (Solo given free by hand is not paying): plan and whether their latest payment was real (Stripe live) or a test.
function payers(db) {
  return db.prepare(`SELECT u.id, u.email, u.plan, u.founding, u.stripe_customer,
      (SELECT livemode FROM payment p WHERE p.user_id=u.id ORDER BY id DESC LIMIT 1) AS live FROM user u WHERE u.plan != 'free' AND u.solo_until IS NULL ORDER BY u.id`).all();
}
const mrr = list => list.reduce((a, r) => a + (PRICE[r.plan] || 0), 0);
const dollars = x => '$' + Math.round(x).toLocaleString('en-US');
// Computers (signed out) stopped by the page limit in the last `days`.
const stoppedComputers = (db, days) => db.prepare(`SELECT ip, count(*) AS days, sum(pages) AS pages, sum(stopped) AS stopped, max(day) AS last,
    (SELECT agent FROM visitor_day v2 WHERE v2.ip=v.ip AND agent IS NOT NULL ORDER BY day DESC LIMIT 1) AS agent
  FROM visitor_day v WHERE day >= date('now', ?) GROUP BY ip HAVING sum(stopped) > 0 ORDER BY stopped DESC LIMIT 50`).all(`-${days} days`);
// The last run of each hourly step.
const lastRuns = db => db.prepare('SELECT j.* FROM job_run j JOIN (SELECT name, max(id) AS id FROM job_run GROUP BY name) m ON m.id=j.id ORDER BY j.name').all();
const userIdOf = (db, email) => db.prepare('SELECT id FROM user WHERE lower(email)=lower(?)').pluck().get(String(email || ''));
const who = (db, token, email) => { const id = userIdOf(db, email); return id ? `<a href="${link(token, '/people/' + id)}">${esc(email)}</a>` : esc(email || 'someone'); };

// One line about a person, for Today and Growth: "Joined today through Google. Used Obesity, 3 searches."
function personLine(db, u) {
  const lands = db.prepare("SELECT detail FROM usage WHERE user_id=? AND kind='landscape' GROUP BY lower(detail) ORDER BY max(at) DESC LIMIT 3").pluck().all(u.id);
  const searches = db.prepare("SELECT count(*) FROM usage WHERE user_id=? AND kind='search'").pluck().get(u.id);
  const ai = db.prepare("SELECT count(*) FROM usage WHERE user_id=? AND kind='mcp'").pluck().get(u.id);
  const seen = db.prepare('SELECT count(*) FROM drug_seen WHERE user_id=?').pluck().get(u.id);
  const used = [lands.length ? `Used ${lands.map(l => l.replace(/^./, c => c.toUpperCase())).join(', ')}` : '', searches ? plural(searches, 'search', 'searches') : '', ai ? plural(ai, 'AI question') : '',
    readWords(db, u.id), seen ? `saw ${plural(seen, 'drug')} in lists and pages` : ''].filter(Boolean);
  const how = /^ai:/.test(u.came_from || '') ? ` inside ${u.came_from.slice(3)}` : refOf(u) && refOf(u) !== 'direct' ? ` through ${sourceName(refOf(u))}` : refOf(u) === 'direct' ? ' directly' : '';
  return `Joined ${dayWords(u.created_at)}${how}. ${used.length ? used.join(', ').replace(/^./, c => c.toUpperCase()) : 'Nothing used yet'}.`;
}
// The pages an account opened signed in (usage 'page', kept since 23 Nov 2026), newest first, in words: "read Disease: Obesity, Company: Amgen and 4 more pages".
function readWords(db, id, verb = 'read') {
  const pages = db.prepare("SELECT detail FROM usage WHERE user_id=? AND kind='page' GROUP BY detail ORDER BY max(at) DESC").pluck().all(id);
  return pages.length ? `${verb} ${pages.slice(0, 2).map(p => pageLabel(db, p)).join(', ')}${pages.length > 2 ? ` and ${plural(pages.length - 2, 'more page')}` : ''}` : '';
}
// A site's host in words: google.com → Google.
const SOURCE_NAMES = { 'google.com': 'Google', 'bing.com': 'Bing', 'duckduckgo.com': 'DuckDuckGo', 'linkedin.com': 'LinkedIn', 'lnkd.in': 'LinkedIn', 'news.ycombinator.com': 'Hacker News',
  'x.com': 'X', 't.co': 'X', 'twitter.com': 'X', 'reddit.com': 'Reddit', 'chatgpt.com': 'ChatGPT', 'claude.ai': 'Claude', 'perplexity.ai': 'Perplexity', 'facebook.com': 'Facebook' };
// A link tag we handed out ("via:li-dm") reads "Link tagged li-dm".
const sourceName = h => /^via:/.test(h || '') ? `Link tagged ${h.slice(4)}` : SOURCE_NAMES[String(h || '').replace(/^(www|m|l)\./, '').replace(/^google\.[a-z.]+$/, 'google.com')] || h;
// Everything waiting on the admin, oldest-late first: custom orders, Talk to us, payment trouble, landscape requests, Team waitlist, review.
// Each with the button that finishes it.
function needs(db, token) {
  const out = [];
  const lateBy = s => hoursSince(s) > DUE_HOURS;
  const age = s => { const h = hoursSince(s); return h < 48 ? `${Math.max(0, Math.floor(h))} h` : `${Math.floor(h / 24)} days`; };
  // Each row: one button (Done, or what finishes it), and a "⋯" menu with Write or Reply, Add a note, Ignore (every row) and,
  // for a row about someone with an account, Test account (src/admin.js ACTIONS). `also`: requests handled with this row.
  const done = (kind, id, label = 'Done', { mail = '', email = '', also = [] } = {}) => {
    const uid = email ? userIdOf(db, email) : null;
    return `<form class="ra nact" method="post" action="${link(token, `/done/${kind}/${id}`)}">${also.length ? `<input type="hidden" name="also" value="${also.join(',')}">` : ''}<input class="input nnote" name="note" placeholder="Note, kept with ${label}" aria-label="Note" maxlength="300" hidden><button class="btn sm" type="submit">${icon('check', 16)}${label}</button>${menu(`${mail}<button type="button" data-note>Add a note<small>Kept with ${label}</small></button><button type="submit" name="how" value="ignore">Ignore<small>Hide it without doing anything</small></button>${uid ? `<button type="submit" formaction="${link(token, `/people/${uid}/test`)}" name="test" value="1">Test account<small>Hide them here and from every number</small></button>` : ''}`)}</form>`;
  };
  const mailto = (email, subject, label = 'Write') => `<a href="mailto:${esc(email)}?subject=${encodeURIComponent(subject)}">${label}<small>Opens your email</small></a>`;
  const tests = testEmails(db), real = e => !tests.has(String(e || '').toLowerCase());
  for (const o of db.prepare("SELECT * FROM payment WHERE plan LIKE 'custom%' AND delivered_at IS NULL ORDER BY id").all().filter(o => real(o.email))) {
    const left = DUE_HOURS - hoursSince(o.created_at);
    out.push({ late: left < 0, dt: left < 0 ? `Order, ${Math.floor(-left)} h late` : `Order, ${Math.floor(left)} h left`,
      dd: `${who(db, token, o.email)}, ${esc(money(o.amount, o.currency))}${o.livemode ? '' : ' (test)'}`, d: `${esc(o.plan.replace(/_/g, ' '))}. Paid ${esc(dDay(o.created_at))} ${esc(String(o.created_at).slice(11, 16))}.`,
      acts: done('order', o.id, 'Delivered', { email: o.email }) });
  }
  // People likely to pay: pressed Choose Solo in the last 14 days and did not pay; or a Free account near or at the drug allowance.
  // Each with Done (and Write in the menu); Done hides them until it happens again. A Team waitlist request from the same
  // person is said in their row and handled with it (one row per person).
  const reqs = db.prepare('SELECT * FROM area_request WHERE done_at IS NULL ORDER BY id').all().filter(r => real(r.email));
  const merged = new Set();
  const waitlist = email => reqs.filter(r => r.page === 'team-waitlist' && String(r.email).toLowerCase() === String(email).toLowerCase());
  const withWait = (u, d) => { const w = waitlist(u.email); w.forEach(r => merged.add(r.id)); return [w.length ? `${d} Also on the Team waitlist (${ago(w[0].created_at).replace(' ago', '')} ago).` : d, w.map(r => r.id)]; };
  const nearRows = [];   // someone near the allowance who also left checkout gets one row, the allowance one (it says both)
  const near = Math.round(0.8 * DRUGS.free.month);
  for (const u of db.prepare(`SELECT u.*, (SELECT count(*) FROM drug_seen s WHERE s.user_id=u.id AND s.first_day >= date('now','-29 days')) AS seen,
        (SELECT max(at) FROM usage x WHERE x.user_id=u.id AND x.kind='drugs_stopped' AND x.at >= datetime('now','-29 days')) AS stopped
      FROM user u WHERE u.plan='free' AND u.solo_until IS NULL AND coalesce(u.test,0)=0`).all().filter(u => u.seen >= near || u.stopped)) {
    const since = db.prepare('SELECT max(done_at) FROM follow_up WHERE user_id=? AND kind=?').pluck().get(u.id, 'allowance');
    if (since && hoursSince(since) < 30 * 24 && !(u.stopped && u.stopped > since)) continue;   // done: back only when stopped again, or after 30 days
    const checkout = db.prepare("SELECT max(at) FROM usage WHERE user_id=? AND kind='checkout'").pluck().get(u.id);
    const [d, also] = withWait(u, `${personLine(db, u)}${checkout ? ` Also opened checkout ${dayWords(checkout)}.` : ''}`);
    nearRows.push({ id: u.id, dt: 'Near the allowance', dd: `${who(db, token, u.email)} ${u.stopped ? `reached the ${n(DRUGS.free.month)} free drugs this month and was stopped ${esc(dayWords(u.stopped))}` : `has seen ${n(u.seen)} of ${n(DRUGS.free.month)} free drugs this month`}.`,
      d: esc(d), acts: done('allowance', u.id, 'Done', { mail: mailto(u.email, `Solo on ${BRAND}`), email: u.email, also }) });
  }
  for (const u of db.prepare(`SELECT * FROM (SELECT u.*, count(*) AS presses, max(x.at) AS last FROM usage x JOIN user u ON u.id=x.user_id
      WHERE x.kind='checkout' AND x.at >= datetime('now','-14 days') AND (u.plan='free' OR u.solo_until IS NOT NULL) AND coalesce(u.test,0)=0 GROUP BY u.id) c
      WHERE NOT EXISTS (SELECT 1 FROM payment p WHERE (p.user_id=c.id OR lower(p.email)=lower(c.email)) AND p.created_at >= c.last)
        AND NOT EXISTS (SELECT 1 FROM follow_up f WHERE f.user_id=c.id AND f.kind='checkout' AND f.done_at >= c.last) ORDER BY last DESC`).all().filter(u => !nearRows.some(r => r.id === u.id))) {
    const [d, also] = withWait(u, personLine(db, u));
    out.push({ dt: 'Left at checkout', dd: `${who(db, token, u.email)} pressed Choose Solo ${u.presses > 1 ? `${n(u.presses)} times, last ` : ''}${esc(dayWords(u.last))} and did not pay.`,
      d: esc(d), acts: done('checkout', u.id, 'Done', { mail: mailto(u.email, `Solo on ${BRAND}`), email: u.email, also }) });
  }
  out.push(...nearRows);
  for (const r of reqs.filter(r => r.page === 'talk'))
    out.push({ late: lateBy(r.created_at), dt: `Talk to us${lateBy(r.created_at) ? ', ' + age(r.created_at) : ''}`, dd: `${who(db, token, r.email)}${r.company ? ', ' + esc(r.company) : ''}`,
      d: `"${esc(String(r.message || r.area || '').slice(0, 300))}" ${esc(ago(r.created_at))}.`,
      acts: done('request', r.id, 'Done', { mail: mailto(r.email, `Re: your message to ${BRAND}`, 'Reply'), email: r.email }) });
  for (const b of db.prepare('SELECT * FROM billing_event WHERE done_at IS NULL ORDER BY id').all().filter(b => real(b.email)))
    out.push({ late: lateBy(b.at), dt: TROUBLE[b.kind] || esc(b.kind), dd: `${who(db, token, b.email)}${b.amount ? ', ' + esc(money(b.amount, b.currency)) : ''}`, d: `${esc(b.detail || '')} ${esc(ago(b.at))}.`,
      acts: done('billing', b.id, 'Done', { mail: b.customer ? `<a href="${stripeUrl('customers/' + encodeURIComponent(b.customer), true)}" target="_blank" rel="noopener">Open in Stripe<small>Their payments and card</small></a>` : '', email: b.email }) });
  for (const r of reqs.filter(r => r.page !== 'talk' && r.page !== 'team-waitlist'))
    out.push({ late: lateBy(r.created_at), dt: `Landscape request${lateBy(r.created_at) ? ', ' + age(r.created_at) : ''}`, dd: `${who(db, token, r.email)}${r.role ? ', ' + esc(r.role) : ''}`,
      d: `"${esc(r.area || '')}" ${esc(ago(r.created_at))}.`, acts: done('request', r.id, 'Done', { mail: mailto(r.email, `Your ${r.area || 'landscape'} landscape`, 'Reply'), email: r.email }) });
  for (const r of reqs.filter(r => r.page === 'team-waitlist' && !merged.has(r.id)))
    out.push({ dt: 'Team waitlist', dd: `${who(db, token, r.email)}${r.role ? ', ' + esc(r.role) : ''}`, d: `Asked for ${esc(r.area || 'Team')} ${esc(ago(r.created_at))}.`,
      acts: done('request', r.id, 'Done', { mail: mailto(r.email, `${BRAND} for teams`), email: r.email }) });
  // Review: only what can be acted on (news that can be published, drug rows a reader doubted); Ignore hides it until something new arrives.
  const rv = reviewSummary(db), seenUpTo = +(db.prepare("SELECT v FROM meta WHERE k='review_ignored_id'").pluck().get() || 0);
  if (rv.total && rv.newest > seenUpTo) out.push({ dt: 'Review', dd: reviewLine(rv), d: 'About 10 minutes. Best on Monday morning, before the weekly email goes out.',
    acts: `<form class="ra nact" method="post" action="${link(token, '/done/review/0')}"><a class="btn sm primary" href="${link(token, '/review')}">Review</a>${menu('<button type="submit" name="how" value="ignore">Ignore<small>Until something new arrives</small></button>')}</form>` });
  return out;
}

// ---------- Today ----------
const SOURCES = [['trials_loaded_at', 'ClinicalTrials.gov loaded'], ['ctgov_release', 'ClinicalTrials.gov release'], ['ctgov_checked_at', 'ClinicalTrials.gov checked'],
  ['fda_last_updated', 'FDA approvals'], ['ctis_checked', 'EU trials (CTIS) checked'], ['decisions_checked_ema', 'EMA decisions checked'], ['decisions_checked_fda', 'FDA decisions checked'],
  ['decisions_checked_fda_crl', 'FDA rejection letters checked'], ['decisions_checked_sec', 'SEC decisions checked'], ['drug_lists_fetched_at', 'Drug lists fetched'],
  ['drug_lists_grouped_at', 'Drugs grouped by lists'], ['verdicts_applied_at', 'Read verdicts applied'], ['studies_built_at', 'Studies built'], ['linked_at', 'Drugs linked']];
// The "Updated" pill, like Home's: when the newest check of a source ran; pointing at it lists each source. Red when a step is failing.
function updatedPill(db, failing) {
  const meta = Object.fromEntries(db.prepare('SELECT k, v FROM meta').all().map(r => [r.k, r.v]));
  const known = SOURCES.filter(([k]) => meta[k]);
  const checks = known.filter(([k]) => /checked|_at$/.test(k)).map(([k]) => meta[k]).filter(v => !isNaN(toDate(v)));
  const newest = checks.sort((a, b) => toDate(b) - toDate(a))[0];
  const tip = known.map(([k, l]) => `${l}: ${when(meta[k])}`).join('\n') || 'No source checks recorded yet.';
  const words = failing.length ? 'Data update failing' : newest ? `Data updated ${ago(newest)}` : 'No data update recorded';
  return `<p class="upd tip${failing.length ? ' bad' : ''}" tabindex="0" data-tip="${esc(tip)}">${esc(words)}</p>`;
}
function today(db, { token, query }) {
  const one = (sql, ...a) => db.prepare(sql).pluck().get(...a) || 0;
  const pay = payers(db), real = pay.filter(p => p.live === 1), test = pay.filter(p => p.live !== 1);
  const failing = lastRuns(db).filter(r => !r.ok);
  const fails = db.prepare("SELECT * FROM mail_fail WHERE at >= datetime('now','-2 days') ORDER BY id DESC").all();
  const items = needs(db, token);
  const notices = [
    ...failing.map(r => `<div class="flash error"><b>Data update failing: ${esc(JOB_LABEL[r.name] || r.name)}.</b> Since ${esc(dTime(r.finished_at))} UTC (exit code ${r.code}). It tries again every hour. <a href="${link(token, '/health')}#steps">See Health</a></div>`),
    fails.length ? `<div class="flash error"><b>${plural(fails.length, 'email')} did not send since yesterday.</b> ${fails.slice(0, 3).map(f => `${esc(MAIL[f.kind] || f.kind)} to ${esc(f.email || '?')}`).join(', ')}${fails.length > 3 ? ', and more' : ''}. <a href="${link(token, '/health')}#mail">See them</a></div>` : '',
  ].join('');
  // Test accounts are left out of everything here; one grey line says whose, each linking to the page where it is undone.
  const testers = db.prepare('SELECT id, email FROM user WHERE test=1 ORDER BY email').all();
  const testLine = testers.length ? `<p class="nfoot">${testers.length === 1 ? '1 test account left out' : `${testers.length} test accounts left out`}: ${testers.map(t => `<a href="${link(token, '/people/' + t.id)}">${esc(t.email)}</a>`).join(', ')}.</p>` : '';
  // Done lately: the last 30 days of items marked done, with their notes.
  const doneList = query.done ? db.prepare(`SELECT done_at AS at, CASE page WHEN 'talk' THEN 'Talk to us' WHEN 'team-waitlist' THEN 'Team waitlist' ELSE 'Landscape request' END AS what, email, done_note AS note FROM area_request WHERE done_at >= datetime('now','-30 days')
      UNION ALL SELECT done_at, kind, email, done_note FROM billing_event WHERE done_at >= datetime('now','-30 days')
      UNION ALL SELECT delivered_at, 'Order delivered', email, done_note FROM payment WHERE delivered_at >= datetime('now','-30 days')
      UNION ALL SELECT f.done_at, CASE f.kind WHEN 'checkout' THEN 'Left at checkout' ELSE 'Near the allowance' END, u.email, f.note FROM follow_up f JOIN user u ON u.id=f.user_id WHERE f.done_at >= datetime('now','-30 days') ORDER BY 1 DESC`).all() : [];
  const doneBox = query.done ? box('Done lately', 'check', feed(doneList.map(d => [esc(dShort(d.at)), `${esc(TROUBLE[d.what] || d.what)}: ${who(db, token, d.email)}`, esc(d.note || '')]), 'Nothing marked done in the last 30 days.'), { id: 'done', more: `<a class="more" href="${link(token, '')}">Hide</a>` }) : '';

  // One line per day, the last 14 days.
  const since = "date('now','-13 days')";
  const group = (sql) => db.prepare(sql).all().reduce((a, r) => ((a[r.d] ||= []).push(r), a), {});
  // People: without test accounts and the admins' own, as on Growth. Visitors: people not signed in, as Growth's visits.
  const accounts = db.prepare('SELECT id, email, test, came_from, created_at, last_seen FROM user').all().filter(notAdmin), week = addDays(isoDay(), -6);
  const users = accounts.filter(u => day(u.created_at) >= addDays(isoDay(), -13)).reduce((a, u) => ((a[day(u.created_at)] ||= []).push(u), a), {});
  const visits = Object.fromEntries(db.prepare(`SELECT day AS d, count(DISTINCT visitor) AS c FROM page_view WHERE day >= ${since} AND signed_in=0 GROUP BY day`).all().map(r => [r.d, r.c]));
  const pays = group(`SELECT date(created_at) AS d, plan, amount, currency, livemode FROM payment WHERE created_at >= ${since}`);
  const trouble = group(`SELECT date(at) AS d, kind FROM billing_event WHERE at >= ${since}`);
  const stopped = Object.fromEntries(db.prepare(`SELECT day AS d, count(*) AS c FROM visitor_day WHERE day >= ${since} AND stopped > 0 GROUP BY day`).all().map(r => [r.d, r.c]));
  const jobs = group(`SELECT DISTINCT date(finished_at) AS d, name FROM job_run WHERE ok=0 AND finished_at >= ${since}`);
  const mailF = Object.fromEntries(db.prepare(`SELECT date(at) AS d, count(*) AS c FROM mail_fail WHERE at >= ${since} GROUP BY 1`).all().map(r => [r.d, r.c]));
  const t = db.prepare("SELECT date('now')").pluck().get();
  const lines = Array.from({ length: 14 }, (_, i) => addDays(t, -i)).map(d => {
    const u = users[d] || [], ai = Object.entries(u.filter(x => /^ai:/.test(x.came_from || '')).reduce((a, x) => ({ ...a, [x.came_from.slice(3)]: (a[x.came_from.slice(3)] || 0) + 1 }), {}));
    const p = pays[d] || [], realP = p.filter(x => x.livemode), testP = p.filter(x => !x.livemode), custom = realP.filter(x => /^custom/.test(x.plan));
    const tr = trouble[d] || [];
    const ev = [...ai.map(([app, c]) => `${n(c)} through ${esc(app)}`), plural(visits[d] || 0, 'visitor'),
      realP.length ? `${plural(realP.length - custom.length, 'payment')}${realP.length - custom.length ? ', ' + esc(money(realP.filter(x => !/^custom/.test(x.plan)).reduce((a, x) => a + x.amount, 0))) : ''}` : 'no payments',
      ...(custom.length ? [`${plural(custom.length, 'custom order')}, ${esc(money(custom.reduce((a, x) => a + x.amount, 0)))}`] : []),
      ...(testP.length ? [`${plural(testP.length, 'test payment')}`] : []),
      ...Object.entries(tr.reduce((a, x) => ({ ...a, [x.kind]: (a[x.kind] || 0) + 1 }), {})).map(([k, c]) => `${n(c)} ${(TROUBLE[k] || k).toLowerCase()}`),
      ...(stopped[d] ? [`${plural(stopped[d], 'computer')} stopped by the page limit`] : []),
      ...(jobs[d] ? [red(`data update failed (${esc(jobs[d].map(j => JOB_LABEL[j.name] || j.name).join(', '))})`)] : []),
      ...(mailF[d] ? [red(`${plural(mailF[d], 'email')} did not send`)] : [])].filter(s => s !== '0 payments');
    return [d === t ? 'Today' : esc(dDay(d)), u.length ? plural(u.length, 'new person', 'new people') : 'No new people', ev.join(' · ')];
  });

  const body = `<div class="homehead"><div><h1>Today</h1><p class="desc">What needs you, what broke, and how it is going. ${esc(dDay(t))}.</p></div>${updatedPill(db, failing)}</div>
${flash(query)}${notices}
${box('Needs you', 'check', rows(items, 'Nothing needs you. All done.') + testLine, { count: items.length, more: `<a class="more" href="${link(token, '', { done: 1 })}#done">Done lately</a>` })}
${doneBox}
<div class="stats">
${stat('New people, 7 days', `<a href="${link(token, '/growth')}">${n(accounts.filter(u => day(u.created_at) >= week).length)}</a>`, `${n(accounts.filter(u => day(u.created_at) === isoDay()).length)} today, ${n(accounts.length)} in all`)}
${stat('Seen, 7 days', `<a href="${link(token, '/growth')}">${n(accounts.filter(u => day(u.last_seen) >= week).length)}</a>`, `of ${plural(accounts.length, 'account')}, on the website or through an AI app`)}
${stat('Paying', `<a href="${link(token, '/money')}">${n(real.length)}</a>`, `${dollars(mrr(real))} a month${test.length ? `, ${n(test.length)} more on test` : ''}`)}
${stat('Founding places', `<a href="${link(token, '/money')}">${n(one('SELECT count(*) FROM user WHERE founding=1'))}</a>`, `of ${FOUNDING_PLACES} used`)}
</div>
${box('Last 14 days', 'calendar', feed(lines))}`;
  return shell(db, 'Today', '', body, token);
}

// ---------- People ----------
const planWords = u => (u.solo_until ? `Solo free until ${dShort(u.solo_until)}` : u.plan === 'free' ? 'Free' : u.plan === 'solo_year' ? 'Solo yearly' : u.plan[0].toUpperCase() + u.plan.slice(1)) + (u.founding && u.plan !== 'free' ? ', early customer' : '');
const howFound = u => (/^ai:/.test(u.came_from || '') ? `through ${u.came_from.slice(3)}` : u.first_ref && u.first_ref !== 'direct' ? `from ${/^via:/.test(u.first_ref) ? sourceName(u.first_ref).toLowerCase() : u.first_ref}` : u.came_from ? cameLabel(u.came_from).replace(/^./, c => c.toLowerCase()) : '');
const PEOPLE_SQL = `SELECT u.*, (SELECT count(*) FROM usage x WHERE x.user_id=u.id AND x.kind='search') AS searches,
    (SELECT count(*) FROM saved_landscape s WHERE s.user_id=u.id) AS follows,
    (SELECT kind FROM billing_event b WHERE lower(b.email)=lower(u.email) AND b.done_at IS NULL ORDER BY id DESC LIMIT 1) AS trouble,
    (SELECT count(*) FROM mail_fail f WHERE f.user_id=u.id) AS mailfails FROM user u`;
function people(db, { token, query }) {
  const q = String(query.q || '').trim().slice(0, 100);
  const list = db.prepare(`${PEOPLE_SQL} WHERE u.email LIKE ? ORDER BY u.created_at DESC, u.id DESC LIMIT 500`).all(`%${q.replace(/[%_]/g, '')}%`);
  const all = db.prepare('SELECT count(*) FROM user').pluck().get(), t = isoDay();
  const seen = u => (day(u.last_seen) === t ? 'seen today' : u.last_seen && hoursSince(u.created_at) - hoursSince(u.last_seen) >= BACK_HOURS ? `seen ${ago(u.last_seen)}` : hoursSince(u.created_at) > 24 ? 'never came back' : '');
  const line = u => [esc(dShort(u.created_at)), `<a href="${link(token, '/people/' + u.id)}">${esc(u.email)}</a>`, [esc(planWords(u)), esc(howFound(u)), esc(seen(u)),
    u.searches ? plural(u.searches, 'different search', 'different searches') : '', u.follows ? `follows ${n(u.follows)}` : '',
    u.trouble ? red(esc((TROUBLE[u.trouble] || u.trouble).toLowerCase())) : '', u.mailfails ? red(`${plural(u.mailfails, 'email')} did not send`) : ''].filter(Boolean).join(' · ')];
  const body = `${head('People', `${plural(all, 'account')}, newest first. Open one to see what they did or to change their account.`)}
${flash(query)}
<form class="search" method="get" action="/admin/people">${token ? `<input type="hidden" name="token" value="${esc(token)}">` : ''}<input class="input" name="q" value="${esc(q)}" placeholder="Find by email" aria-label="Find by email"><button class="btn" type="submit">Find</button></form>
${box(q ? `Matching "${esc(q)}"` : 'Everyone', 'user', feed(list.map(line), q ? 'No account matches.' : 'No accounts yet.'), { count: list.length })}`;
  return shell(db, 'People', '/people', body, token);
}

function person(db, { token, params, query }) {
  const u = db.prepare(`${PEOPLE_SQL} WHERE u.id=?`).get(+params.id);
  if (!u) return null;
  const cap = u.plan && u.plan !== 'free' ? DRUGS.paid : DRUGS.free;
  const seen30 = db.prepare("SELECT count(*) FROM drug_seen WHERE user_id=? AND first_day >= date('now','-29 days')").pluck().get(u.id);
  const apps = db.prepare("SELECT c.info, min(coalesce(t.connected_at, t.created_at)) AS since FROM oauth_token t LEFT JOIN oauth_client c ON c.client_id=t.client_id WHERE t.user_id=? GROUP BY t.client_id").all(u.id);
  const follows = db.prepare('SELECT query FROM saved_landscape WHERE user_id=? ORDER BY id').pluck().all(u.id);
  const pays = db.prepare('SELECT * FROM payment WHERE user_id=? OR lower(email)=lower(?) ORDER BY id DESC').all(u.id, u.email);
  const sessions = db.prepare("SELECT count(*) FROM session WHERE user_id=? AND (expires_at IS NULL OR expires_at > datetime('now'))").pluck().get(u.id);
  const live = pays.some(p => p.livemode), paid = pays.filter(p => p.livemode).reduce((a, p) => a + p.amount, 0);
  const paysStripe = u.plan !== 'free' && !u.solo_until;

  // One sentence: when and how they came, what they did, whether they paid, the allowance.
  const did = [u.searches ? `made ${plural(u.searches, 'different search', 'different searches')}` : 'has not searched', follows.length ? `follows ${esc(follows.slice(0, 3).join(', '))}${follows.length > 3 ? ` and ${n(follows.length - 3)} more` : ''}` : '',
    paid ? `paid ${esc(money(paid))} in all` : pays.length ? 'paid only in test' : 'has not paid'].filter(Boolean);
  const intro = `Joined ${esc(dDay(u.created_at))}. ${did.join(', ').replace(/^./, c => c.toUpperCase())}. ${n(seen30)} of ${n(cap.month)} drugs this month.${u.last_seen ? ` Last seen ${esc(ago(u.last_seen))}.` : ''}`;

  const until = addDays(isoDay(), 30);
  const dateField = v => `<input class="input" type="date" name="until" value="${esc(v)}" min="${addDays(isoDay(), 1)}" aria-label="Solo free until" style="width:150px">`;
  const planRow = paysStripe
    ? { dt: 'Plan', dd: `<b>${esc(planWords(u))}</b>, paid in Stripe`, d: 'Plan changes, refunds and cancelling are done in Stripe.',
      acts: u.stripe_customer ? `<span class="ra"><a class="btn sm" href="${stripeUrl('customers/' + encodeURIComponent(u.stripe_customer), live)}">Stripe</a></span>` : '' }
    : u.solo_until
      ? { dt: 'Plan', dd: `<b>Solo, free</b> until ${esc(dDay(u.solo_until))}`, d: 'Given by hand. It goes back to Free by itself the day after.',
        acts: `<span class="ra">${act(token, `/people/${u.id}/solo`, 'Change date', { fields: dateField(u.solo_until) })}${act(token, `/people/${u.id}/solo`, 'Back to Free now', { fields: '<input type="hidden" name="end" value="1">' })}</span>` }
      : { dt: 'Plan', dd: '<b>Free</b>', d: 'Give Solo for free until a date; it goes back to Free by itself. Paid plans change in Stripe.',
        acts: act(token, `/people/${u.id}/solo`, 'Give Solo free', { fields: dateField(until) }) };
  const mails = `Monday email ${u.digest_off ? 'off' : 'on'}, big news ${u.news_off ? 'off' : 'on'}`;
  // How they joined, on its own row: why the account was made (cameLabel), then the site that sent them and their first page.
  const joinRow = { dt: 'How they joined', dd: `<b>${esc(cameLabel(u.came_from))}</b>`,
    d: `Came from: ${esc(sourceOf(u))}.${aiApp(u) ? '' : ` First page: ${esc(firstPage(db, u) || 'not recorded')}.`}` };
  const account = [joinRow, planRow,
    { dt: 'Emails', dd: esc(mails), d: u.mailfails ? red(`${plural(u.mailfails, 'email')} to them did not send`) : '', acts: u.digest_off && u.news_off ? '' : act(token, `/people/${u.id}/emails-off`, 'Turn all off') },
    { dt: 'Signed in', dd: `${sessions ? `${plural(sessions, 'browser')}` : 'Not signed in anywhere'}${apps.length ? `, ${esc(apps.map(a => clientName(a.info)).join(', '))} connected since ${esc(dShort(apps[0].since))}` : ''}`,
      d: apps.length ? 'Signing out does not cut off a connected AI app.' : '', acts: sessions ? act(token, `/people/${u.id}/signout`, 'Sign out everywhere') : '' },
    // PostHog knows them only by this number (src/analytics.js); /person/<id> opens in the signed-in PostHog project.
    { dt: 'PostHog', dd: `u${u.id}`, d: 'Their visits, clicks and events. Someone in Europe who never pressed Accept shows only the events our server sends.',
      acts: process.env.POSTHOG_KEY ? `<span class="ra"><a class="btn sm" href="https://eu.posthog.com/person/u${u.id}">PostHog</a></span>` : '' },
    { dt: 'Test account', dd: u.test ? 'Yes: left out of Today and every number' : 'No', acts: act(token, `/people/${u.id}/test`, u.test ? 'Not a test account' : 'Mark as test account', { fields: `<input type="hidden" name="back" value="person"><input type="hidden" name="test" value="${u.test ? 0 : 1}">` }) }];
  const timeline = db.prepare(`SELECT at, kind, detail FROM usage WHERE user_id=?
    UNION ALL SELECT created_at, 'follow', CASE WHEN kind IS NULL THEN query ELSE kind || ': ' || query END FROM saved_landscape WHERE user_id=?
    UNION ALL SELECT created_at, 'paid', plan || ' ' || amount || ' ' || coalesce(currency,'') || CASE WHEN livemode THEN '' ELSE ' (test)' END FROM payment WHERE user_id=? OR lower(email)=lower(?)
    UNION ALL SELECT at, 'billing:' || kind, detail FROM billing_event WHERE lower(email)=lower(?)
    UNION ALL SELECT created_at, 'ai', client_id FROM oauth_token WHERE user_id=? AND kind='access'
    UNION ALL SELECT sent_at, 'mail', kind FROM mail_log WHERE user_id=?
    UNION ALL SELECT sent_at, 'mail', 'monday' FROM digest_log WHERE user_id=?
    UNION ALL SELECT at, 'mailfail', kind || ': ' || coalesce(error,'') FROM mail_fail WHERE user_id=?
    UNION ALL SELECT first_day, 'drugs_seen', count(*) FROM drug_seen WHERE user_id=? GROUP BY first_day
    ORDER BY 1 DESC LIMIT 300`).all(u.id, u.id, u.id, u.email, u.email, u.id, u.id, u.id, u.id, u.id);
  const label = k => KIND[k] || { paid: 'Paid', drugs_seen: 'Saw new drugs', ai: 'Connected an AI app', follow: 'Followed', mail: 'Got an email', mailfail: red('Email did not send') }[k] || (/^billing:/.test(k) ? TROUBLE[k.slice(8)] || k : k);
  const detail = r => (r.kind === 'paid' ? (() => { const [p, a, c, ...t] = String(r.detail).split(' '); return `${p} ${money(a, c)} ${t.join(' ')}`; })() : r.kind === 'mail' ? MAIL[r.detail] || r.detail : r.kind === 'page' ? pageLabel(db, r.detail) : r.kind === 'drugs_seen' ? `${plural(+r.detail, 'drug')} in lists, pages and answers that day` : r.detail || '');
  const body = `<p class="crumbs"><a href="${link(token, '/people')}">People</a></p>
${head(esc(u.email), '', intro)}
${flash(query)}
${box('Account', '', rows(account))}
${box('Delete', '', rows([{ dt: 'Delete', dd: 'Everything about them is removed; only a line that an account was deleted stays. Asks twice. Cannot be undone.',
    acts: `<span class="ra"><a class="btn sm danger" href="${link(token, `/people/${u.id}/delete`)}">Delete</a></span>` }]))}
${box('What they did', 'pulse', feed(timeline.map(r => [esc(dTime(r.at)), label(r.kind), esc(String(detail(r)).slice(0, 200))]), 'Nothing recorded.'), { count: timeline.length })}`;
  return shell(db, u.email, '/people', body, token);
}

// ---------- Delete an account and its data ----------
// Every table that holds a person's account number or email. A test (test/admin-pages.js) checks that every table with a
// user_id or email column is listed here or in KEPT, so a new table cannot be missed.
export const USER_TABLES = ['session', 'api_key', 'oauth_code', 'oauth_token', 'usage', 'drug_seen', 'seen_day', 'saved_landscape', 'payment', 'digest_log', 'digest_item', 'mail_log', 'mail_fail', 'follow_up'];
export const EMAIL_TABLES = ['login_token', 'area_request', 'payment', 'billing_event', 'mail_fail'];
export const KEPT = ['deleted_account'];   // the one line that says an account was deleted (no email)
export function deleteAccount(db, id, by = '') {
  const u = db.prepare('SELECT * FROM user WHERE id=?').get(id);
  if (!u) return false;
  db.transaction(() => {
    for (const t of USER_TABLES) db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(id);
    for (const t of EMAIL_TABLES) db.prepare(`DELETE FROM ${t} WHERE lower(email)=lower(?)`).run(u.email);
    db.prepare('DELETE FROM user WHERE id=?').run(id);
    db.prepare('INSERT INTO deleted_account (user_id, by) VALUES (?, ?)').run(id, by);
  })();
  return true;
}
function deletePage(db, { token, params, query }) {
  const u = db.prepare('SELECT * FROM user WHERE id=?').get(+params.id);
  if (!u) return null;
  const count = (t, col, v) => db.prepare(`SELECT count(*) FROM ${t} WHERE ${col === 'email' ? 'lower(email)=lower(?)' : 'user_id=?'}`).pluck().get(v);
  const what = [['usage', 'thing they did', 'things they did'], ['saved_landscape', 'follow'], ['mail_log', 'email sent', 'emails sent'], ['payment', 'payment (our copy; Stripe keeps its own)', 'payments (our copy; Stripe keeps its own)'], ['session', 'signed-in browser']]
    .map(([t, one, many]) => [count(t, 'user_id', u.id) + (t === 'payment' ? db.prepare('SELECT count(*) FROM payment WHERE user_id IS NOT ? AND lower(email)=lower(?)').pluck().get(u.id, u.email) : 0), one, many])
    .concat([[count('area_request', 'email', u.email), 'message or request they sent us', 'messages and requests they sent us']]).filter(([c]) => c).map(([c, one, many]) => plural(c, one, many));
  const paying = u.plan !== 'free' && !u.solo_until;
  const body = `<p class="crumbs"><a href="${link(token, '/people')}">People</a> / <a href="${link(token, '/people/' + u.id)}">${esc(u.email)}</a></p>
${head(`Delete ${esc(u.email)}?`, '', `The account and everything about them goes: ${what.length ? what.join(', ') : 'the account itself'}, and the rest that has their email. Only a line saying an account was deleted stays. This cannot be undone.`)}
${flash(query)}
${paying ? `<div class="flash error"><b>They pay for Solo.</b> Cancel the subscription in Stripe first, so they are not charged again; then delete here.</div>`
    : box('Asks twice', '', `<form class="boxbody delform" method="post" action="${link(token, `/people/${u.id}/delete`)}"><p>Type their email to delete the account.</p>
<div class="delrow"><input class="input" name="email" autocomplete="off" placeholder="Their email" aria-label="Their email" required><button class="btn danger" type="submit">Delete for good</button><a class="btn" href="${link(token, '/people/' + u.id)}">Cancel</a></div></form>`)}`;
  return shell(db, `Delete ${u.email}`, '/people', body, token);
}

// ---------- the actions (POST; src/server.js checks isAdmin) ----------
// Each returns [path, params] of where to go next, with ok= or err= for the line it shows.
const back = (id, k, v) => [`/people/${id}`, { [k]: v }];
export const ACTIONS = {
  '/admin/done/:kind/:id': (db, { params, body }) => {
    // Ignore (the row's menu): handled the same way as Done, with "Ignored" as its note, so it shows as such under Done lately.
    const ignore = body.how === 'ignore', typed = String(body.note || '').trim().slice(0, 300);
    const noteText = ignore ? (typed ? `Ignored: ${typed}` : 'Ignored') : typed || null, id = +params.id, said = ['', { ok: ignore ? 'ignored' : 'done' }];
    // A request handled with this row (the same person on the Team waitlist).
    const also = String(body.also || '').split(',').map(Number).filter(Boolean);
    const alsoDone = () => also.forEach(r => db.prepare("UPDATE area_request SET done_at=datetime('now'), done_note=? WHERE id=? AND done_at IS NULL").run(noteText, r));
    if (params.kind === 'review') {   // Review: hidden until a newer item arrives
      if (!ignore) return null;
      db.prepare("INSERT INTO meta(k,v) VALUES('review_ignored_id',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(String(db.prepare("SELECT coalesce(max(id),0) FROM match_candidate WHERE status='open'").pluck().get()));
      return said;
    }
    if (params.kind === 'checkout' || params.kind === 'allowance') {
      if (!db.prepare('SELECT 1 FROM user WHERE id=?').get(id)) return null;
      db.prepare('INSERT INTO follow_up (user_id, kind, note) VALUES (?,?,?)').run(id, params.kind, noteText);
      alsoDone();
      return said;
    }
    const sql = { request: "UPDATE area_request SET done_at=datetime('now'), done_note=? WHERE id=? AND done_at IS NULL",
      billing: "UPDATE billing_event SET done_at=datetime('now'), done_note=? WHERE id=? AND done_at IS NULL",
      order: "UPDATE payment SET delivered_at=datetime('now'), done_note=? WHERE id=? AND delivered_at IS NULL" }[params.kind];
    if (!sql) return null;
    db.prepare(sql).run(noteText, id);
    return ignore ? said : ['', { ok: params.kind === 'order' ? 'delivered' : 'done' }];
  },
  // Test account on or off. From Today it goes back to Today; from their page (back=person) to their page.
  '/admin/people/:id/test': (db, { params, body }) => {
    const on = body.test === '1' ? 1 : 0;
    if (!db.prepare('UPDATE user SET test=? WHERE id=?').run(on, +params.id).changes) return null;
    track(+params.id, '$set', {}, { set: { test_account: !!on } });   // PostHog's "Filter out internal and test users" reads it
    return body.back === 'person' ? back(+params.id, 'ok', on ? 'test' : 'untest') : ['', { ok: on ? 'test' : 'untest' }];
  },
  '/admin/people/:id/solo': (db, { params, body }) => {
    const u = db.prepare('SELECT * FROM user WHERE id=?').get(+params.id);
    if (!u) return null;
    if (u.plan !== 'free' && !u.solo_until) return back(u.id, 'err', 'paying');
    if (body.end) { db.prepare("UPDATE user SET plan='free', solo_until=NULL WHERE id=?").run(u.id); return back(u.id, 'ok', 'soloend'); }
    const d = String(body.until || '');
    if (!/^\d{4}-\d\d-\d\d$/.test(d) || d <= isoDay() || d > addDays(isoDay(), 731)) return back(u.id, 'err', 'baddate');
    db.prepare("UPDATE user SET plan='solo', solo_until=? WHERE id=?").run(d, u.id);
    return back(u.id, 'ok', 'solo');
  },
  '/admin/people/:id/emails-off': (db, { params }) => (db.prepare('UPDATE user SET digest_off=1, news_off=1 WHERE id=?').run(+params.id).changes ? back(+params.id, 'ok', 'emailsoff') : null),
  '/admin/people/:id/signout': (db, { params }) => {
    if (!db.prepare('SELECT 1 FROM user WHERE id=?').get(+params.id)) return null;
    db.prepare('DELETE FROM session WHERE user_id=?').run(+params.id);
    return back(+params.id, 'ok', 'signout');
  },
  '/admin/people/:id/delete': (db, { params, body, by }) => {
    const u = db.prepare('SELECT * FROM user WHERE id=?').get(+params.id);
    if (!u) return null;
    if (u.plan !== 'free' && !u.solo_until) return [`/people/${u.id}/delete`, { err: 'paying' }];
    if (String(body.email || '').trim().toLowerCase() !== u.email.toLowerCase()) return [`/people/${u.id}/delete`, { err: 'wrongemail' }];
    deleteAccount(db, u.id, by);
    return ['/people', { ok: 'deleted' }];
  },
};
// Solo given free by hand goes back to Free the day after its date. Called by the hourly timer (src/server.js).
export const endGifts = db => db.prepare("UPDATE user SET plan='free', solo_until=NULL WHERE solo_until IS NOT NULL AND solo_until < date('now')").run().changes;

// ---------- Money ----------
const troubleTable = (db, list, token, empty) => table(['When', 'What', 'Who', 'Amount', 'Detail', 'Stripe'], list.map(r => [esc(when(r.at)), esc(TROUBLE[r.kind] || r.kind), who(db, token, r.email),
  r.amount ? esc(money(r.amount, r.currency)) : '', esc(r.detail || '') + (r.done_at ? `<br><small>Done ${esc(day(r.done_at))}${r.done_note ? ': ' + esc(r.done_note) : ''}</small>` : ''),
  r.customer ? `<a href="${stripeUrl('customers/' + encodeURIComponent(r.customer), true)}">Open</a>` : '']), empty);
function moneyPage(db, { token }) {
  const pay = payers(db), real = pay.filter(p => p.live === 1);
  const payments = db.prepare('SELECT p.*, u.stripe_customer FROM payment p LEFT JOIN user u ON u.id=p.user_id ORDER BY p.id DESC LIMIT 200').all();
  const months = db.prepare("SELECT substr(created_at,1,7) AS m, livemode, sum(amount) AS cents, count(*) AS c FROM payment GROUP BY 1, 2 ORDER BY 1 DESC LIMIT 48").all();
  const realMonths = months.filter(m => m.livemode).map(m => [m.m, Math.round(m.cents / 100), plural(m.c, 'payment')]);
  const testCents = months.filter(m => !m.livemode).reduce((a, m) => a + m.cents, 0);
  const founding = db.prepare('SELECT count(*) FROM user WHERE founding=1').pluck().get();
  const gifted = db.prepare('SELECT count(*) FROM user WHERE solo_until IS NOT NULL').pluck().get();
  const trouble = db.prepare('SELECT * FROM billing_event ORDER BY id DESC LIMIT 100').all();
  const byPlan = Object.entries(real.reduce((a, p) => ({ ...a, [p.plan]: (a[p.plan] || 0) + 1 }), {}));
  const body = `${head('Money', 'Real payments apart from test ones. Refunds are done in Stripe.')}
<div class="stats">
${stat('Monthly revenue now', dollars(mrr(real)), byPlan.map(([p, c]) => `${c} on ${p}`).join(', ') || 'nobody paying')}
${stat('Paying accounts', n(real.length), [pay.length - real.length ? `${pay.length - real.length} more on test` : '', gifted ? `${n(gifted)} on Solo free` : ''].filter(Boolean).join(', '))}
${stat('Founding places', n(founding), `of ${FOUNDING_PLACES} used`)}
${stat('Taken in all', esc(money(months.filter(m => m.livemode).reduce((a, m) => a + m.cents, 0))), testCents ? `${esc(money(testCents))} in test` : 'real payments')}
</div>
${box('Taken each month (real, dollars)', 'card', bars(realMonths, 'No real payments yet.'))}
${box('Cancellations and failed renewals', 'info', troubleTable(db, trouble, token, 'None so far.'))}
${box('Payments', 'card', table(['When', 'Email', 'Plan', 'Amount', 'Real or test', 'Stripe'], payments.map(p => [esc(when(p.created_at)), p.user_id ? `<a href="${link(token, '/people/' + p.user_id)}">${esc(p.email)}</a>` : esc(p.email),
    esc(p.plan) + (p.delivered_at ? `<br><small>Delivered ${esc(day(p.delivered_at))}${p.done_note ? ': ' + esc(p.done_note) : ''}</small>` : ''), esc(money(p.amount, p.currency)), p.livemode ? 'Real' : 'Test',
    p.stripe_customer ? `<a href="${stripeUrl('customers/' + encodeURIComponent(p.stripe_customer), p.livemode)}">Customer</a>` : `<a href="${stripeUrl('payments', p.livemode)}">Payments</a>`]), 'No payments yet.'))}`;
  return shell(db, 'Money', '/money', body, token);
}

// ---------- reverse DNS and country names (Health, Growth) ----------
const owners = new Map();   // address -> { name, at }: reverse DNS answers, kept a day
async function owner(ip) {
  if (!isIPv4(ip)) return '';
  const c = owners.get(ip);
  if (c && Date.now() - c.at < 864e5) return c.name;
  const name = await Promise.race([dns.reverse(ip).then(a => a[0] || '', () => ''), new Promise(r => setTimeout(() => r(''), 1500))]);
  if (owners.size > 5000) owners.clear();
  owners.set(ip, { name, at: Date.now() });
  return name;
}
const COUNTRY = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = c => { try { return c ? COUNTRY.of(c) : ''; } catch { return c; } };
// ---------- Growth: is it working, and where do people stop? (replaces Visitors and the funnel on Usage) ----------
// Visits are visitor-days of page_view (the code changes daily, so someone who comes on two days counts twice). People are the
// accounts made in the period, without the admins' own (ADMIN_EMAILS). Each is followed through five steps.
const adminSet = () => new Set(String(process.env.ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean));
const notAdmin = u => !u.test && !adminSet().has(String(u.email).toLowerCase());   // admins' own and test accounts
// Came back: seen again this long after joining. Not "on a later day": days here end at midnight UTC, the middle of an American
// afternoon, so one sitting across it read as coming back (until 23 Nov 2026).
const BACK_HOURS = 12;
// Used it, by reading: more different drugs seen signed in (lists, pages, landscapes, downloads, AI answers: drug_seen) than the
// top 20 anyone sees signed out. Which pages one account opened is not kept, only the drugs it saw.
const READ_DRUGS = 20;
const REAL_AI = "(x.kind='mcp' AND x.detail NOT LIKE 'whoami%' AND x.detail NOT LIKE 'show %')";
const PERSON_SQL = `SELECT u.*,
    (SELECT count(*) FROM usage x WHERE x.user_id=u.id AND (x.kind IN ('landscape','search','csv','follow','page') OR ${REAL_AI})) AS acts,
    EXISTS (SELECT 1 FROM usage x WHERE x.user_id=u.id AND (x.kind IN ('landscape','page') OR ${REAL_AI})) AS opened,
    (u.last_seen >= datetime(u.created_at, '+${BACK_HOURS} hours') OR EXISTS (SELECT 1 FROM usage x WHERE x.user_id=u.id AND x.at >= datetime(u.created_at, '+${BACK_HOURS} hours'))) AS back,
    (SELECT count(*) FROM drug_seen s WHERE s.user_id=u.id) AS seen,
    (SELECT max(at) FROM usage x WHERE x.user_id=u.id AND x.kind='drugs_stopped') AS stopped,
    EXISTS (SELECT 1 FROM usage x WHERE x.user_id=u.id AND x.kind='checkout') AS checkout,
    EXISTS (SELECT 1 FROM payment p WHERE p.user_id=u.id AND p.livemode=1 AND p.plan NOT LIKE 'custom%') AS paid,
    (SELECT count(*) FROM usage x WHERE x.user_id=u.id AND ${REAL_AI}) AS ai
  FROM user u`;
// The steps one account reached: [used it, came back, checkout, paid]. Used it: opened a landscape or a page (or asked an AI app) and
// did one more thing, or saw more than READ_DRUGS drugs (accounts from before pages were kept, 23 Nov 2026).
const stepsOf = u => [(u.opened && u.acts >= 2) || u.seen > READ_DRUGS ? 1 : 0, u.back ? 1 : 0, u.checkout ? 1 : 0, u.paid ? 1 : 0];
// Accounts made on the days from..to (UTC days, both included): the same days as the visits and the dates in the page's heading.
const cohort = (db, from, to) => db.prepare(`${PERSON_SQL} WHERE date(u.created_at) >= ? AND date(u.created_at) <= ? ORDER BY u.created_at DESC`).all(from, to).filter(notAdmin);
// A visit: one visitor on one day who opened at least one page signed out. Members at work in the dashboard are not visits
// (until 23 Nov 2026 they were, and read as "visits that ended without an account").
const visitCount = (db, from, to) => db.prepare('SELECT count(*) FROM (SELECT DISTINCT day, visitor FROM page_view WHERE day >= ? AND day <= ? AND signed_in=0)').pluck().get(from, to);
const DIRECT = 'Direct (typed, bookmark, email or app)';   // no site sent them, or the browser did not say which
// Where someone came from, in words: an AI app, a site, or directly.
const aiApp = u => (/^ai:/.test(u.came_from || '') ? u.came_from.slice(3) : '');
// Until 23 Nov 2026 an account made through the dashboard's sign-in page got that page as its first page and "direct" as its
// source (src/visits.js): those say nothing about where the person came from, so they read as not recorded.
const refOf = u => (u.first_ref === 'direct' && /^\/(signin|auth\/)/.test(u.first_page || '') ? '' : u.first_ref || '');
const sourceOf = u => (aiApp(u) ? `${aiApp(u)} (AI app)` : !refOf(u) ? 'Not recorded' : refOf(u) === 'direct' ? DIRECT : sourceName(refOf(u)));
// Kinds of page, for the first page someone saw.
const KINDS = [[/^\/$/, 'Home page', 'Home page'], [/^\/diseases\//, 'Disease pages', 'Disease'], [/^\/landscapes\/./, 'Landscape pages', 'Landscape'], [/^\/companies\//, 'Company pages', 'Company'],
  [/^\/drugs\//, 'Drug pages', 'Drug'], [/^\/targets\//, 'Target pages', 'Target'], [/^\/pricing/, 'Pricing', 'Pricing'], [/./, 'Other pages', '']];
const kindOf = p => KINDS.find(([re]) => re.test(p || '')) || KINDS[KINDS.length - 1];
function pageName(db, p) {
  const [, kind, id] = String(p || '').split('/'), raw = decodeURIComponent(id || '');
  const look = kind === 'drugs' ? db.prepare('SELECT name FROM program WHERE id=?').pluck().get(raw) : kind === 'companies' ? db.prepare('SELECT name FROM company WHERE id=?').pluck().get(raw) : '';
  const words = { search: 'Search', connect: 'MCP', app: 'The app', landscapes: 'All landscapes', talk: 'Talk to us', signin: 'Sign in' };
  return look || (raw ? raw.replace(/[-_]+/g, ' ').replace(/^./, c => c.toUpperCase()) : words[kind] || p);
}
const pageLabel = (db, p) => { const one = kindOf(p)[2]; return one ? `${one}: ${pageName(db, p)}` : pageName(db, p); };   // Disease: Obesity
function firstPage(db, u) {
  if (aiApp(u)) return `Joined inside ${aiApp(u)}`;
  if (!u.first_page || !refOf(u)) return '';
  const one = kindOf(u.first_page)[2];
  return one && !['Home page', 'Pricing'].includes(one) ? `${one}: ${pageName(db, u.first_page)}` : one || 'Another page';
}
// Where someone is now, in words.
function whereNow(db, u) {
  const [used, , checkout, paid] = stepsOf(u);
  if (paid) return 'Pays for Solo';
  if (checkout) return used ? 'Left at checkout' : 'Opened checkout before using it';
  const lands = db.prepare("SELECT detail FROM usage WHERE user_id=? AND kind='landscape' GROUP BY lower(detail) ORDER BY max(at) DESC LIMIT 2").pluck().all(u.id).map(l => l.replace(/^./, c => c.toUpperCase()));
  const searches = db.prepare("SELECT count(*) FROM usage WHERE user_id=? AND kind='search'").pluck().get(u.id);
  // Stopped on Free and since given Solo by hand: say both, so nobody reads them as still stuck at the allowance.
  const stop = u.stopped ? `, stopped by the free allowance${u.solo_until ? `, then given Solo free until ${dShort(u.solo_until)}` : ''}` : '';
  if (u.ai) return `${plural(u.ai, 'AI question')}${u.back ? '' : ', then quiet'}`;
  if (lands.length && !searches) return `Opened ${lands.join(', ')}${used ? '' : ', nothing else'}${stop}`;
  if (lands.length || searches) return [lands.length ? `Used ${lands.join(', ')}` : '', searches ? plural(searches, 'search', 'searches') : ''].filter(Boolean).join(', ');
  // Only read pages (disease, company, target, drug): how many different drugs they saw, and whether the free allowance stopped them.
  if (u.seen || readWords(db, u.id)) return `${readWords(db, u.id, 'Read') || 'Read pages'}: ${plural(u.seen, 'drug')} seen${stop}`;
  return 'Made an account, did nothing';
}
const shortDay = s => (day(s) === isoDay() ? 'Today' : `${WD[toDate(day(s)).getUTCDay()]} ${toDate(day(s)).getUTCDate()}`);   // Mon 16
// Who each email goes to, short (Growth).
const MAIL_TO = { hello: 'right after sign-up', welcome: 'once per account', news: 'to Free accounts', monday: 'to Solo accounts', upgrade: 'after paying for Solo',
  checkin_used: 'a day after sign-up, if used', checkin_quiet: '3 days after sign-up, if not used', checkin_limit: 'after the free limit' };
const STEP_TIPS = ['Visits by people not signed in, from real browsers. Someone who comes on two days counts twice. Members using the dashboard are not counted.', 'New accounts, any way in: the website or an AI app.',
  `Opened a landscape or a drug, company, disease or target page (or asked an AI app) and then did one more thing: a search, another page or landscape, a download or another question. Accounts from before 23 Nov 2026, when pages were not kept: saw more than ${READ_DRUGS} different drugs.`,
  `Seen again ${BACK_HOURS} hours or more after they joined, on the website or through their AI app.`, 'Pressed Choose Solo and reached the Stripe page.', 'Paid for Solo. Solo given free by hand is not counted.'];

// Growth's parts (design approved 21 Nov 2026: design/admin-mock/growth3.html): cards with a header, tabs inside a card, rows with a bar
// behind them (its share of the top row), logos for where people came from.
// `help`: what the card means and what it leaves out, behind a small ⓘ by the title (a tooltip, web/ui.js), so the card itself stays calm.
const card = (title, ic, inner, { right = '', cls = '', id = '', help = '' } = {}) => `<section class="box g3-card${cls ? ' ' + cls : ''}"${id ? ` id="${id}"` : ''}><div class="g3-head">${ic}<h2>${title}</h2>${help ? `<span class="g3-help" tabindex="0" role="img" aria-label="${esc(help)}" data-tip="${esc(help)}">${icon('info', 16)}</span>` : ''}${right}</div>${inner}</section>`;
const tabs = (name, list) => `<div class="g3-tabs" role="tablist">${list.map(([k, label], i) => `<button type="button" role="tab" data-tabs="${name}" data-tab="${k}" aria-selected="${!i}">${label}</button>`).join('')}</div>`;
const pane = (name, k, inner, first = false) => `<div class="g3-pane" data-pane="${name}:${k}"${first ? '' : ' hidden'}>${inner}</div>`;
const outLink = (label, href) => `<a class="g3-out" href="${esc(href)}" target="_blank" rel="noopener" title="Open ${label}"><span>${label}</span> ${icon('external', 16)}</a>`;
const glyph = name => `<span class="g3-glyph">${icon(name, 16)}</span>`;
const zero = v => (v ? n(v) : '<span class="g3-z">0</span>');
const foot = s => `<p class="g3-foot">${s}</p>`;
const PH_TAG = '<span class="g3-ph" title="From PostHog">PostHog</span>';
function rowBars(cols, list, { cls = '', total = null } = {}) {
  const max = Math.max(1, ...list.map(r => r.bar ?? r.n[0] ?? 0));
  return `<div class="g3-list${cls ? ' ' + cls : ''}"><div class="g3-lh">${cols.map(c => `<span>${c}</span>`).join('')}</div>${list.map(r => {
    const inner = `<span class="g3-fill" style="width:${Math.round((100 * (+(r.bar ?? r.n[0]) || 0)) / max)}%"></span><span class="g3-lbl">${r.ico || ''}<span class="t"${r.tip ? ` title="${esc(r.tip)}"` : ''}>${r.label}${r.sub ? `<small>${r.sub}</small>` : ''}</span></span>${r.n.map(x => `<span class="g3-n">${typeof x === 'number' ? n(x) : x}</span>`).join('')}`;
    return r.drill ? `<details class="g3-row"><summary>${inner}${icon('chevron', 16, 'g3-chev')}</summary>${r.drill}</details>` : `<div class="g3-row">${inner}</div>`;
  }).join('')}${total ? `<div class="g3-row g3-tot"><span class="g3-lbl"><span class="t">${total.label}</span></span>${total.n.map(x => `<span class="g3-n">${typeof x === 'number' ? n(x) : x}</span>`).join('')}</div>` : ''}</div>`;
}
// Logos: the AI apps' own (web/icons), small drawn marks for the sites people come from most.
const appSvg = k => { try { return readFileSync(new URL(`../web/icons/${k}.svg`, import.meta.url), 'utf8').replace(/<title>.*?<\/title>/, '').replace(/fill="#1C1A17"/g, 'fill="currentColor"').replace(/(width|height)="24"/g, '$1="16"').replace('<svg ', '<svg aria-hidden="true" '); } catch { return ''; } };
const APPS = Object.fromEntries(['chatgpt', 'claude', 'copilot', 'cursor', 'gemini'].map(k => [k, appSvg(k)]));
const chip = (bg, t, r = 4) => `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect width="16" height="16" rx="${r}" fill="${bg}"/><text x="8" y="12" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="10.5" font-weight="700" fill="#fff">${t}</text></svg>`;
const SITE_LOGO = {
  Google: '<svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>',
  LinkedIn: chip('#0A66C2', 'in', 3), 'Hacker News': chip('#FF6600', 'Y', 2), Bing: chip('#00809D', 'b', 3), DuckDuckGo: chip('#DE5833', 'D', 8),
  X: chip('#111', 'X', 3), Reddit: chip('#FF4500', 'r', 8), Perplexity: chip('#1F7A80', 'P', 4), Facebook: chip('#1877F2', 'f', 8),
};
function sourceLogo(label) {
  const app = Object.keys(APPS).find(k => String(label).toLowerCase().replace(/\s/g, '').startsWith(k));
  if (app && APPS[app]) return APPS[app];
  if (SITE_LOGO[label]) return SITE_LOGO[label];
  if (label === DIRECT) return glyph('globe');
  if (/^Link tagged/.test(label)) return glyph('arrowUpRight');
  if (/^Not recorded/.test(label)) return glyph('info');
  return `<span class="g3-letter" aria-hidden="true">${esc(String(label).replace(/^www\./, '').charAt(0).toUpperCase() || '?')}</span>`;
}
const flag = c => (/^[A-Z]{2}$/.test(c || '') ? String.fromCodePoint(...[...c].map(x => 0x1f1a5 + x.charCodeAt(0))) : '🌐');
const mmss = s => `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, '0')}s`;
const phOff = ph => `<p class="g3-off">${icon('plug', 16)} ${ph.off ? 'PostHog is not connected: the server needs POSTHOG_PERSONAL_KEY and POSTHOG_PROJECT_ID (docs/ADMIN_DASHBOARD.md says how).'
  : `PostHog did not answer: ${esc(ph.error)}. It asks again in a minute.`}</p>`;
const phMissing = 'PostHog gave nothing for this part. It asks again in 10 minutes.';
// The people and time charts and the website cards wait on PostHog: ph.off, ph.error, or its numbers (src/posthogstats.js).
const phHas = (ph, k) => !ph.off && !ph.error && ph[k] != null;

// The trend: four numbers you can press, one line chart, this period against the one before (dashed). Hover a day for both numbers.
function trendCard(series, dayLabels) {
  const W = 720, H = 200, T = 16, B = 8, len = dayLabels.now.length;
  const svg = (s, i) => {
    if (!s.now) return `<div class="g3-svg g3-empty-chart" data-series="${s.k}"${i ? ' hidden' : ''}>${s.empty}</div>`;
    const max = Math.max(1, ...s.now, ...s.last) * 1.15, x = j => (len === 1 ? W / 2 : (j * W) / (len - 1)), y = v => T + (H - T - B) * (1 - v / max);
    const line = arr => arr.map((v, j) => `${j ? 'L' : 'M'}${x(j).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const grid = [0.25, 0.5, 0.75, 1].map(f => `<line x1="0" x2="${W}" y1="${y((max / 1.15) * f).toFixed(1)}" y2="${y((max / 1.15) * f).toFixed(1)}" class="gl"/>`).join('');
    return `<svg class="g3-svg" data-series="${s.k}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"${i ? ' hidden' : ''} role="img" aria-label="${s.label} per day, this period and the one before">
${grid}<line x1="0" x2="${W}" y1="${H - B}" y2="${H - B}" class="base"/><path d="${line(s.now)} L${x(len - 1)},${H - B} L${x(0)},${H - B} Z" class="ar"/><path d="${line(s.last)}" class="ln last"/><path d="${line(s.now)}" class="ln now"/>
${len <= 14 ? s.now.map((v, j) => `<circle cx="${x(j).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3.5" class="pt"/>`).join('') : ''}</svg>`;
  };
  const data = Object.fromEntries(series.filter(s => s.now).map(s => [s.k, { label: s.label, now: s.now.map(s.fmt || n), last: s.last.map(s.fmt || n) }]));
  const every = len > 14 ? 5 : 1, edge = `margin-left:-${(50 / Math.max(1, len - 1)).toFixed(2)}%;margin-right:-${(50 / Math.max(1, len - 1)).toFixed(2)}%`;   // a column centred on each point
  return `<section class="box g3-trend">
<div class="g3-kpis" role="tablist">${series.map((s, i) => `<button type="button" role="tab" class="g3-kpi" data-series="${s.k}" aria-selected="${!i}" title="${esc(s.tip)}">
  <span class="k">${s.label}${s.ph ? ` ${PH_TAG}` : ''}</span><span class="v">${s.total}</span><span class="d${s.up ? ' up' : ''}">${s.was}</span></button>`).join('')}</div>
<div class="g3-chartwrap"><div class="g3-chart">${series.map(svg).join('')}<div class="g3-hits" style="grid-template-columns:repeat(${len},1fr);${edge}">${dayLabels.now.map((d, j) => `<span data-i="${j}"></span>`).join('')}</div><div class="g3-tip" hidden></div></div>
<div class="g3-x${len <= 7 ? ' wk' : ''}" style="grid-template-columns:repeat(${len},1fr);${edge}">${dayLabels.now.map((d, j) => `<span>${j % every === 0 || j === len - 1 ? esc(d) : ''}</span>`).join('')}</div>
<div class="g3-legend"><span><i class="now"></i>${dayLabels.word === 'week' ? 'This week' : 'This month'}</span><span><i class="last"></i>The ${dayLabels.word} before</span></div></div>
<script type="application/json" id="trend-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script><script type="application/json" id="trend-days">${JSON.stringify({ now: dayLabels.nowLong, last: dayLabels.lastLong }).replace(/</g, '\\u003c')}</script>
</section>`;
}

// Google search (src/searchconsole.js): its own card. Google runs a day or two behind, so it shows the latest days Google has, with their dates.
function googleSearch(db, days, word) {
  const g = gscSummary(db, days), right = g ? outLink('Search Console', g.link) : '';
  if (!g) return card('Google search', SITE_LOGO.Google, `<p class="g3-off">${icon('search', 16)} ${gscEnabled() ? 'No numbers from Search Console yet. They come once a day.' : 'Search Console is not connected (no GSC_KEY).'}</p>`, { cls: 'g3-gsc' });
  const was = (a, b, f = n) => (a === b ? 'same' : `was ${f(b)}`);
  const pos = x => (x ? x.toFixed(1) : '–'), rate = r => (r.impressions ? `${((100 * r.clicks) / r.impressions).toFixed(1)}%` : '–');
  const mini = (k, v, d, up, tip) => `<div title="${tip}"><span class="k">${k}</span><span class="v">${v}</span><span class="d${up ? ' up' : ''}">${d}</span></div>`;
  const list = rowsIn => rowBars(['', 'Clicks', 'Shown', 'Place'], rowsIn.map(r => ({ label: esc(r.key.replace(/^https?:\/\/[^/]+/, '') || '/'), tip: r.key, n: [r.clicks, n(r.impressions), pos(r.position)], bar: r.clicks })));
  const none = what => `<p class="g3-none">No ${what} yet. Google hides rare ones.</p>`;
  return card('Google search', SITE_LOGO.Google, `<div class="g3-mini">
${mini('Clicks', n(g.now.clicks), was(g.now.clicks, g.before.clicks), g.now.clicks > g.before.clicks, 'People who clicked through to us from Google')}
${mini('Shown', n(g.now.impressions), was(g.now.impressions, g.before.impressions), g.now.impressions > g.before.impressions, 'How often one of our pages was in someone\'s results')}
${mini('Click rate', rate(g.now), was(rate(g.now), rate(g.before), x => x), false, 'Clicks out of times shown')}
${mini('Usual place', pos(g.now.position), g.before.position ? was(pos(g.now.position), pos(g.before.position), x => x) : `none the ${word} before`, g.now.position && g.before.position && g.now.position < g.before.position, '1 is the top of the first page; 10 is the bottom of it')}</div>
${tabs('gsc', [['words', 'Search words'], ['pages', 'Pages']])}${pane('gsc', 'words', g.words.length ? list(g.words) : none('search words'), true)}${pane('gsc', 'pages', g.pages.length ? list(g.pages) : none('pages'))}
`, { right: `<span class="g3-rt">${esc(dShort(g.from))} to ${esc(dShort(g.to))}</span>${right}`, cls: 'g3-gsc',
    help: `The latest ${days} days Google has: it runs a day or two behind, and the newest day can still grow. ${plural(g.shownPages, 'of our pages was', 'of our pages were')} shown in Google in that time. Place: 1 is the top of the first page.` });
}

async function growth(db, { token, query }) {
  const days = +query.days === 30 ? 30 : 7, word = days === 7 ? 'week' : 'month';
  const t = isoDay(), from = addDays(t, -(days - 1)), pfrom = addDays(from, -days);
  const people = cohort(db, from, t), before = cohort(db, pfrom, addDays(from, -1));
  const count = list => [0, 1, 2, 3].map(i => list.filter(u => stepsOf(u)[i]).length);
  const vals = [visitCount(db, from, t), people.length, ...count(people)];
  const prev = [visitCount(db, pfrom, addDays(from, -1)), before.length, ...count(before)];
  const drops = vals.map((v, i) => (i ? Math.max(0, vals[i - 1] - v) : -1));
  const worst = drops.indexOf(Math.max(...drops));
  const skip = db.prepare('SELECT id, email, test FROM user').all().filter(u => !notAdmin(u)).map(u => u.id);
  const ph = await posthogGrowth(days, skip);
  const links = phReadEnabled() ? phLinks() : null;

  // The top: one big number, then the six steps drawn as a funnel. Each bar stands in front of a pale bar the size of the step before,
  // so the gap is who left there; the biggest gap is hatched and says how many. Pressing a step shows only the new people who reached it.
  const names = ['Visited', 'Signed up', 'Used it', 'Came back', 'Checkout', 'Paid'];
  const top = Math.max(1, ...vals), hp = v => (v ? Math.max(2, Math.round((100 * v) / top)) : 0);   // bar height, % of the tallest
  const web = people.filter(u => !aiApp(u)).length;   // AI-app joiners never visit, so they are not part of "% of visits"
  const rate = i => (!i ? 'where it starts' : i === 1 ? (vals[0] ? `${Math.round((100 * web) / vals[0])}% of visits` : 'no visits') : `${n(vals[i])} of ${plural(vals[1], 'account')}`);
  // Left at checkout: anyone on Free who pressed Choose Solo in these days and has not paid since, new this period or not (as on Today).
  const left = db.prepare(`${PERSON_SQL} WHERE (u.plan='free' OR u.solo_until IS NOT NULL) AND EXISTS (SELECT 1 FROM usage x WHERE x.user_id=u.id AND x.kind='checkout' AND date(x.at) >= ?)
      AND NOT EXISTS (SELECT 1 FROM payment p WHERE (p.user_id=u.id OR lower(p.email)=lower(u.email)) AND p.created_at >= (SELECT max(at) FROM usage x WHERE x.user_id=u.id AND x.kind='checkout'))`).all(from).filter(notAdmin);
  // Stopped by the free drug allowance in these days (Today's "Near the allowance" has them too).
  const full = db.prepare(`${PERSON_SQL} WHERE u.plan='free' AND u.solo_until IS NULL AND EXISTS (SELECT 1 FROM usage x WHERE x.user_id=u.id AND x.kind='drugs_stopped' AND date(x.at) >= ?)`).all(from).filter(u => notAdmin(u) && !left.some(l => l.id === u.id));
  const hero = `<section class="box g4-hero">
<div class="g4-big"><span class="k">New accounts this ${word}</span><span class="v">${n(vals[1])}</span><span class="d${vals[1] > prev[1] ? ' up' : ''}">${vals[1] === prev[1] ? `as many as the ${word} before` : `${vals[1] > prev[1] ? '' : 'down '}from ${n(prev[1])} the ${word} before`}</span>
<p>${vals[0] ? `<b>${n(Math.max(0, vals[0] - web))}&nbsp;of&nbsp;${n(vals[0])}</b> visits ended without an account.` : 'No visits yet.'} ${vals[1] ? `${n(vals[2])} of the ${n(vals[1])} really used it.` : ''}
${left.length ? `<a href="#act">${n(left.length)} opened checkout and did not pay</a>.` : ''} ${full.length ? `<a href="#act">${n(full.length)} reached the free drug allowance</a>.` : ''}</p></div>
<div class="g4-fun" role="group" aria-label="This ${word}, step by step">${names.map((k, i) => { const hot = i === worst && drops[i] > 0;
  return `<div class="g4-col${hot ? ' worst' : ''}${i ? ' pick' : ''}"${i ? ` data-step="${i}" role="button" tabindex="0" aria-pressed="false"` : ''} title="${STEP_TIPS[i]}">
  <span class="g4-v">${n(vals[i])}</span><span class="g4-was">${prev[i] === vals[i] ? 'same' : `was ${n(prev[i])}`}</span>
  <span class="g4-bars"><i class="ghost" style="height:${hp(i ? vals[i - 1] : vals[i])}%"></i><i class="solid" style="height:${hp(vals[i])}%"></i>${hot ? `<em style="bottom:calc(${hp(vals[i])}% + 6px)">${n(drops[i])} left</em>` : ''}</span>
  <span class="g4-k">${k}</span><span class="g4-r">${rate(i)}</span></div>`; }).join('')}</div>
</section>`;

  // Act on this: who left at checkout this period, who was stopped by the free allowance, and who had used it and has gone quiet (not seen for 14 to 90 days). Write to them.
  const checkoutAt = db.prepare("SELECT max(at) FROM usage WHERE user_id=? AND kind='checkout'").pluck();
  const quiet = db.prepare(`${PERSON_SQL} WHERE u.last_seen < datetime('now','-14 days') AND u.last_seen >= datetime('now','-90 days') ORDER BY u.last_seen DESC LIMIT 30`).all().filter(u => notAdmin(u) && stepsOf(u)[0]);
  const actRow = (u, why, when, tip, what) => `<li><span class="g3-av" aria-hidden="true">${esc(String(u.email)[0].toUpperCase())}</span>
  <span class="g3-pw"><a class="who" href="${link(token, '/people/' + u.id)}">${esc(u.email)}</a><span class="g3-pm">${sourceLogo(sourceOf(u))}${esc(what)}</span></span>
  <span class="g4-pill${why === 'Gone quiet' ? ' quiet' : ''}" title="${tip}">${why}<small>${esc(when)}</small></span>
  <a class="btn sm" href="mailto:${esc(u.email)}?subject=${encodeURIComponent(BRAND)}">${icon('chat', 16)}Write</a></li>`;
  const acts = [...left.map(u => actRow(u, 'Left at checkout', shortDay(checkoutAt.get(u.id)).replace('Today', 'today'), 'Pressed Choose Solo and did not pay. Also on Today.', personLine(db, u))),
    ...full.map(u => actRow(u, 'Hit the free allowance', shortDay(u.stopped).replace('Today', 'today'), `Saw the ${n(DRUGS.free.month)} free drugs of a month and was stopped. Also on Today.`, personLine(db, u))),
    ...quiet.filter(u => !left.some(l => l.id === u.id) && !full.some(l => l.id === u.id)).map(u => actRow(u, 'Gone quiet', `${Math.floor(hoursSince(u.last_seen) / 24)} days`, 'Had used it, then not seen for 14 days or more', `${personLine(db, u)} Last seen ${dShort(u.last_seen)}.`))];
  const act = card(`Act on this <span class="count">${n(acts.length)}</span>`, icon('check'), acts.length ? `<ul class="g4-act">${acts.join('')}</ul>` : `<p class="g3-none pad">Nobody to write to: nobody left at checkout or reached the free allowance this ${word}, and nobody has gone quiet.</p>`, { cls: 'g3-act', id: 'act' });

  // The trend: visits and sign-ups (ours), people and time on site (PostHog), this period against the one before
  const span = Array.from({ length: days }, (_, i) => addDays(from, i)), spanBefore = Array.from({ length: days }, (_, i) => addDays(pfrom, i));
  const dv = Object.fromEntries(db.prepare("SELECT day, count(DISTINCT visitor) AS c FROM page_view WHERE day >= ? AND signed_in=0 GROUP BY day").all(pfrom).map(r => [r.day, r.c]));
  const da = [...people, ...before].reduce((a, u) => ((a[day(u.created_at)] = (a[day(u.created_at)] || 0) + 1), a), {});
  const label = d => (d === t ? 'Today' : days === 7 ? `${WD[toDate(d).getUTCDay()]} ${toDate(d).getUTCDate()}` : `${toDate(d).getUTCDate()}`);
  const pick = (map, list) => list.map(d => map[d] || 0);
  const wasWord = (a, b, f = n) => (a === b ? `same as the ${word} before` : `was ${f(b)}`);
  const phPart = (k, lbl, total, was, up, tip, fmt, now, last) => (phHas(ph, k)
    ? { k, label: lbl, ph: true, total, was, up, tip, fmt, now, last }
    : { k, label: lbl, ph: true, total: '–', was: ph.off ? 'not connected' : ph.error ? 'no answer' : 'nothing yet', tip, empty: phHas(ph, k) ? '' : (ph.off || ph.error ? phOff(ph) : `<p class="g3-off">${phMissing}</p>`) });
  const trend = trendCard([
    { k: 'visits', label: 'Visits', total: n(vals[0]), was: wasWord(vals[0], prev[0]), up: vals[0] > prev[0], tip: STEP_TIPS[0], now: pick(dv, span), last: pick(dv, spanBefore) },
    { k: 'signups', label: 'Sign-ups', total: n(vals[1]), was: wasWord(vals[1], prev[1]), up: vals[1] > prev[1], tip: STEP_TIPS[1], now: pick(da, span), last: pick(da, spanBefore) },
    phPart('people', 'People', n(ph.people?.total ?? 0), wasWord(ph.people?.total, ph.people?.before), ph.people?.total > ph.people?.before,
      'Different people PostHog saw on the website (in Europe, before a yes to cookies, someone who comes on two days counts twice)', n, ph.people?.now, ph.people?.last),
    phPart('time', 'Time on site', mmss(ph.time?.total || 0), wasWord(ph.time?.total, ph.time?.before, mmss), ph.time?.total > ph.time?.before,
      'How long a visit lasts, from its first page to its last, on average', mmss, ph.time?.now, ph.time?.last),
  ], { word, now: span.map(label), nowLong: span.map(d => (d === t ? 'Today' : dDay(d))), lastLong: spanBefore.map(dDay) });

  // New people: one line each with a five-step track
  const SHOW = 50, TRACK = ['Signed up', 'Used it', 'Came back', 'Checkout', 'Paid'];
  const trackOf = s => { const on = [1, ...s]; return `<span class="g3-track" title="${TRACK.map((x, i) => `${x}: ${on[i] ? 'yes' : 'not yet'}`).join(' · ')}">${on.map(x => `<i${x ? ' class="on"' : ''}></i>`).join('')}</span>`; };
  const newBox = card(`New people this ${word} <span class="count">${n(people.length)}</span>`, icon('user'), people.length ? `<p class="g3-filter" hidden>Only the people who reached <b data-fname></b>. <a href="#" data-fclear>Show all ${n(Math.min(people.length, SHOW))}</a></p>
<div class="g3-plhead"><span>Who</span><span>Steps</span><span>Where they are</span></div>
<ul class="g3-people">${people.slice(0, SHOW).map(u => { const s = stepsOf(u), hot = left.some(l => l.id === u.id) || full.some(l => l.id === u.id), words = esc(whereNow(db, u)), first = firstPage(db, u);
  return `<li class="${hot ? 'hot' : ''}" data-s="${s.join('')}"><span class="g3-av" aria-hidden="true">${esc(String(u.email)[0].toUpperCase())}</span>
  <span class="g3-pw"><a class="who" href="${link(token, '/people/' + u.id)}">${esc(u.email)}</a><span class="g3-pm">${sourceLogo(sourceOf(u))}${esc(sourceOf(u))}${first ? ` · ${esc(first)}` : ''} · joined ${esc(shortDay(u.created_at).replace('Today', 'today'))}</span></span>
  ${trackOf(s)}<span class="g3-ps">${hot ? `<b>${words}</b>` : words}<small>seen ${u.last_seen ? esc(agoM(u.last_seen)) : 'never'}</small></span></li>`; }).join('')}</ul>
<p class="g3-empty" hidden>Nobody yet.</p>${people.length > SHOW ? foot(`The ${n(SHOW)} newest of ${n(people.length)}.`) : ''}`
    : `<p class="g3-none pad">Nobody signed up this ${word}.</p>`, { right: `<a class="g3-out" href="${link(token, '/people')}">Everyone</a>`, id: 'new', help: 'The track is the steps at the top, from Signed up to Paid. A shaded line is someone worth writing to today.' });

  // Where they came from: visits by the link tag they came with, else the site that sent them (the first outside site of each visit),
  // and the new accounts by theirs. Websites first, each on its own row; then the AI apps, whose people join without visiting.
  const visitSrc = db.prepare(`SELECT coalesce((SELECT 'via:' || via FROM page_view p2 WHERE p2.day=v.day AND p2.visitor=v.visitor AND p2.via != '' ORDER BY p2.id LIMIT 1),
      (SELECT ref FROM page_view p2 WHERE p2.day=v.day AND p2.visitor=v.visitor AND p2.ref != '' AND p2.ref NOT LIKE 'accounts.google.%' ORDER BY p2.id LIMIT 1), '') AS ref, count(*) AS c
    FROM (SELECT DISTINCT day, visitor FROM page_view WHERE day >= ? AND signed_in=0) v GROUP BY 1`).all(from);
  const src = {};
  const row = k => (src[k] ||= { k, visits: 0, hosts: {}, people: [] });
  for (const r of visitSrc) { const k = r.ref ? sourceName(r.ref) : DIRECT; row(k).visits += r.c; if (r.ref && !/^via:/.test(r.ref)) row(k).hosts[r.ref] = (row(k).hosts[r.ref] || 0) + r.c; }
  for (const u of people) row(sourceOf(u)).people.push(u);
  const isAi = r => / \(AI app\)$/.test(r.k);
  const srcRows = Object.values(src).sort((a, b) => b.people.length - a.people.length || b.visits - a.visits);
  const drill = r => {
    const used = r.people.filter(u => stepsOf(u)[0]).length, paying = r.people.filter(u => stepsOf(u)[3]).length, hosts = Object.entries(r.hosts).sort((a, b) => b[1] - a[1]);
    const hostLine = hosts.length > 1 ? `<p class="g3-none">Visits: ${esc(hosts.map(([h, c]) => `${h} ${c}`).join(', '))}.</p>` : '';
    if (!r.people.length) return `<p class="g3-none">Nobody signed up from ${esc(isAi(r) ? r.k.replace(/ \(AI app\)$/, '') : (r.k === DIRECT ? 'a direct visit' : r.k))} this ${word}.</p>${hostLine}`;
    return `<p class="g3-none"><b>${n(used)} used it, ${n(paying)} paying.</b></p><ul class="g3-drl">${r.people.map(u => `<li><a class="who" href="${link(token, '/people/' + u.id)}">${esc(u.email)}</a><span>${esc([firstPage(db, u), whereNow(db, u)].filter(Boolean).join(' · '))} · last seen ${u.last_seen ? esc(agoM(u.last_seen)) : 'never'}</span></li>`).join('')}</ul>${hostLine}`;
  };
  const sites = srcRows.filter(r => !isAi(r)), apps = srcRows.filter(isAi);
  const sources = card('Where they came from', icon('arrowUpRight'), `${sites.length ? rowBars(['Website', 'Visits', 'Accounts'], sites.map(r => ({ label: esc(r.k), ico: sourceLogo(r.k), n: [r.visits, zero(r.people.length)], drill: drill(r) })), apps.length ? {} : { total: { label: `All <small>${n(vals[2])} used it, ${n(vals[5])} paying</small>`, n: [vals[0], vals[1]] } }) : `<p class="g3-none pad">No visits this ${word}.</p>`}
${apps.length ? `<div class="g3-sep">AI apps <small>joined inside the app, without visiting</small></div>${rowBars(['App', '', 'Accounts'], apps.map(r => ({ label: esc(r.k.replace(/ \(AI app\)$/, '')), ico: sourceLogo(r.k), n: ['', zero(r.people.length)], bar: r.people.length, drill: drill(r) })), { total: { label: `All <small>${n(vals[2])} used it, ${n(vals[5])} paying</small>`, n: [vals[0], vals[1]] } })}` : ''}`,
    { help: 'Press a row to see who came from there. Left out: accounts.google.com and our own pages (people signing in, not finding us). Add ?via= and a name to a link you post (openlandscape.app/?via=li-dm) and it gets its own row: use one name per place you post.' });

  // Pages: the first page of each visit, by kind (ours), and the most viewed pages (PostHog)
  const firsts = db.prepare('SELECT (SELECT path FROM page_view p2 WHERE p2.day=v.day AND p2.visitor=v.visitor ORDER BY p2.id LIMIT 1) AS path FROM (SELECT DISTINCT day, visitor FROM page_view WHERE day >= ? AND signed_in=0) v').pluck().all(from);
  const land = {};
  for (const p of firsts) { const k = kindOf(p)[1], r = (land[k] ||= { visits: 0, accounts: 0, pages: {} }); r.visits++; if (!['Home page', 'Pricing'].includes(k)) r.pages[p] = (r.pages[p] || 0) + 1; }
  for (const u of people.filter(u => u.first_page && refOf(u) && !aiApp(u))) (land[kindOf(u.first_page)[1]] ||= { visits: 0, accounts: 0, pages: {} }).accounts++;
  const landRows = Object.entries(land).sort((a, b) => b[1].visits - a[1].visits);
  const KIND_ICON = { 'Home page': 'home', 'Disease pages': 'pill', 'Landscape pages': 'landscape', 'Company pages': 'table', 'Drug pages': 'pill', 'Target pages': 'search', Pricing: 'card' };
  const topLand = landRows[0];
  const landNote = topLand ? `${esc(topLand[0])} ${/s$/.test(topLand[0]) ? 'bring' : 'brings'} the most visits${topLand[1].visits ? `, and ${topLand[1].accounts ? `${n(topLand[1].accounts)} in ${n(topLand[1].visits)}` : 'none of them'} made an account` : ''}.` : `No visits this ${word}.`;
  const landList = landRows.length ? rowBars(['First page of a visit', 'Visits', 'Accounts'], landRows.map(([k, r]) => { const tops = Object.entries(r.pages).sort((a, b) => b[1] - a[1]);
    return { label: esc(k), ico: glyph(KIND_ICON[k] || 'search'), sub: tops.length ? esc(`${tops.slice(0, 3).map(([p, c]) => `${pageName(db, p)} ${c}`).join(', ')}${tops.length > 3 ? `, ${n(tops.length - 3)} more` : ''}`) : '', n: [r.visits, zero(r.accounts)] }; })) : '';
  const viewed = phHas(ph, 'viewed') ? (ph.viewed.length ? rowBars(['Page', 'Views', 'Time'], ph.viewed.map(v => ({ label: `<code>${esc(v.path)}</code>${v.dash ? ' <small>dashboard</small>' : ''}`, n: [v.c, v.secs == null ? '–' : mmss(v.secs)] }))) : `<p class="g3-none pad">No page views in PostHog this ${word}.</p>`)
    : (ph.off || ph.error ? phOff(ph) : `<p class="g3-off">${phMissing}</p>`);
  const pages = card('Pages', icon('landscape'), `${tabs('pages', [['land', 'First page'], ['viewed', `Most viewed ${PH_TAG}`]])}
${pane('pages', 'land', landList, true)}${pane('pages', 'viewed', viewed)}`, { help: `First page: the first page of each visit, by kind. ${landNote} Most viewed (PostHog): time is how long people stayed on the page, on average; signed-in pages show only their kind (/drugs/:id), and pages in the dashboard say so (its "/" is the app's first screen, not the Home page).` });

  // On the website (PostHog): how many people reached each step this period, then live now, one-page visits, angry clicks, recordings
  let site;
  if (ph.off || ph.error) site = phOff(ph);
  else {
    const P = ph.path, STEPS = ['Came to the website', 'Opened a data page', 'Saw Pricing', 'Pressed Choose Solo', 'Paid'];
    const STOPPED = ['', 'left without opening a data page', 'never looked at Pricing', 'saw Pricing and did not press Choose Solo', 'pressed Choose Solo and did not pay'];
    const pdrops = P ? P.map((v, i) => (i ? Math.max(0, P[i - 1] - v) : -1)) : [], pworst = P ? pdrops.indexOf(Math.max(...pdrops)) : -1;
    const fun = P ? `<ol class="g3-funnel">${STEPS.map((l, i) => { const hot = i === pworst && pdrops[i] > 0;
      return `<li${hot ? ' class="worst"' : ''}><span class="g3-fl">${l}</span><span class="g3-fb"><i style="width:${P[0] ? Math.max(P[i] ? 2 : 0, Math.round((100 * P[i]) / P[0])) : 0}%"></i></span><span class="g3-fn">${n(P[i])}</span>${i ? `<span class="g3-fd">${pdrops[i] ? (hot ? `<b>${n(pdrops[i])} of ${n(P[i - 1])} ${STOPPED[i]}</b>` : `${n(pdrops[i])} left`) : ''}</span>` : ''}</li>`; }).join('')}</ol>` : `<p class="g3-off">${phMissing}</p>`;
    const angry = ph.angry || [], angryAll = angry.reduce((a, r) => a + r.c, 0);
    // Who is live, by name: signed-in accounts our own server saw in the last 15 minutes (last_seen is written at most every 10).
    // Not from PostHog: in Europe it knows a signed-in person by account only after a yes to cookies.
    const liveWho = db.prepare("SELECT id, email, test FROM user WHERE last_seen >= datetime('now','-15 minutes') ORDER BY last_seen DESC LIMIT 10").all().filter(notAdmin)
      .map(u => `<a href="${link(token, '/people/' + u.id)}">${esc(u.email)}</a>`).join(', ');
    const fact = (k, v, tip = '') => `<div${tip ? ` title="${tip}"` : ''}><span class="k">${k}</span><span class="v">${v}</span></div>`;
    site = `${fun}<div class="g3-facts">
${fact('Live now', ph.live == null ? '–' : `<i class="g3-live"></i>${plural(ph.live, 'person', 'people')}${liveWho ? ` <small>Signed in: ${liveWho}</small>` : ''}`, 'People: seen by PostHog on a page in the last 5 minutes. Signed in: accounts active in the last 15 minutes (not you or test accounts); anyone else is a signed-out visitor')}
${fact('Left after one page', ph.onePage?.of ? `${Math.round((100 * ph.onePage.one) / ph.onePage.of)}% <small>${n(ph.onePage.one)} of ${plural(ph.onePage.of, 'visit')}</small>` : '–')}
${fact('Angry clicks', ph.angry ? `${n(angryAll)}${angry[0] ? ` <small>most on <code>${esc(angry[0].path)}</code></small>` : ''}` : '–', 'Several quick clicks on the same spot: something did not do what they expected')}
${fact('Recordings', ph.recordings == null ? '–' : `${n(ph.recordings)} <a href="${esc(links.replay)}" target="_blank" rel="noopener">Watch them in PostHog</a>`, 'Outside Europe, and in Europe after a yes to cookies')}</div>
`;
  }
  const siteCard = card('On the website', icon('eye'), site, { right: links ? outLink('PostHog', links.web) : '', cls: 'g3-site',
    help: 'From PostHog. How many people reached each step, not one person\'s path. A data page: a landscape, drug, company, disease or target page, or a search in the dashboard. In Europe, before a yes to cookies, a visitor is not linked to their account, so the last two steps can count fewer. Angry clicks: several quick clicks on one spot.' });

  // Where they click (PostHog): the most clicked things on Pricing and Home. The heatmap itself is only in PostHog (no API reads it).
  const clickList = list => (list.length ? `<ol class="g4-clicks">${list.map(c => `<li><span>${c.text ? esc(c.text) : '<span class="g3-z">No words (an icon, or a signed-in click)</span>'}</span><b>${n(c.c)}</b></li>`).join('')}</ol>` : `<p class="g3-none">No clicks recorded here this ${word}.</p>`);
  const heat = card('Where they click', icon('eye'), phHas(ph, 'clicks') ? `${tabs('heat', [['pricing', 'Pricing'], ['home', 'Home page']])}
${pane('heat', 'pricing', `<div class="g4-heat"><h3 class="g3-h">Most clicked</h3>${clickList(ph.clicks['/pricing'])}</div>`, true)}${pane('heat', 'home', `<div class="g4-heat"><h3 class="g3-h">Most clicked</h3>${clickList(ph.clicks['/'])}</div>`)}
` : ph.off || ph.error ? phOff(ph) : `<p class="g3-off">${phMissing}</p>`, { right: links ? outLink('Heatmaps', links.heatmaps) : '', cls: 'g4-heatcard', help: `This ${word}, from PostHog. Home page: the website's, not the dashboard's first screen. The heatmap, with the spots over the real page, is in PostHog: Heatmaps, top right.` });

  // Countries: visits, and sign-ups placed by the address they signed up from
  const cv = db.prepare("SELECT coalesce(nullif(country,''),'') AS c, count(DISTINCT day || visitor) AS v FROM page_view WHERE day >= ? AND signed_in=0 GROUP BY 1 ORDER BY v DESC").all(from);
  const cs = people.reduce((a, u) => { const c = u.signup_ip ? country(String(u.signup_ip).replace(/\/\d+$/, '')) : ''; a[c] = (a[c] || 0) + 1; return a; }, {});
  const cmap = {};
  for (const r of cv) (cmap[r.c] ||= { v: 0, s: 0 }).v += r.v;
  for (const [c, k] of Object.entries(cs)) (cmap[c] ||= { v: 0, s: 0 }).s += k;
  const named = Object.entries(cmap).filter(([c]) => c).sort((a, b) => b[1].v - a[1].v || b[1].s - a[1].s), topC = named.slice(0, 6), otherC = named.slice(6);
  const cRows = [...topC.map(([c, r]) => ({ label: esc(countryName(c)), ico: `<span class="g3-flag">${flag(c)}</span>`, n: [r.v, zero(r.s)] })),
    ...(otherC.length ? [{ label: `${n(otherC.length)} more`, sub: esc(otherC.map(([c]) => countryName(c)).join(', ')), ico: '<span class="g3-flag">🌐</span>', n: [otherC.reduce((a, [, r]) => a + r.v, 0), zero(otherC.reduce((a, [, r]) => a + r.s, 0))] }] : []),
    ...(cmap[''] ? [{ label: 'Not known', ico: glyph('info'), n: [cmap[''].v, zero(cmap[''].s)] }] : [])];
  const bestC = Object.entries(cs).filter(([c]) => c).sort((a, b) => b[1] - a[1])[0];
  const countries = card('Countries', icon('globe'), `${cRows.length ? rowBars(['Country', 'Visits', 'Sign-ups'], cRows) : `<p class="g3-none pad">No visits this ${word}.</p>`}
`, { help: `${bestC ? `Most sign-ups: ${countryName(bestC[0])} (${n(bestC[1])} of ${n(people.length)}).` : 'No sign-up with a known country yet.'} Sign-ups are placed by the address they signed up from.` });

  // Devices: phone or computer (ours), browsers (PostHog)
  const devices = db.prepare("SELECT device AS d, count(DISTINCT day || visitor) AS v FROM page_view WHERE day >= ? AND signed_in=0 GROUP BY 1 ORDER BY v DESC").all(from);
  const phone = devices.find(r => r.d === 'phone')?.v || 0, allDev = devices.reduce((a, r) => a + r.v, 0), comp = allDev - phone;
  const phoneIcon = '<span class="g3-glyph"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M11 18.5h2"/></svg></span>';
  const pct = v => Math.round((100 * v) / Math.max(1, allDev));
  const browsers = phHas(ph, 'browsers') ? (ph.browsers.length ? rowBars(['Browser', 'Visits', ''], ph.browsers.map(b => ({ label: esc(b.name), n: [b.c, ''] }))) : `<p class="g3-none pad">No visits in PostHog this ${word}.</p>`) : ph.off || ph.error ? phOff(ph) : `<p class="g3-off">${phMissing}</p>`;
  const devCard = card('Devices', icon('monitor'), `${allDev ? `<div class="g3-split">${comp ? `<span style="flex:${comp}"><b>${pct(comp)}%</b> computer</span>` : ''}${phone ? `<span style="flex:${phone}"><b>${pct(phone)}%</b>${comp ? '' : ' phone'}</span>` : ''}</div>` : ''}
${devices.length ? rowBars(['Device', 'Visits', ''], devices.map(r => ({ label: esc((r.d || 'not known').replace(/^./, c => c.toUpperCase())), ico: r.d === 'phone' ? phoneIcon : glyph('monitor'), n: [r.v, ''] }))) : `<p class="g3-none pad">No visits this ${word}.</p>`}
<div class="g3-sep">Browser ${PH_TAG}</div>${browsers}
`, { help: `${allDev ? `${n(phone)} of ${plural(allDev, 'visit')} from phones. ` : ''}Browsers come from PostHog. Which device people sign up on is not recorded yet.` });

  // Emails and what came of them: last 14 days, by day and kind
  const sent = db.prepare(`SELECT m.user_id, m.kind, m.sent_at, u.email FROM (SELECT user_id, kind, sent_at FROM mail_log WHERE sent_at >= date('now','-13 days')
      UNION ALL SELECT user_id, 'monday', sent_at FROM digest_log WHERE sent_at >= date('now','-13 days')) m JOIN user u ON u.id=m.user_id WHERE m.kind NOT IN ('talk','admin') ORDER BY m.sent_at DESC`).all();
  // Came back: did something between an hour and 2 days after the email went out, or was seen on one of the two days after it
  // (seen_day, kept since 23 Nov 2026; before, only the latest time someone was seen was known, so anyone who had come again
  // since read as not having come back).
  const cameBack = db.prepare(`SELECT 1 FROM usage x WHERE x.user_id=? AND x.at > datetime(?, '+1 hour') AND x.at <= datetime(?, '+2 days') AND x.kind NOT IN ('drugs_alert','drugs_stopped')
      UNION SELECT 1 FROM seen_day s WHERE s.user_id=? AND s.day > date(?) AND s.day <= date(?, '+2 days')
      UNION SELECT 1 FROM user u WHERE u.id=? AND u.last_seen > datetime(?, '+1 hour') AND u.last_seen <= datetime(?, '+2 days') LIMIT 1`).pluck();
  const groups = {};
  for (const m of sent) ((groups[day(m.sent_at)] ||= {})[m.kind] ||= []).push(m);
  const mails = Object.entries(groups).sort((a, b) => b[0].localeCompare(a[0])).flatMap(([d, kinds]) => Object.entries(kinds).map(([k, list]) => {
    const back = list.filter(m => cameBack.get(m.user_id, m.sent_at, m.sent_at, m.user_id, m.sent_at, m.sent_at, m.user_id, m.sent_at, m.sent_at));
    const early = hoursSince(list[list.length - 1].sent_at) < 48;
    const result = back.length ? `<span class="g3-ok">${n(back.length)} of ${n(list.length)} came back</span> ${back.slice(0, 3).map(m => `<a class="who" href="${link(token, '/people/' + m.user_id)}">${esc(m.email)}</a>`).join(', ')}${back.length > 3 ? ', …' : ''}`
      : early ? '<span class="g3-z">too early to tell</span>' : `<span class="g3-z">nobody came back (0 of ${n(list.length)})</span>`;
    return `<li><span class="g3-md">${esc(shortDay(d))}</span><span class="g3-mk">${esc(MAIL[k] || k)}<small>${esc(MAIL_TO[k] || '')}</small></span><span class="g3-mn">${n(list.length)} sent</span><span class="g3-mb">${result}</span></li>`;
  }));
  const off = db.prepare('SELECT sum(coalesce(digest_off,0)) AS monday, sum(coalesce(news_off,0)) AS news, count(*) AS all_ FROM user').get();
  const emails = card('Emails and what came of them', icon('chat'), `${mails.length ? `<ul class="g3-mail">${mails.join('')}</ul>` : '<p class="g3-none pad">No emails sent in the last 14 days.</p>'}
`, { right: '<span class="g3-rt">Last 14 days</span>',
    help: `Came back: on ${BRAND} again (the website or their AI app) within 2 days of the email, from an hour after it went out. ${off.monday || off.news ? `Turned off: Monday email ${n(off.monday)}, big news ${n(off.news)}, of ${plural(off.all_, 'account')}.` : `Nobody has turned emails off (of ${plural(off.all_, 'account')}).`}` });

  const body = `<div class="g3-top">${head('Growth', `${esc(dShort(from))} to ${esc(dShort(t))}, next to the ${word} before`)}
<nav class="days" aria-label="Time"><a href="${link(token, '/growth')}"${days === 7 ? ' aria-current="page"' : ''}>This week</a><a href="${link(token, '/growth', { days: 30 })}"${days === 30 ? ' aria-current="page"' : ''}>This month</a></nav></div>
${hero}
${act}
${trend}
${newBox}
<div class="g3-grid">
${sources}
${googleSearch(db, days, word)}
${pages}
${siteCard}
${heat}
${countries}
${devCard}
</div>
${emails}`;
  return shell(db, 'Growth', '/growth', body, token, 'g3');
}

// ---------- Interest: what do people come looking for, and what are we missing? (replaces Usage) ----------
// Signed-in people only (usage rows), without the admins' own accounts. Every bar row opens to show who.
const AI_ASKED = { landscape: 'Looked at a landscape', search: 'Searched', drug: 'Looked up a drug', changes: 'Asked what changed', catalysts: 'Asked for dates coming up',
  who_runs_trials: 'Asked who runs trials', trials: 'Looked up trials' };
const aiArgs = d => { try { return JSON.parse(String(d).slice(String(d).indexOf(' ') + 1) || '{}'); } catch { return {}; } };
const cap1 = s => String(s || '').replace(/^./, c => c.toUpperCase());
// A bar list whose rows open: [label, value, note, people: [{ id, email, plan words, what }]].
function drillBars(token, list, empty) {
  if (!list.length) return nothing(empty);
  const max = Math.max(1, ...list.map(r => r[1]));
  return `<div class="bars drills">${list.map(([label, v, noteText, people]) => `<details class="bd"><summary class="b"><span class="l" title="${esc(label)}">${esc(label)}</span><span class="t"><i style="width:${Math.max(1, Math.round((100 * v) / max))}%"></i></span><span class="v">${n(v)}${noteText ? ` <small>${esc(noteText)}</small>` : ''}${icon('chevron', 16, 'bchev')}</span></summary>
<ul class="drl">${people.length ? people.map(p => `<li><a class="who" href="${link(token, '/people/' + p.id)}">${esc(p.email)}</a><span class="dp">${esc(p.plan)}</span><span class="dw">${esc(p.what)}</span></li>`).join('') : '<li><span class="dw">No names: these were page visits, which are counted without saying who.</span></li>'}</ul></details>`).join('')}</div>`;
}
const timesLast = (c, last) => `${c === 1 ? 'once' : `${n(c)} times`}, last ${shortDay(last).replace('Today', 'today')}`;
function interest(db, { token, query }) {
  const days = +query.days === 30 ? 30 : 7, word = days === 7 ? 'week' : 'month', from = addDays(isoDay(), -(days - 1));   // the same UTC days as Growth
  const admins = adminSet();
  const rows = db.prepare(`SELECT x.kind, x.detail, x.intent, x.at, u.id, u.email, u.plan, u.solo_until, u.founding FROM usage x JOIN user u ON u.id=x.user_id
    WHERE date(x.at) >= ? AND coalesce(u.test,0)=0 ORDER BY x.at`).all(from).filter(r => !admins.has(String(r.email).toLowerCase()));
  const plan = r => planWords(r);
  // rows of one kind grouped by a key: { key: { label, count, people: { id: { email, plan, c, last } } } }
  const group = (list, keyOf, labelOf = keyOf) => {
    const g = {};
    for (const r of list) {
      const k = keyOf(r); if (!k) continue;
      const e = (g[k] ||= { label: labelOf(r), count: 0, people: {} }); e.count++;
      const p = (e.people[r.id] ||= { id: r.id, email: r.email, plan: plan(r), c: 0, last: r.at }); p.c++; p.last = r.at;
    }
    return Object.values(g).map(e => ({ ...e, who: Object.values(e.people) })).sort((a, b) => b.who.length - a.who.length || b.count - a.count);
  };
  const ppl = (n1) => (n1 === 1 ? 'person' : 'people');

  // Searched and found nothing: the to-do list for the data
  const misses = group(rows.filter(r => r.kind === 'search_none'), r => String(r.detail || '').trim().toLowerCase(), r => String(r.detail || '').trim()).slice(0, 30);
  const nearest = q => { try { return suggest(q, { per: 2 }).groups.slice(0, 2).flatMap(g => g.items.slice(0, 1).map(i => `${i.label} (${g.kind})`)); } catch { return []; } };
  const missTable = misses.length ? `<div class="tw"><table class="cards nonet"><tr><th>They typed</th><th>Kind</th><th>Why nothing came up</th><th>Who</th><th class="n">Times</th></tr>${misses.map(m => { const near = nearest(m.label);
    return `<tr><td><b class="nw">${esc(m.label)}</b></td><td><span class="pill nw" title="Sorting each miss into a name we lack, a search problem or a drug we do not have needs the name-matching work">not sorted yet</span></td>
<td>${near.length ? `Search now suggests ${esc(near.join(', '))}.` : 'Nothing close in our names.'}</td><td>${m.who.map(p => `<a class="who" href="${link(token, '/people/' + p.id)}">${esc(p.email)}</a>`).join(', ')}</td><td class="n">${n(m.count)}</td></tr>`; }).join('')}</table></div>` : nothing(`No search came up empty this ${word}.`);

  // Most active people
  const byPerson = {};
  for (const r of rows) (byPerson[r.id] ||= { ...r, acts: [], seen: 0 }).acts.push(r);
  // Different drugs each account saw for the first time in these days, in lists, pages, landscapes, downloads and AI answers
  // (drug_seen). Someone who only reads disease, company, target or drug pages has nothing else recorded.
  const seenRows = db.prepare(`SELECT u.id, u.email, u.plan, u.solo_until, u.founding, u.test, count(*) AS seen FROM drug_seen s JOIN user u ON u.id=s.user_id WHERE s.first_day >= ? GROUP BY u.id`).all(from).filter(notAdmin);
  for (const r of seenRows) (byPerson[r.id] ||= { ...r, acts: [] }).seen = r.seen;
  const active = Object.values(byPerson).map(p => {
    const k = kind => p.acts.filter(a => a.kind === kind);
    const ai = k('mcp').filter(a => !/^(whoami|show)\b/.test(a.detail || '')), lands = [...new Set([...k('landscape').map(a => cap1(a.detail)), ...ai.filter(a => /^landscape /.test(a.detail)).map(a => cap1(aiArgs(a.detail).area || aiArgs(a.detail).query))].filter(Boolean))];
    const parts = [ai.length ? plural(ai.length, 'AI question') : '', k('search').length ? plural(k('search').length, 'search', 'searches') : '',
      lands.length ? `${plural(lands.length, 'landscape')}: ${lands.slice(0, 3).join(', ')}${lands.length > 3 ? ', …' : ''}` : '', k('csv').length ? `downloaded ${plural(k('csv').length, 'CSV')}` : '',
      k('follow').length ? `followed ${plural(k('follow').length, 'thing')}` : '', k('checkout').length ? 'opened checkout' : '',
      k('page').length ? `read ${plural(k('page').length, 'page')}` : '', p.seen ? `saw ${plural(p.seen, 'new drug')} in lists and pages${k('drugs_stopped').length ? ', stopped by the allowance' : ''}` : ''].filter(Boolean);
    return { p, score: ai.length + k('search').length + k('landscape').length + k('csv').length * 3 + k('follow').length * 2 + k('page').length + p.seen / 20, parts };
  }).filter(a => a.parts.length).sort((a, b) => b.score - a.score).slice(0, 10);
  const activeTable = active.length ? `<div class="tw"><table class="cards"><tr><th>Who</th><th>What they did this ${word}</th><th>Plan</th></tr>${active.map(({ p, parts }) => `<tr><td><a class="who" href="${link(token, '/people/' + p.id)}">${esc(p.email)}</a></td><td>${esc(cap1(parts.join(', ')))}</td><td><span class="muted nw">${esc(planWords(p))}</span></td></tr>`).join('')}</table></div>` : nothing(`Nobody signed in did anything this ${word}.`);

  // Landscapes opened (on the website, or through an AI app)
  const landRows = rows.filter(r => r.kind === 'landscape' || (r.kind === 'mcp' && /^landscape /.test(r.detail || '')));
  const lands = group(landRows, r => String(r.kind === 'landscape' ? r.detail : aiArgs(r.detail).area || aiArgs(r.detail).query || '').trim().toLowerCase(), r => cap1(String(r.kind === 'landscape' ? r.detail : aiArgs(r.detail).area || aiArgs(r.detail).query || '').trim())).slice(0, 15);
  // Drugs looked at on purpose: a drug page opened by someone signed in (counted without names), or an AI app looking one up
  const drugName = {}, nameOf = q => (drugName[q] ??= (() => { try { const d = drug(q); return d ? `${d.name}${d.company ? ' · ' + d.company : ''}` : q; } catch { return q; } })());
  const aiDrugs = group(rows.filter(r => r.kind === 'mcp' && /^drug /.test(r.detail || '')), r => nameOf(String(aiArgs(r.detail).name || '').trim()), r => nameOf(String(aiArgs(r.detail).name || '').trim()));
  const pageDrugs = db.prepare("SELECT path, count(DISTINCT day || visitor) AS c FROM page_view WHERE signed_in=1 AND path LIKE '/drugs/%' AND day >= ? GROUP BY path").all(from);
  const drugs = {};
  for (const d of aiDrugs) drugs[d.label] = { label: d.label, ai: d.count, pages: 0, who: d.who };
  for (const p of pageDrugs) { const l = nameOf(decodeURIComponent(p.path.slice(7))); (drugs[l] ||= { label: l, ai: 0, pages: 0, who: [] }).pages += p.c; }
  const drugList = Object.values(drugs).sort((a, b) => b.ai + b.pages - (a.ai + a.pages)).slice(0, 15);
  // Disease, company, target and landscape pages opened signed in (usage 'page'), by person
  const pagesRead = group(rows.filter(r => r.kind === 'page' && !/^\/drugs\//.test(r.detail || '')), r => r.detail, r => pageLabel(db, r.detail)).slice(0, 15);
  // Searches that found something
  const searches = group(rows.filter(r => r.kind === 'search'), r => String(r.detail || '').trim().toLowerCase(), r => String(r.detail || '').trim()).slice(0, 15);
  // What AI apps asked, in words
  const asked = group(rows.filter(r => r.kind === 'mcp'), r => AI_ASKED[String(r.detail || '').split(' ')[0]] || '', r => AI_ASKED[String(r.detail || '').split(' ')[0]]);
  const apps = Object.entries(db.prepare('SELECT c.info, count(DISTINCT t.user_id) AS people FROM oauth_token t LEFT JOIN oauth_client c ON c.client_id=t.client_id GROUP BY t.client_id').all()
    .reduce((a, r) => { const k = clientName(r.info); a[k] = (a[k] || 0) + r.people; return a; }, {})).sort((a, b) => b[1] - a[1]);
  // Why they asked: what the AI app said the person wanted, newest first (user_intent; not sent by ChatGPT yet).
  const intents = rows.filter(r => r.kind === 'mcp' && r.intent).reverse();
  const intentTable = table(['Why they asked', 'Looked up', 'Who', 'When'], intents.slice(0, 30).map(r => [esc(r.intent), esc(AI_ASKED[String(r.detail || '').split(' ')[0]] || String(r.detail || '').split(' ')[0]),
    `<a class="who" href="${link(token, '/people/' + r.id)}">${esc(r.email)}</a>`, `<span class="muted nw">${esc(shortDay(r.at))}</span>`]), `No AI app said why this ${word}.`);
  const listNote = `Drug pages count visits by signed-in people, without names. An AI app looking a drug up is counted by person. Drugs shown inside a list (a disease, company or target page, a landscape) are not here: ${seenRows.length ? `${plural(seenRows.reduce((x, r) => x + r.seen, 0), 'drug')} were shown that way to ${plural(seenRows.length, 'person', 'people')} this ${word}, named under Most active people` : `none were shown that way this ${word}`}.`;
  const whoLines = (list, what) => list.who.map(p => ({ id: p.id, email: p.email, plan: p.plan, what: what(p) }));

  const body = `${head('Interest', `What people come looking for, and what we do not have yet. Signed-in people, this ${word}.`)}
<nav class="days" aria-label="Time"><a href="${link(token, '/interest')}"${days === 7 ? ' aria-current="page"' : ''}>This week</a><a href="${link(token, '/interest', { days: 30 })}"${days === 30 ? ' aria-current="page"' : ''}>This month</a></nav>
${box('Searched and found nothing', 'search', `<p class="boxnote">The to-do list for the data. Sorting each miss into a name we lack, a search problem or a drug we do not have is not built yet; the nearest names search suggests today are shown instead.</p>${missTable}`, { count: misses.length })}
${box('Most active people', 'user', activeTable, { more: `<span class="more">This ${word}</span>` })}
<div class="duo">
${box('Landscapes opened', 'landscape', drillBars(token, lands.map(l => [l.label, l.who.length, ppl(l.who.length), whoLines(l, p => `opened ${timesLast(p.c, p.last)}`)]), `No landscape opened this ${word}.`))}
${box('Drugs looked at', 'pill', drillBars(token, drugList.map(d => [d.label, d.ai + d.pages, [d.pages ? plural(d.pages, 'page') : '', d.ai ? `${n(d.ai)} AI` : ''].filter(Boolean).join(', '), d.who.map(p => ({ id: p.id, email: p.email, plan: p.plan, what: `asked about it in an AI app, ${timesLast(p.c, p.last)}` }))]), `No drug looked at this ${word}.`) + `<p class="boxnote under">${listNote}</p>`, { cls: 'vwide' })}
</div>
${box('Pages opened', 'landscape', drillBars(token, pagesRead.map(l => [l.label, l.who.length, ppl(l.who.length), whoLines(l, p => `opened ${timesLast(p.c, p.last)}`)]), `No disease, company, target or landscape page opened signed in this ${word}.`) + '<p class="boxnote under">Disease, company, target and landscape pages opened by people signed in, counted once a day per person. Kept since 23 Nov 2026.</p>')}
<div class="duo">
${box('Searches that found something', 'search', drillBars(token, searches.map(s => [s.label, s.who.length, ppl(s.who.length), whoLines(s, p => `searched it ${timesLast(p.c, p.last)}`)]), `No searches this ${word}.`))}
${box('What AI apps asked', 'plug', `<p class="boxnote">Connected: ${apps.length ? esc(apps.map(([k, c]) => `${k} ${plural(c, 'person', 'people')}`).join(', ')) : 'no AI app yet'}.</p>${drillBars(token, asked.map(a => [a.label, a.count, a.count === 1 ? 'time' : 'times', whoLines(a, p => timesLast(p.c, p.last))]), `No AI questions this ${word}.`)}`)}
</div>
${box('Why they asked', 'chat', `${intentTable}<p class="boxnote under">In the AI app's own words, sent with each lookup. Claude, Copilot and other apps send it; ChatGPT does not yet, while its app is in review.</p>`, { count: intents.length })}`;
  return shell(db, 'Interest', '/interest', body, token);
}

// ---------- Health: is anything broken? (replaces Emails and System) ----------
const size = b => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : (b / 1e6).toFixed(0) + ' MB');
const at = s => `${dayWords(s)} at ${String(s).slice(11, 16)}`;                                                                    // today at 03:10
// What each email is, in words (Health, Growth).
const MAIL_WHAT = { hello: 'a short note a few minutes after someone signs up', welcome: 'sent once to each account, after their first landscape',
  monday: 'what changed in the landscapes they follow (Solo)', news: 'a major change, to Free accounts', upgrade: 'after someone pays for Solo',
  talk: 'a Talk to us message, to us', admin: 'a note to us',
  checkin_used: 'from Lush, a day after sign-up: did it find what you needed?', checkin_quiet: 'from Lush, 3 days after a sign-up that did nothing: did it work?',
  checkin_limit: 'from Lush, after the free limit: Solo free for 14 days and a call' };
// Each source the hourly job checks: the meta key of its last check, its words, the step that updates it, and how old it may get
// in hours. ClinicalTrials.gov and SEC are checked every hour; FDA, EMA and CTIS once a day (deploy/hourly.sh), so they get a day and some.
const CURRENT = [['ctgov_checked_at', 'ClinicalTrials.gov', 'fetch', 3], ['decisions_checked_fda', 'FDA decisions', 'fda', 30], ['decisions_checked_fda_crl', 'FDA rejection letters', 'fda', 30],
  ['decisions_checked_ema', 'EMA decisions', 'ema', 30], ['decisions_checked_sec', 'SEC decisions', 'sec', 3], ['ctis_checked', 'EU trials (CTIS)', 'ctis', 30]];
// What to do when a check is red, in words. Most fix themselves: the job tries again every hour.
const WAIT = 'Nothing yet. It tries again every hour. Still red tomorrow? Ask Claude to look at the server.';
const agoM = s => { if (!s) return ''; const m = Math.floor(hoursSince(s) * 60); return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : ago(s); };
const STEP_ORDER = ['fetch', 'load', 'compare', 'fda', 'ema', 'sec', 'news', 'ctis'];
const stepOrder = list => [...list].sort((a, b) => ((STEP_ORDER.indexOf(a.name) + 99) % 99) - ((STEP_ORDER.indexOf(b.name) + 99) % 99));
const ageWords = s => { const h = hoursSince(s); return h < 1 ? 'under an hour' : h < 48 ? `${Math.floor(h)} h` : `${Math.floor(h / 24)} days`; };
// The disk, the database and the backups next to it (deploy/hourly.sh keeps 7, one a weekday).
function diskInfo() {
  let dbSize = 0, disk = null, backups = [];
  try { dbSize = statSync(DB_PATH).size + (() => { try { return statSync(DB_PATH + '-wal').size; } catch { return 0; } })(); } catch { /* no file */ }
  try { const s = statfsSync(dirname(DB_PATH)); disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { /* not supported */ }
  try { backups = readdirSync(dirname(DB_PATH)).filter(f => /^backup-.*\.db$/.test(f)).map(f => { const s = statSync(join(dirname(DB_PATH), f)); return [f, s.size, s.mtime.toISOString().slice(0, 19).replace('T', ' ')]; }).sort((a, b) => b[2].localeCompare(a[2])); } catch { /* none */ }
  return { dbSize, disk, backups };
}
// One row per thing that can break: { key, k, state: ok | bad | neutral, status, detail, fix, todo (red rows: what to do) }. Also used for the sidebar dot.
function healthChecks(db) {
  const meta = Object.fromEntries(db.prepare('SELECT k, v FROM meta').all().map(r => [r.k, r.v]));
  const runs = stepOrder(lastRuns(db)), failing = runs.filter(r => !r.ok), label = r => JOB_LABEL[r.name] || r.name;
  const week = db.prepare("SELECT count(*) AS runs, coalesce(sum(ok=0),0) AS failed FROM job_run WHERE started_at >= datetime('now','-7 days')").get();
  const since = db.prepare('SELECT min(finished_at) FROM job_run WHERE name=? AND ok=0 AND id > coalesce((SELECT max(id) FROM job_run WHERE name=? AND ok=1), 0)').pluck();
  const newestRun = runs.map(r => r.finished_at).sort().pop();
  const out = [];
  out.push(!runs.length ? { key: 'job', k: 'Data update', state: 'neutral', status: 'No runs recorded', detail: 'The hourly job records each step once it runs on the server.', fix: '#steps' }
    : failing.length ? { key: 'job', k: 'Data update', state: 'bad', status: failing.length === 1 ? `${label(failing[0])} failing` : `${failing.length} steps failing`,
      detail: failing.length === 1 ? `Failing since ${dTime(since.get(failing[0].name, failing[0].name))} UTC (exit code ${failing[0].code}). It tries again every hour, and you got an email. ${runs.length > 1 ? `The other ${plural(runs.length - 1, 'step')} work.` : ''}`
        : `${failing.map(label).join(', ')}. Each tries again every hour, and you got an email for each.`, fix: '#steps', todo: WAIT }
      : { key: 'job', k: 'Data update', state: 'ok', status: 'Working',
        detail: `${week.failed ? `All ${plural(runs.length, 'step')} work now; ${plural(week.failed, 'run')} failed earlier this week.` : `All ${plural(runs.length, 'step')} worked every time this week.`} Last run ${agoM(newestRun)}.`, fix: '#steps' });
  // Current: each source checked within its time, and its step not failing (a failing step turns this red too).
  const failingNames = new Set(failing.map(r => r.name));
  const known = CURRENT.filter(([k]) => meta[k]);
  const old = known.filter(([k, , step, hours]) => failingNames.has(step) || hoursSince(meta[k]) > hours);
  const decisions = known.filter(([k]) => /^decisions/.test(k)).map(([k]) => meta[k]).sort();
  out.push(!known.length ? { key: 'current', k: 'Data is current', state: 'neutral', status: 'Not recorded', detail: 'No source check recorded yet.', fix: '#sources' }
    : old.length ? { key: 'current', k: 'Data is current', state: 'bad', status: old.length === 1 ? `${old[0][1]} ${ageWords(meta[old[0][0]])} old` : `${plural(old.length, 'source')} out of date`,
      detail: `${old.map(([k, l, step]) => `${l}: last checked ${agoM(meta[k])}${failingNames.has(step) ? ', its step is failing' : ''}`).join('. ')}.${old.length < known.length ? ' Everything else is current.' : ''}`, fix: '#sources', todo: WAIT }
      : { key: 'current', k: 'Data is current', state: 'ok', status: 'Up to date',
        detail: `ClinicalTrials.gov ${meta.trials_loaded_at ? `loaded ${agoM(meta.trials_loaded_at)}` : `checked ${agoM(meta.ctgov_checked_at)}`}.${decisions.length ? ` SEC checked every hour, FDA and EMA once a day.` : ''}`, fix: '#sources' });
  const sent = db.prepare("SELECT (SELECT count(*) FROM mail_log WHERE sent_at >= datetime('now','-7 days')) + (SELECT count(*) FROM digest_log WHERE sent_at >= date('now','-6 days'))").pluck().get();
  const fails = db.prepare("SELECT * FROM mail_fail WHERE at >= datetime('now','-7 days') ORDER BY id DESC").all();
  const f0 = fails[0];
  out.push(fails.length ? { key: 'mail', k: 'Emails', state: 'bad', status: fails.length === 1 ? '1 email did not send' : `${n(fails.length)} emails did not send`,
    detail: `${MAIL[f0.kind] || f0.kind} to ${f0.email || 'someone'}, ${at(f0.at)}. The email service said: "${String(f0.error || '').replace(/^Email failed: /, '').slice(0, 120)}".${fails.length > 1 ? ` And ${plural(fails.length - 1, 'more')}.` : ''}`, fix: '#mail',
    todo: fails.length > 2 ? 'Several failed, so the email service (Resend) may be down or out of its monthly allowance. Ask Claude to check it.' : 'Usually nothing: most are a mistyped address. If it was someone who pays, write to them yourself.' }
    : { key: 'mail', k: 'Emails', state: 'ok', status: sent ? 'Sending' : 'Nothing sent', detail: `${plural(sent, 'email')} sent this week, none failed. Bounces are not tracked yet.`, fix: '#mail' });
  const { dbSize, disk, backups } = diskInfo();
  out.push(!disk ? { key: 'disk', k: 'Disk', state: 'neutral', status: 'Not known', detail: 'This computer does not say how much room is left.', fix: '#disk' }
    : disk.free < 2e9 ? { key: 'disk', k: 'Disk', state: 'bad', status: 'Almost full', detail: `${size(disk.free)} free of ${size(disk.total)}. The database is ${size(dbSize)}. Under 2 GB, updates and backups can fail.`, fix: '#disk', todo: 'Ask Claude to clear old files on the server this week.' }
      : { key: 'disk', k: 'Disk', state: 'ok', status: 'Plenty of room', detail: `${size(disk.free)} free of ${size(disk.total)}. The database is ${size(dbSize)}.`, fix: '#disk' });
  // The hourly job backs up just before each ClinicalTrials.gov reload, so none on weekends or US holidays.
  // Late = a reload finished more than an hour after the newest backup (it ran without one).
  const newest = backups[0]?.[2], loaded = meta.trials_loaded_at;
  const missed = newest && (loaded ? hoursSince(newest) - hoursSince(loaded) > 1 : hoursSince(newest) > 36);
  out.push(!newest ? { key: 'backups', k: 'Backups', state: 'bad', status: 'None found', detail: 'No backup next to the database. The hourly job makes one before each ClinicalTrials.gov reload.', fix: '#disk', todo: 'Ask Claude to check the hourly job. Hetzner\'s own daily backups of the whole server still run.' }
    : missed ? { key: 'backups', k: 'Backups', state: 'bad', status: 'Last reload had none', detail: loaded ? `Newest ${at(newest)}, but ClinicalTrials.gov was reloaded ${agoM(loaded)} without one.` : `Newest ${at(newest)}, and no reload is recorded.`, fix: '#disk', todo: 'Ask Claude to check the hourly job. Hetzner\'s own daily backups of the whole server still run.' }
      : { key: 'backups', k: 'Backups', state: 'ok', status: 'Up to date', detail: `Newest ${at(newest)}, made before the last ClinicalTrials.gov reload. One is made before each reload, so none on weekends or US holidays. ${n(backups.length)} kept.`, fix: '#disk' });
  const bots = db.prepare("SELECT count(DISTINCT ip) FROM visitor_day WHERE day >= date('now','-6 days') AND stopped > 0").pluck().get();
  out.push({ key: 'bots', k: 'Bots and scrapers', state: 'neutral', status: bots ? `${plural(bots, 'computer')} stopped` : 'None stopped',
    detail: bots ? 'Stopped by the page limit this week. Nothing to do.' : 'No computer hit the page limit this week.', fix: '#bots' });
  return out;
}
const dotHtml = (state, title = '') => `<i class="hdot ${state}"${title ? ` title="${title}" role="img" aria-label="${title}"` : ''}></i>`;
const fold = (title, ic, summary, inner, { open = false, id = '' } = {}) => `<details class="box fold"${open ? ' open' : ''}${id ? ` id="${id}"` : ''}><summary class="boxhead">${ic ? icon(ic) : ''}<h2>${title}</h2><span class="fsum">${summary}</span>${icon('chevron', 16, 'fchev')}</summary>${inner}</details>`;
async function health(db, { token }) {
  const checks = healthChecks(db), bad = checks.filter(c => c.state === 'bad'), by = Object.fromEntries(checks.map(c => [c.key, c]));
  const newestRun = db.prepare('SELECT max(finished_at) FROM job_run').pluck().get();
  const verdict = `<div class="verdict ${bad.length ? 'bad' : 'ok'}">${dotHtml(bad.length ? 'bad' : 'ok')}<div><b>${bad.length ? `${bad.length === 1 ? '1 thing needs' : `${bad.length} things need`} a look` : 'Everything is working'}</b>
<span>${bad.length ? esc(bad.map(c => `${c.k}: ${/^[A-Z][a-z]+\b/.test(c.status) ? c.status[0].toLowerCase() + c.status.slice(1) : c.status}`).join('. ')) + '.'
  + (bad.every(c => c.todo === WAIT) ? ' Nothing to do yet: it tries again every hour.' : ` What to do is on the red ${bad.length === 1 ? 'row' : 'rows'} below.`) : `${newestRun ? `Data update last ran ${esc(agoM(newestRun))}. ` : ''}When a data update step breaks you also get an email.`}</span></div></div>`;
  const list = `<ul class="checks">${checks.map(c => `<li class="${c.state}">${dotHtml(c.state)}<span class="ck">${esc(c.k)}</span><span class="cs">${esc(c.status)}</span><span class="cd">${esc(c.detail)}${c.todo ? `<span class="todo"><b>What to do:</b> ${esc(c.todo)}</span>` : ''}</span><a class="cm" href="${c.fix}">Details</a></li>`).join('')}</ul>`;

  // Details, folded: each opens when its check is red.
  const runs = stepOrder(lastRuns(db));
  const rateBy = Object.fromEntries(db.prepare("SELECT name, count(*) AS runs, coalesce(sum(ok=0),0) AS failed FROM job_run WHERE started_at >= datetime('now','-7 days') GROUP BY name").all().map(r => [r.name, r]));
  const steps = `<div class="tw"><table><tr><th>Step</th><th>Last run</th><th>Result</th><th class="n">Runs this week</th><th class="n">Failed</th></tr>${runs.map(r => { const x = rateBy[r.name] || {};
    return `<tr${r.ok ? '' : ' class="badrow"'}><td>${esc(JOB_LABEL[r.name] || r.name)}</td><td data-l="Last run">${esc(agoM(r.finished_at))}</td><td data-l="Result">${r.ok ? 'Worked' : red(`<b>Failed (exit code ${r.code})</b>`)}</td><td class="n" data-l="Runs this week">${n(x.runs)}</td><td class="n" data-l="Failed">${n(x.failed)}</td></tr>`; }).join('')}</table></div>`;
  const mailKinds = db.prepare(`SELECT kind, count(*) AS c FROM (SELECT kind FROM mail_log WHERE sent_at >= datetime('now','-7 days') UNION ALL SELECT 'monday' FROM digest_log WHERE sent_at >= date('now','-6 days')) GROUP BY kind ORDER BY c DESC`).all();
  const fails = db.prepare("SELECT * FROM mail_fail WHERE at >= datetime('now','-7 days') ORDER BY id DESC LIMIT 50").all();
  const mailBox = `${fails.length ? `<p class="boxnote"><b class="bad">Did not send:</b></p>${table(['When', 'To', 'Email', 'What went wrong'], fails.map(f => [esc(at(f.at)), f.user_id ? `<a href="${link(token, '/people/' + f.user_id)}">${esc(f.email)}</a>` : esc(f.email || ''), esc(MAIL[f.kind] || f.kind), `<small>${esc(f.error || '')}</small>`]))}` : ''}
${table(['Email', 'What it is', 'Sent'], mailKinds.map(r => [esc(MAIL[r.kind] || r.kind), `<span class="muted">${esc(MAIL_WHAT[r.kind] || '')}</span>`, r.c]), 'No emails sent this week.')}<p class="boxnote under">Sign-in emails are not counted when they send, only when they fail.</p>`;
  const meta = Object.fromEntries(db.prepare('SELECT k, v FROM meta').all().map(r => [r.k, r.v]));
  const srcRows = SOURCES.filter(([k]) => meta[k] && !isNaN(toDate(meta[k])));
  const newestSrc = srcRows.map(([k]) => meta[k]).sort((a, b) => toDate(b) - toDate(a))[0];
  const oldKeys = new Set(CURRENT.filter(([k, , step, hours]) => meta[k] && (runs.some(r => !r.ok && r.name === step) || hoursSince(meta[k]) > hours)).map(([k]) => k));
  const changes = db.prepare("SELECT date, count(*) AS c, sum(kind='new_trial') AS new_trials, sum(kind IN ('phase','status','date')) AS moved, sum(kind IN ('approval','rejection','delay','opinion','filing','withdrawal')) AS decisions FROM change WHERE date IS NOT NULL GROUP BY date ORDER BY date DESC LIMIT 12").all();
  const stopped = stoppedComputers(db, 7), own = await Promise.all(stopped.map(s => owner(s.ip)));
  const { dbSize, disk, backups } = diskInfo();
  const body = `${head('Health', 'Is anything broken? The data update runs by itself every hour.')}
${verdict}
${box('Checks', 'check', list)}
<h3 class="sub">Details</h3>
${fold('Data update, step by step', 'pulse', by.job.state === 'bad' ? red(esc(by.job.status)) : runs.length ? `All ${plural(runs.length, 'step')} worked` : 'No runs recorded', runs.length ? steps : nothing('No runs recorded yet (the hourly job records them once deployed).'), { open: by.job.state === 'bad', id: 'steps' })}
${fold('Emails this week', 'chat', fails.length ? `${red(esc(by.mail.status))} · ${plural(mailKinds.reduce((a, r) => a + r.c, 0), 'sent', 'sent')}` : `${n(mailKinds.reduce((a, r) => a + r.c, 0))} sent, none failed`, mailBox, { open: !!fails.length, id: 'mail' })}
${fold('Where the data comes from', 'database', newestSrc ? `Newest: ${esc(agoM(newestSrc))}` : 'Not recorded', table(['Source', 'Last updated'], srcRows.map(([k, l]) => [esc(l), `${oldKeys.has(k) ? red(esc(agoM(meta[k]))) : esc(agoM(meta[k]))} <small>${esc(when(meta[k]))}</small>`]), 'No load dates recorded.'), { open: by.current.state === 'bad', id: 'sources' })}
${fold('What each update changed', 'table', changes[0] ? `Last: ${plural(changes[0].c, 'change')} on ${esc(dShort(changes[0].date))}` : 'None recorded', table(['Release', 'All', 'New trials', 'Phase, status or date', 'Regulator decisions'], changes.map(c => [esc(dShort(c.date)), c.c, c.new_trials, c.moved, c.decisions]), 'No changes recorded.'))}
${fold('Bots and scrapers', 'eye', stopped.length ? `${plural(stopped.length, 'computer')} stopped this week` : 'None stopped this week', `<p class="boxnote">Signed out, more than ${PAGES.hour} pages in an hour or ${PAGES.day} in a day. Owner: the address's reverse DNS name.</p>`
    + table(['Computer', 'Owner', 'Country', 'Pages', 'Last'], stopped.map((s, i) => [`${esc(s.ip)}${s.agent ? `<br><small>${esc(s.agent)}${BOT_AGENT.test(s.agent) ? ' (bot)' : ''}</small>` : ''}`, esc(own[i] || (isIPv4(s.ip) ? 'not named' : 'IPv6 range, not named')), esc(countryName(country(s.ip.replace(/\/\d+$/, '')))), s.pages, esc(dDay(s.last))]), 'No computer stopped this week.'), { id: 'bots' })}
${fold('Disk and backups', 'database', `${disk ? `${esc(size(disk.free))} free` : 'Disk not known'} · ${backups[0] ? `newest backup ${esc(at(backups[0][2]))}` : red('no backups')}`, table(['What', 'Now'], [['Database', esc(size(dbSize))], ['Disk free', disk ? `${esc(size(disk.free))} of ${esc(size(disk.total))}` : 'Not known'], ...backups.map(([f, sz, t]) => [esc(f), `${esc(size(sz))}, made ${esc(at(t))}`])]), { open: by.disk.state === 'bad' || by.backups.state === 'bad', id: 'disk' })}
${note('Countries: <a href="https://db-ip.com">IP Geolocation by DB-IP</a> (CC BY 4.0). Page errors on the website are not recorded yet.')}`;
  return shell(db, 'Health', '/health', body, token);
}

// The pages, by route. Each returns HTML, or null for "Not found". Visitors is async (reverse DNS).
export const PAGES_BY_ROUTE = {
  '/admin': today, '/admin/people': people, '/admin/people/:id': person, '/admin/people/:id/delete': deletePage, '/admin/money': moneyPage,
  '/admin/growth': growth, '/admin/interest': interest, '/admin/health': health,
  // Review (src/review.js): ?by= records who acted (a script: by=bot), ?all=1 shows what is hidden, ?done= what the last action did.
  '/admin/review': (db, { token, query }) => shell(db, 'Review', '/review', reviewBody(db, { by: /^[a-z]{1,20}$/.test(query.by || '') ? query.by : '', all: query.all === '1', done: String(query.done || '').slice(0, 200) }), token),
};
// Old addresses from step 2.
export const MOVED = { '/admin/accounts': '/admin/people', '/admin/accounts/:id': '/admin/people/:id', '/admin/inbox': '/admin', '/admin/system': '/admin/health', '/admin/emails': '/admin/health', '/admin/visitors': '/admin/growth', '/admin/usage': '/admin/interest' };
