// PostHog (since 21 Nov 2026, replacing the 17 Nov "no outside analytics" decision): visits,
// clicks and screen recordings on every page drawn by layout(), on PostHog's EU servers. Only when POSTHOG_KEY is set (the live site).
// - Outside Europe: PostHog keeps its visitor code in a cookie and the browser's storage, so a visit is followed from page to page and
//   recorded whole. No banner.
// - In Europe (EU, EEA, UK and neighbours, told by the browser's time zone; an unknown time zone counts as Europe): a banner asks first.
//   Until someone says yes, and after a no, PostHog runs without cookies or storage (cookieless_mode 'always': a code made on its servers
//   from the address and browser with a salt that changes every day) and records nothing, because PostHog cannot record in that mode
//   (tested 21 Nov 2026). The answer is kept in the ol_consent cookie for a year; a yes takes effect from the next page.
// - Signed in, the person is known by account number ("u42"), never the email, so PostHog matches them to the admin's People page.
// - Recordings hide what people type everywhere. Signed in, they hide all the words on the screen too, clicks keep no words, and
//   addresses lose the part after the kind of page (/drugs/:id), so PostHog sees how people use the app, not which drugs they look at.
// - In Europe, a signed-in person is named "u42" only after a yes (PostHog's docs: a fixed account number in cookieless mode is personal
//   data). Until then they stay an unnamed visitor, like anyone signed out. The plan (free/solo) goes with the name.
// - Sign out forgets the name in the browser (posthog.reset()), so the next person on a shared computer is not linked to the account.
// - The server sends a few events of its own (track below, agreed 21 Nov 2026), by account number only, for everyone: signed_up,
//   checkout_started, paid, plan_ended, ai_lookup (tool name, never the question), used (search, kept landscape, follow, csv,
//   slides or ai: the kind only, sent from src/auth.js logUsage). They feed the Growth page's funnel and sources.
// - Addresses never keep the part after "?" (searches can be private), signed in or not.
// - Heatmaps (where people click, move and scroll, seen in PostHog over the page) are on; signed in, the clicks still keep no words.
// - The admin pages (adminDoc) never carry it.
// - Since 23 Nov 2026 the browser talks to PostHog through our own address (/ingest, ingestProxy below), so ad blockers that know
//   PostHog's address do not drop visits. The server passes on the visitor's own internet address, so PostHog's country and its
//   cookieless visitor code stay right. A no in the Europe banner still means no cookies and no recording, as before.
// - A copy run on a computer (localhost, 127.0.0.1, a .localhost or .test name) never loads PostHog or sends it anything, even
//   with the key set: on 23 Nov 2026 such copies were 4 of the week's 82 "people" in the live project.
const BRAND = process.env.BRAND || 'OpenLandscape';
const LOCAL_HOST = '^(localhost|127\\.0\\.0\\.1|\\[?::1\\]?)$|\\.localhost$|\\.test$';
const localSite = () => { try { return new RegExp(LOCAL_HOST).test(new URL(process.env.PUBLIC_URL).hostname); } catch { return false; } };
const KEY = () => process.env.POSTHOG_KEY || '';
const HOST = () => process.env.POSTHOG_HOST || 'https://eu.i.posthog.com';

// PostHog's own loader (https://posthog.com/docs/libraries/js): a stand-in that queues calls until the library has arrived.
const LOADER = `!function(t,e){var o,n,p,r;e.__SV||(window.posthog&&window.posthog.__loaded)||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="init capture register register_once unregister identify setPersonProperties reset get_distinct_id get_session_id get_session_replay_url set_config startSessionRecording stopSessionRecording opt_in_capturing opt_out_capturing".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);`;

// In the browser: an address without "?…" and "#…"; signed in, also without the part after the kind of page.
const SCRUB = `function(u,s){try{var x=new URL(u,location.href),p=x.pathname;if(s)p=p.replace(/^(\\/(?:app\\/)?[^\\/]+)\\/.+$/,'$1/:id');return x.origin+p}catch(e){return''}}`;

export function posthogScript(user) {
  if (!KEY()) return '';
  const signedIn = !!user;
  const config = {
    api_host: '/ingest', ui_host: HOST().replace('.i.posthog.com', '.posthog.com'), defaults: '2025-05-24', person_profiles: 'identified_only',
    capture_pageview: 'history_change', capture_pageleave: true, capture_heatmaps: true, disable_surveys: true,
    session_recording: { maskAllInputs: true, ...(signedIn ? { maskTextSelector: '*', blockSelector: 'img' } : {}) },
    ...(signedIn ? { mask_all_text: true, mask_all_element_attributes: true } : {}),
  };
  const domain = process.env.COOKIE_DOMAIN ? `;domain=${process.env.COOKIE_DOMAIN}` : '';
  return `<script>${LOADER}
(function(){if(/${LOCAL_HOST}/.test(location.hostname))return;var s=${signedIn ? 1 : 0},clean=${SCRUB},c=${JSON.stringify(config)};
c.before_send=function(e){var p=e&&e.properties;if(!p)return e;Object.keys(p).forEach(function(k){var v=p[k];if(typeof v!=='string')return;
if(/(url|referrer)$/i.test(k)&&/^https?:/.test(v))p[k]=clean(v,s);else if(/pathname$/i.test(k)&&v.charAt(0)==='/')p[k]=new URL(clean(location.origin+v,s)||location.origin).pathname});
if(s){delete p.$title;delete p.title}return e};
var tz='';try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||''}catch(e){}
var eu=!tz||/^(Europe|Etc)\\/|^UTC$|^(GMT|WET|CET|MET|EET)$|^Atlantic\\/(Canary|Madeira|Azores|Reykjavik|Faroe|Faeroe)$|^Asia\\/(Nicosia|Famagusta)$|^Arctic\\//.test(tz);
var m=document.cookie.match(/(?:^|; )ol_consent=(yes|no)/),said=m?m[1]:'';
if(eu&&said!=='yes')c.cookieless_mode='always';else c.persistence='localStorage+cookie';
posthog.init(${JSON.stringify(KEY())},c);${signedIn ? `if(!eu||said==='yes')posthog.identify(${JSON.stringify('u' + user.id)},${JSON.stringify({ plan: user.plan || 'free' })});
document.addEventListener('submit',function(e){if(/\\/auth\\/logout$/.test(e.target.action||''))posthog.reset()});` : ''}
if(eu&&!said){var b=document.createElement('div');b.className='consent';b.setAttribute('role','region');b.setAttribute('aria-label','Cookies');
b.innerHTML='<p>We use <a href="/privacy">cookies</a><span class="cw"> to make ${BRAND} better</span></p><div class="ca"><button type="button" data-c="no">Decline</button><button type="button" class="ok" data-c="yes">Accept</button></div>';
b.addEventListener('click',function(e){var a=e.target.getAttribute&&e.target.getAttribute('data-c');if(!a)return;document.cookie='ol_consent='+a+';path=/;max-age=31536000;samesite=lax${domain}'+(location.protocol==='https:'?';secure':'');b.remove()});
(document.body||document.documentElement).appendChild(b)}})()</script>`;
}

// One event from the server, for account `uid` ("u42", the name the browser uses). `set`/`setOnce`: facts kept on the person (plan,
// joined, came_from). Never waits on PostHog and never fails the caller: a slow or broken PostHog only loses the event.
// Only fixed words and account numbers go in: never an email, a search or a drug, company or landscape name.
export function track(uid, event, props = {}, { set, setOnce } = {}) {
  if (!KEY() || !uid || localSite()) return Promise.resolve(false);
  const properties = { ...props, ...(set ? { $set: set } : {}), ...(setOnce ? { $set_once: setOnce } : {}) };
  return fetch(`${HOST()}/i/v0/e/`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ api_key: KEY(), event, distinct_id: `u${uid}`, properties, timestamp: new Date().toISOString() }),
  }).then(r => r.ok, e => { console.error('posthog', e.message); return false; });
}

// /ingest on our address, passed on to PostHog: /ingest/static/… and /ingest/array/… (the library and its settings) to its file address, the rest (events, recordings,
// settings) to HOST. The body goes on as it came (often compressed by the browser). PostHog reads the visitor from X-Forwarded-For,
// so it gets req.ip (the real visitor, src/server.js), never ours. Never sends cookies either way.
const ASSETS = () => HOST().replace('.i.posthog.com', '-assets.i.posthog.com');
const PASS_UP = ['content-type', 'content-encoding', 'user-agent', 'accept', 'accept-language', 'origin', 'referer'];
const PASS_DOWN = ['content-type', 'cache-control', 'etag', 'last-modified', 'access-control-allow-origin', 'access-control-allow-credentials', 'vary'];
export async function ingestProxy(req, res) {
  if (!KEY()) return res.status(404).end();
  const path = req.originalUrl.replace(/^\/ingest/, '') || '/';
  const target = (/^\/(static|array)\//.test(path) ? ASSETS() : HOST()) + path;   // PostHog's guide: /static and /array from the file address
  const headers = { 'x-forwarded-for': req.ip };
  for (const h of PASS_UP) if (req.get(h)) headers[h] = req.get(h);
  for (const [h, v] of Object.entries(req.headers || {})) if (/^posthog-/i.test(h)) headers[h] = v;   // the library's own headers, as PostHog's guide asks
  const hasBody = !['GET', 'HEAD'].includes(req.method) && Buffer.isBuffer(req.body) && req.body.length;
  try {
    const r = await fetch(target, { method: req.method, headers, body: hasBody ? req.body : undefined, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    res.status(r.status);
    for (const h of PASS_DOWN) if (r.headers.get(h)) res.set(h, r.headers.get(h));
    res.send(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    console.error('posthog proxy', e.message);
    if (!res.headersSent) res.status(502).end();
  }
}
