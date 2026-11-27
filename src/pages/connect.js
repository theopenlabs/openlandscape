// Connecting an app over MCP: the /connect page, the setup steps shared with the dashboard, and the Allow page.
import { esc } from '../../web/table.js';
import { readFileSync } from 'node:fs';
import { BRAND, layout, footer, siteUrl } from './shared.js';
import { icon } from '../../web/icons.js';
import { LIMITS, PAID_DAILY_LOOKUPS } from '../auth.js';
import { USES, exampleText } from '../uses.js';

// ---------- Connect your AI (public, spec 16 part 5) ----------
// The same setup box as the dashboard's Connect your AI (aiSetupBox); public, so setup, what it can do and one real answer sit on one page.
// Keys for apps that cannot sign in live only in the dashboard.
// What you can ask (src/uses.js): a grid of cards named by what you get, each with Copy prompt; Solo where Free gets less.
// The last card says you can ask anything else.
const SOLO_PILL = '<span class="pill solo">Solo</span>';
const usesHTML = () => `<div class="uses">${USES.map(u => `<div class="use"><b>${esc(u.title)}${u.solo ? SOLO_PILL : ''}</b><span>${esc(u.what)}</span>
  <span id="p-${u.name}" hidden>${esc(exampleText(u))}</span><button class="linkbtn" type="button" data-copy="p-${u.name}">${COPY_ICON}Copy prompt</button></div>`).join('')}
  <div class="use more"><b>Anything else</b><span>Name any disease, drug, company or country in your own words. Your AI picks the right lookup.</span></div></div>`;
// Questions at the foot of the page, answered only from facts the site states elsewhere (src/pages/ai.js, /pricing).
// Plain text, so the same words go into the page's FAQ structured data.
const connectFaq = () => [
  ['What is MCP?', `MCP (Model Context Protocol) is the open standard AI apps use to call outside tools. Add ${BRAND} once, and your assistant looks up drugs, trials and companies in our data instead of guessing from memory or the web.`],
  ['What data is included?', 'Drugs in active clinical trials, their trials, owners, stages, approvals and next dates, read from ClinicalTrials.gov, the EU trials register (CTIS), FDA, EMA and SEC filings, and company press releases where a registry has not caught up. Every answer links to the record it came from.'],
  ['Do I need an account?', 'Yes, a free one. The first time, your AI app asks you to sign in and click Allow. No payment card, no time limit.'],
  ["What's free?", `${LIMITS.free.mcp_calls} AI lookups a month on Free; a question uses one to five. Lists show the top 10, as on the website. Solo gives ${PAID_DAILY_LOOKUPS} lookups a day and every list in full, for $49 a month before VAT.`],
  ['How is it different from the website?', 'Same data, same sources. The website shows lists to browse; through MCP your assistant looks things up while you talk, combines them and writes the answer, with a link for each fact.'],
  ['Can teams use it?', 'Solo is for one person. A Team plan is coming; join the waitlist on the pricing page.'],
];
const faqHTML = list => `<section class="asksec connectfaq"><h2 class="h3">Questions</h2><div class="faq">${list.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div></section>`;
// Page: the headline, then setup beside a real answer (headings level), then what you can ask across the full width.
export function connectPage({ user, origin, demo }) {
  const faq = connectFaq();
  return layout({
    ld: [{ '@type': 'FAQPage', url: siteUrl() + '/connect', mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }],
    title: `${BRAND} MCP for Claude, ChatGPT and Copilot`, user, active: 'connect', path: '/connect',
    desc: `Add ${BRAND} to Claude, ChatGPT, Copilot, Grok, Cursor or any MCP app once, and ask about any drug, trial or company. Every answer links to its source.`,
    body: `<main class="wrap connectpage ds">
<h1>${BRAND} MCP</h1>
<p class="lede">Ask Claude, ChatGPT or Copilot about any drug, trial or company. Add it once; every answer links to its source.</p>
<div class="connect">
  <section><h2 class="h3">Set it up</h2>${aiSetupBox(origin, { plans: true })}</section>
  <section><h2 class="h3">A real answer</h2>${demo}</section>
</div>
<section class="asksec"><h2 class="h3">What you can ask</h2>
  <p class="muted">Ask in your own words, or copy a prompt to start.</p>
  ${usesHTML()}
</section>
${faqHTML(faq)}</main>
${footer()}
<script>${MCP_SETUP_SCRIPT}</script>`,
  });
}

// The terminal panel shows a real landscape() result, not a made-up one. Up to 10 drugs all show; more, the first 8 and
// "and N more", so the rows always add up to the count under them. The first date is looked for among all of them.
export function demoTerminal(L) {
  const rows = L.programs.length > 10 ? L.programs.slice(0, 8) : L.programs, rest = L.programs.length - rows.length;
  const first = L.programs.filter(p => p.next_catalyst).sort((a, b) => (a.next_catalyst.date || '').localeCompare(b.next_catalyst.date || ''))[0];
  return `<div class="term" aria-label="Example Claude session, real tool output">
  <div class="h"><i></i><i></i><i></i><span style="margin-left:8px">claude · openlandscape · live data</span></div>
  <div><span class="p">›</span> which oral GLP-1 pills are in phase 3 or later, and who reads out first?</div><br>
  <div class="c">● openlandscape.landscape(area: "oral GLP-1", phase_min: 3)</div>
  <table><tr class="c"><td>drug</td><td>company</td><td>phase</td><td>next</td></tr>
  ${rows.map(p => `<tr><td>${esc(p.drug)}</td><td>${esc(p.company.split(' · ')[0])}</td><td>${esc(p.phase.label)}</td><td>${esc(p.next_catalyst?.label || '—')}</td></tr>`).join('')}${rest ? `
  <tr class="c"><td colspan="4">and ${rest} more</td></tr>` : ''}
  </table><br>
  <div>${esc(L.summary.split('.')[0])}.${first ? ` The first registry date is <b>${esc(first.drug)}</b> (${esc(first.company)}), ${esc(first.next_catalyst.label)}, <span class="p">${esc(first.next_catalyst.nct || '')}</span>.` : ''}</div><br>
  <div class="ok">✓ ${L.stats.programs} drugs · ${L.stats.trials} trials · sources attached</div>
</div>`;
}

// MCP setup, shared by the public /connect page and the dashboard. URLs carry class "mcpurl" so the dashboard
// can put a newly created key into every step.
const MCP_APPS = [
  ['claude', 'Claude', url => `<p>In the Claude app or on claude.ai: <b>Settings → Connectors → Add custom connector</b>. Name it ${BRAND}, paste the URL, click Add.</p>${copyRow('u-claude', url)}`],
  ['chatgpt', 'ChatGPT', url => `<p>On chatgpt.com (paid plans): <b>Settings → Apps &amp; Connectors → Advanced</b>, turn on <b>Developer mode</b>. Then <b>Create</b>: name it ${BRAND}, paste the URL as the MCP server URL, choose <b>No authentication</b>, and confirm you trust it. In a chat, pick ${BRAND} from the <b>+</b> menu. On Business and Enterprise workspaces an admin may need to allow custom connectors first.</p><p class="muted small">ChatGPT sometimes drops the connection between chats. If it stops finding ${BRAND}, pick it again from the <b>+</b> menu, or open it under <b>Settings → Apps &amp; Connectors</b> and connect again.</p>${copyRow('u-chatgpt', url)}`],
  ['grok', 'Grok', url => `<p>On grok.com (paid plans): <b>Settings → Connect Apps → Add MCP Server</b>. Name it ${BRAND}, paste the URL, leave Headers empty and click <b>Add MCP</b>, then sign in and click Allow. Grok only uses it when asked: tag ${BRAND} in your message.</p>${copyRow('u-grok', url)}`],
  ['cursor', 'Cursor', url => `<p><b>Cursor Settings → MCP → Add new MCP server</b>, or add this to <code class="mono small">~/.cursor/mcp.json</code>:</p>${copyRow('u-cursor', `{ "mcpServers": { "openlandscape": { "url": "${url}" } } }`)}`],
  ['code', 'Claude Code', url => `<p>In your terminal:</p>${copyRow('u-code', `claude mcp add --transport http openlandscape ${url}`)}`],
  ['gemini', 'Gemini CLI', url => `<p>Add this to <code class="mono small">~/.gemini/settings.json</code>, restart Gemini CLI and type <code class="mono small">/mcp</code> to check it is connected:</p>${copyRow('u-gemini', `{ "mcpServers": { "openlandscape": { "httpUrl": "${url}" } } }`)}`],
];
function copyRow(id, text) {
  return `<div class="copyrow"><code id="${id}" class="mcpurl">${esc(text)}</code><button class="btn sm" type="button" data-copy="${id}">Copy</button></div>`;
}
export function mcpSetupHTML(url) {
  return `<div class="tabs" role="tablist" id="ctabs">${MCP_APPS.map(([k, n], i) => `<button role="tab" aria-selected="${i === 0}" data-t="${k}">${n}</button>`).join('')}</div>
${MCP_APPS.map(([k, , body], i) => `<div id="t-${k}"${i ? ' hidden' : ''}>${body(url)}</div>`).join('')}
<p class="muted small">Any other app that supports remote MCP servers (Streamable HTTP) works with the same URL.</p>`;
}
// The setup prompt: the setup-openlandscape skill without its header, pointed at this site.
const SETUP_SKILL = readFileSync(new URL('../../client/skills/setup-openlandscape/SKILL.md', import.meta.url), 'utf8').replace(/^---[\s\S]*?---\s*/, '');
export const setupPrompt = origin => `Set up OpenLandscape in this app for me. Follow these instructions:\n\n${SETUP_SKILL.replaceAll('https://openlandscape.app', origin)}`;

// Our page in each app's own directory. Set the address on the server once the listing is live: that app's badge then links
// there and it joins the "Or add it from the app's directory" line. Unset, the badge stays plain.
const listingUrl = n => ({ Claude: process.env.CLAUDE_CONNECTOR_URL, ChatGPT: process.env.CHATGPT_APP_URL, Copilot: process.env.COPILOT_LISTING_URL })[n] || '';
const listingsHTML = () => {
  const live = APPS.filter(([, n]) => listingUrl(n));
  return live.length ? `<p class="aifoot">Or add it from the app's directory: ${live.map(([k, n]) => `<a href="${esc(listingUrl(n))}" target="_blank" rel="noopener">${appIcon(k)} ${n} ↗</a>`).join(' · ')}</p>` : '';
};
// The app badges: a link to the app's directory listing where there is one. No "any other" badge: with Copilot it sat
// alone on a third row, so the words around the badges say it.
export const appChips = (cls = '') => `<div class="appchips${cls ? ' ' + cls : ''}">${APPS.map(([k, n]) => listingUrl(n)
  ? `<a href="${esc(listingUrl(n))}" target="_blank" rel="noopener" title="${BRAND} in ${n}'s directory">${appIcon(k)}${n}<span class="ext" aria-hidden="true">↗</span></a>`
  : `<span>${appIcon(k)}${n}</span>`).join('')}</div>`;
// The OpenAI and Grok marks are drawn in near-black; inline them in the text colour so they show in dark mode too.
const inlineIcon = k => readFileSync(new URL(`../../web/icons/${k}.svg`, import.meta.url), 'utf8').replace(/<title>.*?<\/title>/, '')
  .replace('fill="#1C1A17"', 'fill="currentColor" aria-hidden="true"').replace('height="24"', 'height="16"').replace('width="24"', 'width="16"');
const INLINE_ICONS = { chatgpt: inlineIcon('chatgpt'), grok: inlineIcon('grok') };
export const appIcon = k => INLINE_ICONS[k] || `<img src="/static/icons/${k}.svg" width="16" height="16" alt="">`;
const COPY_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>`;
// ---------- Connect your AI in the dashboard (screen 5) ----------
// Dead simple: one setup prompt for every app (Claude, ChatGPT, Copilot, Grok, Cursor, Claude Code, Gemini CLI, any MCP app). In a chat app the
// prompt gives the two clicks to make; in a coding app it adds itself. Three numbered steps, then the server URL for doing it by hand.
// `ai`: the connected apps' names, "Claude and Copilot" (then the box says so and offers Disconnect, which ends them all).
// `lookups`: Free's used lookups (null on Solo). `paid`: may keep 3 apps connected (Free: 1, so a new one replaces it).
// `ask`: the first question to try, about their own landscape when they have one.
// The three steps, also on the second onboarding screen (src/pages/start.js).
export const APPS = [['claude', 'Claude'], ['chatgpt', 'ChatGPT'], ['copilot', 'Copilot'], ['grok', 'Grok'], ['cursor', 'Cursor']];
const step = (n, title, body) => `<li><span class="n">${n}</span><b>${title}</b><div class="sb">${body}</div></li>`;
export const askRowHTML = ask => `<div class="askrow"><span id="first-ask">${esc(ask)}</span><button class="btn sm" type="button" data-copy="first-ask">${COPY_ICON}Copy</button></div>`;
// `compact` (onboarding's narrower box): the apps named in the grey line, not chips.
// `outline`: the copy button is not the page's main button (onboarding's step 2, where "Go to Home" is).
export const aiSteps = (askRow, { compact = false, outline = false } = {}) => `<ol class="aisteps">
    ${step(1, 'Copy the setup prompt', `<button class="btn${outline ? '' : ' primary'}" type="button" data-copy="setup-prompt">${COPY_ICON}Copy setup prompt</button>`)}
    ${step(2, 'Paste it into your AI assistant', compact
      ? `<p class="applist">It sets itself up, or tells you the two clicks to make. Works in ${APPS.map(([, n]) => n).join(', ')} and any other.</p>`
      : `<p>It sets itself up, or tells you the two clicks to make. Works with these and others:</p>${appChips()}`)}
    ${step(3, 'Sign in, click Allow, then ask', askRow)}
  </ol>`;
export const setupPromptPre = origin => `<pre id="setup-prompt" hidden>${esc(setupPrompt(origin))}</pre>`;
// One-click install links for coding apps, in each app's documented format:
// Cursor https://cursor.com/docs/context/mcp/install-links, VS Code https://code.visualstudio.com/docs/copilot/customization/mcp-servers
// Claude Code and Codex have no link: a terminal command to copy (Codex: https://developers.openai.com/codex/mcp).
export const installLinks = url => ({
  claudeCode: `claude mcp add --transport http openlandscape ${url}`,
  codex: `codex mcp add openlandscape --url ${url}`,
  cursor: `cursor://anysphere.cursor-deeplink/mcp/install?name=openlandscape&config=${encodeURIComponent(Buffer.from(JSON.stringify({ url })).toString('base64'))}`,
  vscode: `https://insiders.vscode.dev/redirect/mcp/install?name=openlandscape&config=${encodeURIComponent(JSON.stringify({ type: 'http', url }))}`,
});
// `plans` (the public page): a Coding apps row with those links, then a Plans row under the server URL, what Free gives and what Solo adds.
export function aiSetupBox(origin, { ai = null, lookups = null, paid = false, plans = false, ask = 'Map every amylin drug in Phase 2 or later, with next milestones.' } = {}) {
  const url = `${origin}/mcp`, max = LIMITS.free.mcp_calls;
  const askRow = askRowHTML(ask);
  const known = ai && APPS.find(([, n]) => ai.toLowerCase().includes(n.toLowerCase()));
  const used = lookups == null ? null : Math.min(max, lookups);
  const many = / and /.test(ai || '');
  const more = paid ? 'Up to 3 apps stay connected at once; a fourth replaces the one connected longest ago.' : `It replaces ${esc(ai)}; Solo keeps up to 3 apps connected at once.`;
  // Two labelled rows at the bottom: the server URL (for adding it by hand) and, on Free, a meter of the free lookups.
  const foot = `<dl class="aifacts">
    <div><dt>Server URL<span>For adding it by hand</span></dt><dd><code id="u-mcp">${esc(url)}</code><button class="btn sm" type="button" data-copy="u-mcp">${COPY_ICON}Copy</button></dd></div>
    ${used == null ? '' : `<div><dt>Free lookups this month<span>A question uses one to five</span></dt><dd><span class="meterbar" role="img" aria-label="${max - used} of ${max} left"><i style="width:${Math.round((max - used) / max * 100)}%"></i></span><b>${max - used} of ${max} left</b><span class="muted small nophone">Solo: 300 a day</span></dd></div>`}
    ${plans ? `<div><dt>Coding apps<span>One click or a terminal command</span></dt><dd class="coding"><a class="btn sm" href="${esc(installLinks(url).cursor)}">${appIcon('cursor')} <span class="nophone">Add to </span>Cursor</a><a class="btn sm" href="${esc(installLinks(url).vscode)}">${appIcon('vscode')} <span class="nophone">Add to </span>VS Code</a>
      <span id="cmd-code" hidden>${esc(installLinks(url).claudeCode)}</span><button class="btn sm" type="button" data-copy="cmd-code" title="Copies the terminal command">${appIcon('claude')} Claude Code</button>
      <span id="cmd-codex" hidden>${esc(installLinks(url).codex)}</span><button class="btn sm" type="button" data-copy="cmd-codex" title="Copies the terminal command">${appIcon('codex')} Codex</button></dd></div>` : ''}
    ${plans ? `<div><dt>Plans<span>Start free, no payment card</span></dt><dd><span class="plans"><span>Free: ${max} lookups a month</span><span class="nophone"> · </span><span>Solo: ${PAID_DAILY_LOOKUPS} a day</span></span><a class="btn sm" href="/pricing">Compare plans</a></dd></div>` : ''}
  </dl>`;
  return `<section class="box aibox"><div class="boxhead"><span class="applogos" aria-hidden="true">${['claude', 'chatgpt', 'copilot'].map(k => `<i>${appIcon(k)}</i>`).join('')}</span><h2>Your AI assistant</h2></div>
  <pre id="setup-prompt" hidden>${esc(setupPrompt(origin))}</pre>
  ${ai ? `<div class="aion"><span class="aiapp">${known ? appIcon(known[0]) : icon('plug', 16)}<b>${esc(ai)}</b><span class="muted">${many ? 'are' : 'is'} connected</span></span><button class="btn sm" type="button" id="disconnect">${many ? 'Disconnect all' : 'Disconnect'}</button></div>
  <div class="aitry"><b>Try asking</b>${askRow}</div>
  <p class="aifoot">Using another assistant? <button class="linkbtn" type="button" data-copy="setup-prompt">Copy the setup prompt</button> and paste it there. ${more}</p>`
  : aiSteps(askRow) + listingsHTML()}
  ${foot}
</section>`;
}
// Example questions first, what each kind of question gets in grey. The tool names stay out: the app picks them.
export const askBox = () => `<section class="box asks"><div class="boxhead">${icon('chat')}<h2>What you can ask</h2></div>
  ${USES.map(u => `<div class="ask"><b>${esc(u.title)}${u.solo ? SOLO_PILL : ''}</b><span>“${esc(exampleText(u))}”</span></div>`).join('')}</section>`;

// The page an app sends you to when it asks to use your account ("Allow" or "Cancel"), in the sign-in layout (spec 16 part 6).
// First questions to ask an AI app once it is connected: on the Allow page and in the hello email of someone who joined from one.
export const TRY_ASK = ['Map every amylin drug in Phase 2 or later', 'Tell me everything about mazdutide', 'Which obesity drugs read out in the next six months?'];
export function oauthConsentPage({ user, id, client, host, loopback, logo, impostor, expired } = {}) {
  // The return website sits large under the heading. An app that calls itself Claude or ChatGPT but sends you somewhere else
  // gets a different heading, a yellow warning, and Cancel as the main button (security follow-ups, 18 Nov).
  const allow = `<button class="btn${impostor ? '' : ' primary'}" type="submit" name="allow" value="1">${impostor ? 'Allow anyway' : 'Allow'}</button>`;
  const cancel = `<button class="btn${impostor ? ' primary' : ''}" type="submit" name="allow" value="0">Cancel</button>`;
  return layout({
    title: `Connect an app | ${BRAND}`, noindex: true, user,
    body: `<main class="signin">${expired ? `<h1>This connection request has expired</h1>
<p class="lede">Start again from your app: remove and add ${BRAND}, or connect it again.</p>` : `
<h1>${impostor ? `Connect an app that calls itself “${esc(client)}”` : `Connect ${esc(client)}`}</h1>
<p class="cshost">${logo ? appIcon(logo) : icon('globe', 18)}<span class="mono">${esc(host)}</span></p>
${impostor ? `<p class="cswarn" role="alert">This isn't ${esc(impostor.name)}'s website. ${esc(impostor.name)} connects from <b class="mono">${esc(impostor.home)}</b>. Cancel unless you know this app.</p>` : ''}
<p class="lede">${esc(client)} wants to use ${BRAND} as <b>${esc(user.email)}</b>: search drugs, trials and companies, and read landscapes and milestones. It cannot change anything in your account.</p>
<section class="box tryq"><div class="boxhead"><h2>Back in ${esc(client)}, try asking</h2></div>
<ul class="feed efeed">${TRY_ASK.map(q => `<li><span class="ev">${esc(q)}</span></li>`).join('')}</ul></section>
${loopback ? `<p class="muted small">After you click Allow you go back to <b class="mono">${esc(host)}</b>. That is an app on this computer, such as Claude Code or another terminal app. Only allow it if you just started connecting from there.</p>` : ''}
<form method="post" action="/oauth/consent" class="pair">
  <input type="hidden" name="r" value="${esc(id)}">
  ${impostor ? cancel + '\n  ' + allow : allow + '\n  ' + cancel}
</form>
<p class="muted small fine">Not ${esc(user.email)}? <a href="/signin?next=${esc(encodeURIComponent('/oauth/consent?r=' + id))}">Use another account</a></p>`}
</main>`,
  });
}

export const MCP_SETUP_SCRIPT = `document.getElementById('ctabs')?.addEventListener('click',e=>{const b=e.target.closest('[data-t]');if(!b)return;document.querySelectorAll('#ctabs [data-t]').forEach(x=>{x.setAttribute('aria-selected',x===b);document.getElementById('t-'+x.dataset.t).hidden=x!==b})});
document.addEventListener('click',async e=>{const b=e.target.closest('[data-copy]');if(!b)return;const was=b.dataset.was||(b.dataset.was=b.innerHTML);try{await navigator.clipboard.writeText(document.getElementById(b.dataset.copy).textContent);b.textContent='Copied'}catch(_){b.textContent='Select and copy'}setTimeout(()=>b.innerHTML=was,1600)});
if(location.hash==='#keys'&&document.getElementById('manual'))document.getElementById('manual').open=true;
document.getElementById('disconnect')?.addEventListener('click',async e=>{e.target.disabled=true;await fetch('/api/connection',{method:'DELETE'});location.reload()});`;
