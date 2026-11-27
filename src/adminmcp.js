// Admin MCP server: the admin pages (src/admin.js), read by a Claude session instead of a browser, so the admin can ask
// "who signed up today", "what did account 9 do", "how did Growth change" without pasting screenshots.
//   POST /admin/mcp  with header  Authorization: Bearer <ADMIN_READ_TOKEN>
// Read only, twice over: the token opens nothing else (not the admin pages, not their buttons), and every tool runs the
// page's own function on a database connection opened read-only, so a write fails in SQLite itself.
// Each tool returns what its page shows, as text: the same function draws both, so the two can never disagree.
// Anyone without the token gets the same "Not found" as an address that does not exist (the request is passed on).
// It returns emails and what each person did, to the admin's own Claude session; nothing is stored anywhere new.
import Database from 'better-sqlite3';
import { createHash, timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { DB_PATH, getDb } from './db.js';
import { PAGES_BY_ROUTE } from './admin.js';

// A short token or the .env.example placeholder never works (the same rule as ADMIN_TOKEN, src/server.js).
const readToken = () => { const t = process.env.ADMIN_READ_TOKEN || ''; return t.length >= 32 && !/change-me/i.test(t) ? t : ''; };
const digest = s => createHash('sha256').update(String(s)).digest();
const allowed = req => {
  const t = readToken(), given = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return !!(t && given) && timingSafeEqual(digest(given), digest(t));
};

// The same database file, opened so that it can only be read.
let ro;
export function readOnlyDb() {
  if (!ro) { getDb(); ro = new Database(DB_PATH, { readonly: true, fileMustExist: true }); }
  return ro;
}

// ---------- a page's HTML as text ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m));
// Growth's chart keeps its numbers in two JSON blocks: each line, day by day, this period and the one before.
function trendText(html) {
  const json = id => { try { return JSON.parse(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`).exec(html)[1]); } catch { return null; } };
  const data = json('trend-data'), days = json('trend-days');
  if (!data || !days) return '';
  return `<h3>Day by day</h3>${Object.values(data).map(s => `<p>${s.label}, this period: ${days.now.map((d, i) => `${d} ${s.now[i]}`).join(', ')}.</p><p>${s.label}, the period before: ${days.last.map((d, i) => `${d} ${s.last[i]}`).join(', ')}.</p>`).join('')}`;
}
export function pageText(html) {
  let t = String(html).replace(/^[\s\S]*?<div class="main">/, '');                                    // without the head and the sidebar
  t = t.replace(/<section class="box g3-trend">[\s\S]*?<\/section>/, m => m + trendText(m));
  t = t.replace(/<(script|style|svg|form|nav)\b[\s\S]*?<\/\1>/g, ' ');                                 // drawings, buttons, menus
  t = t.replace(/<div class="g3-(x|legend|hits)\b[^>]*>[\s\S]*?<\/div>/g, ' ').replace(/<tr[\s\S]*?<\/tr>/g, m => m.replace(/\n/g, ' '));   // the chart's axis; a table row on one line
  t = t.replace(/<a class="(btn|more|g3-out|cm)\b[^>]*>[\s\S]*?<\/a>|<p\b[^>]*(\shidden|class="crumbs")>[\s\S]*?<\/p>|<(span|i)\b[^>]*aria-hidden="true"[^>]*>[^<]*<\/\3>/g, ' ');   // links that only go somewhere, lines the page hides, initials
  t = t.replace(/<span class="g3-track" title="([^"]*)">[\s\S]*?<\/span>/g, '<span>Steps: $1</span>');   // the step track is only dots: say it
  t = t.replace(/<span class="g3-help"[^>]*data-tip="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, ' (Note: $1) ');   // what a card means, behind its ⓘ
  t = t.replace(/<span class="g4-v">(.*?)<\/span><span class="g4-was">(.*?)<\/span>([\s\S]*?)<span class="g4-k">(.*?)<\/span><span class="g4-r">(.*?)<\/span>/g, '$4: $1 ($2; $5) $3')
    .replace(/<em style[^>]*>(.*?)<\/em>/g, '(the biggest drop: $1 before this step)');   // a step: Signed up: 4 (was 2; 3% of visits)
  t = t.replace(/<a [^>]*href="\/admin\/people\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/g, '$2 (account $1)');
  t = t.replace(/<h1[^>]*>/g, '\n# ').replace(/<h2[^>]*>/g, '\n## ').replace(/<h3[^>]*>/g, '\n### ');
  t = t.replace(/<div class="k">([\s\S]*?)<\/div>/g, '$1: ').replace(/<div class="v">([\s\S]*?)<\/div>/g, '$1 ').replace(/<div class="s">([\s\S]*?)<\/div>/g, '($1)');   // a stat: Paying: 3 ($147 a month)
  t = t.replace(/<\/dt>/g, ': ').replace(/<\/t[dh]>|<\/span>\s*(?=<span)/g, ' | ').replace(/(?<!\| )<span class="d">/g, '. ').replace(/<li[^>]*>/g, '\n- ');
  t = t.replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d|section|dd|dl|summary|details|ul|ol|table)>/g, '\n').replace(/<[^>]+>/g, ' ');
  return decode(t).replace(/[ \t]+/g, ' ').replace(/ ([,.;:)])/g, '$1').replace(/\( /g, '(').replace(/\.\./g, '.').replace(/ ?\n ?/g, '\n').replace(/\n(- )?(\| ?)+/g, '\n$1').replace(/( ?[:|])+\n/g, '\n')
    .replace(/\n-\n/g, '\n').replace(/\n{2,}/g, '\n').replace(/\n(#+ )/g, '\n\n$1').trim();
}

// ---------- the tools ----------
const said = text => ({ content: [{ type: 'text', text }] });
async function page(route, { query = {}, params = {} } = {}) {
  const html = await PAGES_BY_ROUTE[route](readOnlyDb(), { token: '', query, params });
  return html ? pageText(html) : null;
}
const period = { days: z.union([z.literal(7), z.literal(30)]).optional().describe('7 (this week, the default) or 30 (this month)') };
const daysOf = a => (a.days === 30 ? { days: 30 } : {});

function buildServer() {
  const server = new McpServer({ name: 'openlandscape-admin', title: 'OpenLandscape admin', version: '0.1.0' }, {
    instructions: 'The live admin pages of OpenLandscape, as text. Read only: nothing here changes anything; the buttons (done, give Solo, mark as test, delete) stay on the pages at /admin. '
      + 'Each tool returns what its page shows right now. People are named by email, followed by their account number, which the person tool takes. Times are UTC. Test accounts and the admins\' own are left out of the numbers.',
  });
  const tool = (name, title, description, inputSchema, run) => server.registerTool(name, { title, description, inputSchema, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
    async args => { try { return said(await run(args)); } catch (e) { console.error('admin mcp', name, e); return { ...said(`${name} failed: ${e.message}`), isError: true }; } });

  tool('today', 'Today', 'What needs the admin now (orders, people left at checkout or near the allowance, messages, payment trouble, requests), what broke, the headline numbers, and one line per day for the last 14 days.',
    { done_lately: z.boolean().optional().describe('Also list what was marked done in the last 30 days, with notes') },
    a => page('/admin', { query: a.done_lately ? { done: '1' } : {} }));
  tool('people', 'People', 'Accounts, newest first (up to 500): when they joined, email and account number, plan, where they came from, when last seen, searches and follows. Give `q` to find by part of an email.',
    { q: z.string().max(100).optional().describe('Part of an email') },
    a => page('/admin/people', { query: { q: a.q || '' } }));
  tool('person', 'One person', 'One account in full: how they joined (why the account was made, the site that sent them, their first page), plan, emails, sign-ins, and everything they did, newest first (up to 300 lines). Ends with the account as recorded, for checking a source or first page that looks wrong. Give the account number or the email.',
    { id: z.number().int().positive().optional().describe('Account number'), email: z.string().max(200).optional().describe('Their full email') },
    async a => {
      const db = readOnlyDb();
      const u = a.id ? db.prepare('SELECT * FROM user WHERE id=?').get(a.id) : db.prepare('SELECT * FROM user WHERE lower(email)=lower(?)').get(String(a.email || '').trim());
      if (!u) return a.id || a.email ? 'No such account.' : 'Give an account number (id) or an email.';
      return `${await page('/admin/people/:id', { params: { id: u.id } })}\n\n## The account as recorded\n${Object.entries(u).filter(([k]) => k !== 'digest_token').map(([k, v]) => `${k}: ${v ?? ''}`).join('\n')}`;
    });
  tool('growth', 'Growth', 'Is it working, and where do people stop: visits, new accounts and the steps after (used it, came back, checkout, paid) against the period before, day by day; who to write to; each new person with source, first page and steps reached; where visits and accounts came from; Google search; first pages; PostHog (people, time on site, live now and who is signed in right now, clicks); countries; devices; emails and who came back.',
    period, a => page('/admin/growth', { query: daysOf(a) }));
  tool('interest', 'Interest', 'What signed-in people came looking for: searches that found nothing, the most active people, landscapes opened, drugs looked at, searches, what AI apps asked and why.',
    period, a => page('/admin/interest', { query: daysOf(a) }));
  tool('money', 'Money', 'Monthly revenue now, paying accounts, founding places, money taken each month, cancellations and failed renewals, and the last 200 payments (real apart from test).', {}, () => page('/admin/money'));
  tool('health', 'Health', 'Is anything broken: the hourly data update step by step, whether each source is current, emails sent and failed, disk and backups, bots stopped.', {}, () => page('/admin/health'));
  return server;
}

// Stateless Streamable HTTP, like /mcp (src/mcp.js). Without the token: next(), so the answer is the site's own "Not found".
export async function handleAdminMcp(req, res, next) {
  if (!allowed(req)) return next();
  res.set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex');
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close(); server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error('admin mcp', e);
    if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
  }
}
