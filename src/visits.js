// Our own visit counting (PostHog runs beside it since 21 Nov 2026, src/analytics.js). Every page drawn by layout() (src/pages/shared.js)
// tells /v once it has loaded in a browser; most scrapers never run the page, and the ones that say what they are are dropped here.
// Kept per page opened: day, page (no query string: searches can be private), the site that sent them (host only), a campaign name
// (utm_source), a link tag (?via=li-dm: links we hand out ourselves, which often carry no referrer), phone/tablet/computer, the country (looked up from the address, src/country.js), signed in or not, and a visitor code. The code mixes the address and browser with a salt that
// changes every day and is then forgotten, so it counts people per day but cannot be traced back to anyone. No address is kept.
import { createHash, randomBytes } from 'node:crypto';
import { getDb, meta } from './db.js';
import { country } from './country.js';

export const BOT_AGENT = /bot|crawl|spider|slurp|headless|lighthouse|preview|scan|monitor|curl|wget|python|axios|node-fetch|go-http|java\/|okhttp|httpclient|libwww/i;
export const device = ua => (/ipad|tablet|kindle|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua)) ? 'tablet'
  : /mobi|iphone|ipod|android|phone/i.test(ua) ? 'phone' : 'computer');
// The site that sent them, as a bare host ("linkedin.com"); empty for none, our own pages, or anything that is not a web address.
export function refHost(ref, ownHost = '') {
  try {
    const u = new URL(String(ref || ''));
    if (!/^https?:$/.test(u.protocol)) return '';
    const h = u.hostname.toLowerCase().replace(/^www\./, ''), own = String(ownHost).toLowerCase().replace(/:\d+$/, '').replace(/^www\./, '');
    return !own || (h !== own && !h.endsWith('.' + own) && !own.endsWith('.' + h)) ? h.slice(0, 100) : '';
  } catch { return ''; }
}
// A link tag from ?via=: short, lowercase letters, digits and dashes only.
export const viaTag = v => String(v || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30);
const cleanPath = p => (typeof p === 'string' && p.startsWith('/') ? p.split(/[?#]/)[0].slice(0, 200) : '');
// The day's salt: made fresh each day (kept in meta so a restart the same day counts the same people once), the old one overwritten.
function salt(day) {
  const [d, s] = String(meta.get('visit_salt') || '').split(':');
  if (d === day && s) return s;
  const fresh = randomBytes(16).toString('hex');
  meta.set('visit_salt', `${day}:${fresh}`);
  return fresh;
}
// Limits, since 21 Nov 2026 (on 20 Nov one bot on about 11,000 rented addresses loaded Sign in 12,000 times, each a "new
// visitor"): at most 500 rows a day from one computer (`computer`: the address grouped as src/limits.js ipKey does), and at most 300 new signed-out
// visitors an hour for the whole site (our busiest real day had about 150). Past that, nobody new is counted until the hour is
// up, and we get one email. Kept in memory: a restart starts them again.
export const VIEW_CAP = { computerDay: 500, newHour: 300 };
let perComputer = { day: '', by: new Map() }, fresh = { hr: '', n: 0, told: false };
function overCap(key, day, hr, isNew) {
  if (perComputer.day !== day) perComputer = { day, by: new Map() };
  if (fresh.hr !== hr) fresh = { hr, n: 0, told: false };
  if ((perComputer.by.get(key) || 0) >= VIEW_CAP.computerDay) return true;
  if (isNew && fresh.n >= VIEW_CAP.newHour) {
    if (!fresh.told) {
      fresh.told = true;
      import('./mail.js').then(m => m.sendAdminMail({ subject: `Visits paused: ${VIEW_CAP.newHour} new visitors in an hour`, text: `More than ${VIEW_CAP.newHour} new signed-out visitors arrived in the hour from ${hr}:00 (UTC). That is far above a normal day, so it is probably a bot. Until the hour is up, new visitors are not counted. PostHog shows how many real people came.` }))
        .catch(e => console.error('visit cap alert', e.message));
    }
    return true;
  }
  perComputer.by.set(key, (perComputer.by.get(key) || 0) + 1);
  if (isNew) fresh.n++;
  return false;
}
// One page opened. body: { p: page, r: referrer, u: utm_source, v: ?via= tag }.
// Returns false when nothing was recorded (a bot, no page, or past a limit above).
export function recordView(body, { ip = '', ua = '', user = null, host = '', now = new Date(), computer = ip } = {}) {
  const path = cleanPath(body?.p);
  if (!path || !ua || BOT_AGENT.test(ua)) return false;
  const day = now.toISOString().slice(0, 10), db = getDb();
  const visitor = createHash('sha256').update(`${salt(day)}|${ip}|${ua}`).digest('hex').slice(0, 16);
  const isNew = !user && !db.prepare('SELECT 1 FROM page_view WHERE day=? AND visitor=? LIMIT 1').get(day, visitor);
  if (overCap(computer, day, now.toISOString().slice(0, 13), isNew)) return false;
  const utm = String(body?.u || '').replace(/[^\w.-]/g, '').slice(0, 60);
  db.prepare('INSERT INTO page_view (day, path, ref, utm, via, device, visitor, signed_in, country) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(day, path, refHost(body?.r, host), utm, viaTag(body?.v), device(ua), visitor, user ? 1 : 0, country(ip));
  return true;
}
// Signed-out page counts per computer (src/limits.js) are kept 30 days, then deleted. Called every hour.
export const pruneVisitors = (now = new Date()) =>
  getDb().prepare('DELETE FROM visitor_day WHERE day < ?').run(new Date(now - 30 * 864e5).toISOString().slice(0, 10)).changes;

// How a new account found us (23 Nov 2026). Before, the first visit was kept in the browser's storage, which the website and the
// dashboard do not share: sign-in is on the dashboard's address, so every account got the sign-in page as its first page and
// "direct" as its source, or nothing. Now the first visit is kept in the ol_first cookie, shared by both addresses (COOKIE_DOMAIN):
// { r: the host of the site that sent them, p: the page, v: the ?via= tag }, for 90 days, set without asking everywhere (since
// 23 Nov 2026; a risk noted in LEGAL_RISKS.md, item 12). The server reads it when the account is made (src/server.js noteSignup), on every way of
// signing up; the next signed-in page removes it. A link tag wins over the site that sent them ("via:li-dm").
export const FIRST_COOKIE = 'ol_first';
export function firstVisit(cookie, ownHost = '') {
  let f; try { f = JSON.parse(String(cookie || '')); } catch { return null; }
  const page = cleanPath(f?.p);
  if (!page) return null;
  const r = String(f.r || ''), via = viaTag(f.v);
  return { ref: via ? 'via:' + via : refHost(/^https?:/.test(r) ? r : r && 'https://' + r, ownHost) || 'direct', page };
}
export function noteFirstVisit(userId, cookie, ownHost = '') {
  const f = firstVisit(cookie, ownHost);
  return !!f && getDb().prepare('UPDATE user SET first_ref=?, first_page=? WHERE id=? AND first_ref IS NULL').run(f.ref, f.page, userId).changes > 0;
}

// The script every page carries (layout()). Signed out, the first visit goes in the ol_first cookie unless one is there (a first
// visit still in the browser's storage from before 23 Nov 2026 is moved over, unless it is the sign-in page's); signed in, the
// cookie is removed. Then the page is counted (/v).
export const visitScript = signedIn => `<script>(function(){try{var s=${signedIn ? 1 : 0},k='${FIRST_COOKIE}',r=document.referrer,q=new URLSearchParams(location.search),v=(q.get('via')||'').toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,30),
c=';path=/;samesite=lax${process.env.COOKIE_DOMAIN ? `;domain=${process.env.COOKIE_DOMAIN}` : ''}'+(location.protocol==='https:'?';secure':''),host=function(u){try{return u?new URL(u).hostname:''}catch(e){return''}};
try{if(s)document.cookie=k+'=;max-age=0'+c;else if(!/(?:^|; )ol_first=/.test(document.cookie)){var o=null;try{o=JSON.parse(localStorage.getItem(k))}catch(e){}
if(!o||!o.p||/^\\/(signin|auth\\/)/.test(o.p))o={r:r,p:location.pathname,v:v};
document.cookie=k+'='+encodeURIComponent(JSON.stringify({r:host(o.r),p:String(o.p).slice(0,200),v:o.v||''}))+';max-age=7776000'+c}
try{localStorage.removeItem(k)}catch(e){}}catch(e){}
fetch('/v',{method:'POST',keepalive:true,headers:{'Content-Type':'application/json'},body:JSON.stringify({p:location.pathname,r:r,u:q.get('utm_source')||'',v:v})}).catch(function(){})}catch(e){}})()</script>`;
