// /connect/tools: the MCP tool reference (27 Nov 2026), for people and for directory reviewers (Meta's Muse guidelines ask
// for setup, inputs and outputs, read/write class, side effects, errors and rate limits). The tools come from tools/list.
import { esc } from '../../web/table.js';
import { icon } from '../../web/icons.js';
import { LIMITS, PAID_DAILY_LOOKUPS } from '../auth.js';
import { BRAND, layout, footer, pageHead, siteUrl } from './shared.js';

const box = (ic, title, body) => `<section class="box"><div class="boxhead">${icon(ic)}<h2>${title}</h2></div>${body}</section>`;
const rows = list => `<dl class="rows">${list.map(([k, v]) => `<div><dt>${/^Input </.test(k) ? k : esc(k)}</dt><dd><p>${v}</p></dd></div>`).join('')}</dl>`;
const code = s => `<code>${esc(s)}</code>`;

// One input from the JSON schema: its type in words, and its limits.
function typeOf(p = {}) {
  if (p.enum) return 'one of ' + p.enum.map(v => code(v)).join(', ');
  if (p.type === 'array') return `list of ${p.items?.type === 'object' ? 'objects' : (p.items?.type || 'values') + 's'}${p.maxItems ? `, at most ${p.maxItems}` : ''}`;
  const t = Array.isArray(p.type) ? p.type.join(' or ') : p.type || 'object';
  const lim = [p.minimum != null && `from ${p.minimum}`, p.maximum != null && `to ${p.maximum}`, p.maxLength && `at most ${p.maxLength} characters`].filter(Boolean).join(', ');
  return t + (lim ? ` (${lim})` : '');
}
// Each input as a row: name, then its type, whether it is required and what it is.
function inputs(schema = {}) {
  const props = Object.entries(schema.properties || {}), need = new Set(schema.required || []);
  if (!props.length) return [['Inputs', 'None.']];
  return props.map(([k, p]) => [`Input ${code(k)}`, `${typeOf(p)}, ${need.has(k) ? 'required' : 'optional'}. ${esc(p.description || '')}${p.default != null ? ` Default ${code(JSON.stringify(p.default))}.` : ''}`]);
}
const klass = t => (t.annotations?.readOnlyHint ? 'Read' : 'Write');

export function toolsPage(tools, { user, side = '', showPerMinute = 5, maxBatch = 5 } = {}) {
  const desc = `Every ${BRAND} MCP tool: what it does, its inputs and outputs, read or write, errors and limits.`;
  const mcp = siteUrl() + '/mcp';
  const setup = rows([
    ['Server', `${code(mcp)}, MCP over Streamable HTTP (stateless, POST only).`],
    ['Sign-in', `OAuth 2.0 authorization code with refresh tokens and PKCE (S256), scope ${code('mcp')}. Apps register themselves (dynamic client registration at ${code(siteUrl() + '/register')}); metadata at ${code(siteUrl() + '/.well-known/oauth-authorization-server')} and ${code(siteUrl() + '/.well-known/oauth-protected-resource')}. The person signs in to ${BRAND} (email code or Google) and clicks Allow. Or an API key from the dashboard, sent as ${code('Authorization: Bearer <key>')}.`],
    ['Permissions', `Every tool only reads. None writes, sends, shares, publishes or pays, so the one scope is read-only. Disconnecting the app on the ${BRAND} dashboard ends its access at once.`],
    ['How to start', `Add it in your AI app: <a href="/connect">/connect</a>.`],
  ]);
  const limits = rows([
    ['Free', `${LIMITS.free.mcp_calls} lookups a month. ${code('whoami')} and ${code('show')} use none. Lists show the top 10.`],
    ['Solo and Team', `${PAID_DAILY_LOOKUPS} lookups a day per account. Lists in full.`],
    ['show()', `At most ${showPerMinute} calls a minute per account.`],
    ['Batches', `At most ${maxBatch} JSON-RPC messages in one request.`],
  ]);
  const errors = rows([
    ['Not signed in', `HTTP 401 with ${code('WWW-Authenticate: Bearer resource_metadata="…"')}, which starts the app's sign-in. An expired or revoked token gets the same reply with ${code('error="invalid_token"')}.`],
    ['Limit reached', `A normal tool result with ${code('isError: true')} and a sentence saying which limit and when it resets. Nothing is charged.`],
    ['Nothing found', 'A normal result saying nothing matched, and what to try instead (for example another name, or search).'],
    ['Other failures', `${code('isError: true')} with text starting "Error:". Every tool only reads, so a call can be retried safely.`],
    ['Too many messages', `HTTP 400, JSON-RPC error ${code('-32600')}.`],
  ]);
  const one = t => `<section class="box" id="${esc(t.name)}"><div class="boxhead">${icon('plug')}<h2>${esc(t.title || t.name)} <span class="muted">${code(t.name)}</span></h2></div>
${rows([['Class', `${klass(t)}. ${t.annotations?.readOnlyHint ? 'Changes nothing; not sensitive.' : ''}`], ['What it does', esc(t.description || '')],
    ['Output', t.name === 'show' ? 'A short text note; in apps that show cards, one card drawn from lookups already made.' : `Text (Markdown tables or lists) with a source link on every row, ending with a line that starts "Source: ${BRAND}"; in apps that show cards, the same data as structured content.`],
    ...inputs(t.inputSchema)])}</section>`;
  return layout({
    title: `MCP tools | ${BRAND}`, user, side, path: '/connect/tools', desc,
    body: `<main class="wrap hwc ds">
${pageHead(`${BRAND} MCP tools`, `${esc(desc)} ${tools.length} tools, all read-only.`)}
${box('info', 'Setup', setup)}
${box('check', 'Limits', limits)}
${box('info', 'Errors', errors)}
${tools.map(one).join('\n')}
</main>${side ? '' : footer()}`,
  });
}
