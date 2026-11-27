// Personal check-in emails from the founder (25 Nov 2026): the notes the founder used to write by hand after looking at Growth, now sent by
// the hourly timer. Plain, from the founder's own address, replies go straight to them; no logo band and no List-Unsubscribe header (so Gmail shows
// no big Unsubscribe button), but one small grey line under the signature unsubscribes from everything (/unsubscribe/all,
// as the welcome email), and someone who unsubscribed from everything gets none. Three of them, each at most once per person:
//   checkin_used   about a day after sign-up, if they used it: "I saw you looked up X. Did it find what you needed?"
//   checkin_quiet  about 3 days after sign-up, if they did nothing: "Did OpenLandscape work for you?" and three questions
//   checkin_limit  an hour or more after Free's drug allowance stopped them: Solo free for 14 days, and a 15-minute call
// A person gets either checkin_used or checkin_quiet, never both, and neither once the allowance has stopped them (the limit
// email asks the same).
// The first two go out at the hour of day they signed up (they were awake then), so nobody gets one at 3 at night.
//
// CHECKINS on the server decides who gets them: unset = nobody; "copy" = every one goes to the founder only, marked as a copy, and
// no Solo is given; "on" = to the person, with a blind copy to the founder so the thread is in their inbox when they reply.
// Only accounts made (and allowance stops) from the day CHECKINS was first set: turning it on never mails old accounts.
import { getDb } from './db.js';
import * as Q from './query.js';
import { sendPersonal } from './mail.js';
import { isPaid } from './auth.js';
import { esc } from '../web/table.js';
import { PUBLIC, BRAND } from './mailhtml.js';
import { unsubscribeUrl } from './digest.js';

const ME = process.env.CHECKIN_FROM || 'lush@openlandscape.app';
const DASH = process.env.DASHBOARD_URL || PUBLIC + '/app';
const SOLO_DAYS = 14;
const KINDS = ['checkin_used', 'checkin_quiet', 'checkin_limit'];
const H = 36e5;
const mode = () => (['copy', 'on'].includes(process.env.CHECKINS) ? process.env.CHECKINS : '');
const time = s => Date.parse(String(s).replace(' ', 'T') + (String(s).length <= 19 ? 'Z' : ''));
const dayAfter = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const longDay = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });   // 8 December
const aiApp = u => (String(u.came_from || '').startsWith('ai:') ? u.came_from.slice(3) || 'your AI app' : '');
const both = a => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '');

// What someone looked up, in their own words: searches, landscapes and an AI app's lookups (not whoami/show). At most two,
// the most asked first; anything long (a pasted sentence) is left out rather than quoted back at them.
export function topicsOf(userId) {
  const rows = getDb().prepare("SELECT kind, detail FROM usage WHERE user_id=? AND kind IN ('search','landscape','mcp') ORDER BY id").all(userId);
  const count = new Map();
  for (const r of rows) {
    let t = r.detail || '';
    if (r.kind === 'mcp') {
      if (/^(whoami|show)\b/.test(t)) continue;
      const m = t.match(/"(?:area|query|name)":"([^"]+)"/);
      if (!m) continue;
      t = m[1];
    }
    t = t.trim();
    if (!t || t.length > 40) continue;
    const k = t.toLowerCase(), c = count.get(k);
    count.set(k, c ? { ...c, n: c.n + 1 } : { t, n: 1 });
  }
  return [...count.values()].sort((a, b) => b.n - a.n).slice(0, 2).map(c => c.t);
}
// Whether they used it at all: the topics above, or pages, downloads, follows, an AI lookup.
const usedIt = id => !!getDb().prepare(`SELECT 1 FROM usage WHERE user_id=? AND (kind IN ('search','landscape','page','csv','follow')
  OR (kind='mcp' AND detail NOT LIKE 'whoami%' AND detail NOT LIKE 'show %')) LIMIT 1`).get(id);

// ---------- the three emails: subject, plain text and the same as simple HTML ----------
// The founder's own Gmail signature: the logo, a grey line, name, title, the site and LinkedIn.
const LINKEDIN = 'https://www.linkedin.com/in/lushanemugunthan/';
const SIGN = ['Lush', `Founder, ${BRAND}`, PUBLIC.replace(/^https?:\/\//, '')];
function letter(u, subject, paras, { list = null, after = 0 } = {}) {
  const unsub = unsubscribeUrl(u, 'all');
  const text = ['Hi,', ...paras.slice(0, after || paras.length), ...(list ? [list.map((l, i) => `${i + 1}. ${l}`).join('\n')] : []), ...(after ? paras.slice(after) : []),
    [...SIGN, `LinkedIn: ${LINKEDIN}`].join('\n'), `Don't want notes like this? Unsubscribe: ${unsub}`].join('\n\n');
  const p = s => `<p style="margin:0 0 16px">${s}</p>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:21px;color:#222222">${p('Hi,')}`
    + paras.slice(0, after || paras.length).map(x => p(esc(x).replace(/\n/g, '<br>'))).join('')
    + (list ? `<ol style="margin:0 0 16px;padding-left:28px">${list.map(l => `<li>${esc(l)}</li>`).join('')}</ol>` : '')
    + (after ? paras.slice(after).map(x => p(esc(x).replace(/\n/g, '<br>'))).join('') : '')
    + `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:28px"><tr>`
    + `<td valign="middle" style="padding:0 18px 0 0"><img src="${PUBLIC}/img/mail-logo.png" width="64" height="64" alt="${esc(BRAND)}" style="display:block;border:0;border-radius:12px"></td>`
    + `<td valign="middle" style="padding:2px 0 2px 18px;border-left:3px solid #E6E3DE;font-size:15px;line-height:23px">`
    + `<b style="font-size:17px;color:#1C1A17">Lush</b><br><span style="color:#5F5B55">Founder, ${esc(BRAND)}</span><br>`
    + `<a href="${PUBLIC}" style="color:#1C1A17;text-decoration:underline">${esc(SIGN[2])}</a> <span style="color:#B5B0A8">&nbsp;·&nbsp;</span> `
    + `<a href="${LINKEDIN}" style="color:#1C1A17;text-decoration:underline">LinkedIn</a></td></tr></table>`
    + `<p style="margin:28px 0 0;font-size:12px;line-height:18px;color:#9A958E">Don't want notes like this? <a href="${esc(unsub)}" style="color:#9A958E;text-decoration:underline">Unsubscribe</a></p></div>`;
  return { to: u.email, subject, text, html };
}

export function buildUsed(u) {
  const topics = topicsOf(u.id), app = aiApp(u);
  const saw = topics.length ? (app ? `I saw you asked ${app} about ${both(topics)}.` : `I saw you looked up ${both(topics)}.`)
    : app ? `I saw you connected it to ${app}.` : 'I saw you had a look around.';
  return letter(u, `Did ${BRAND} find what you needed?`, [
    `I'm Lush, I built ${BRAND}. ${saw} Thank you for trying it!`,
    `Quick question: did it find what you were after? I read every reply myself, and if something was missing or wrong, I'd like to fix it.`,
  ]);
}

export function buildQuiet(u) {
  const app = aiApp(u);
  const tryIt = app ? `If you haven't tried it yet, ask ${app}:\n"Using ${BRAND}, what's in phase 2 and 3 for obesity, and what reads out in the next six months?"`
    : `If you haven't tried it yet, pick a disease or a target and you get every drug in active trials for it: ${DASH}/welcome`;
  return letter(u, `Did ${BRAND} work for you?`, [
    `I'm Lush from ${BRAND}. I saw you signed up a few days ago${app ? ` through ${app}` : ''}, but it looks like you didn't get to run a search. I want to check that nothing broke on our side.`,
    'Would you mind answering any of these? One line each is plenty.',
    tryIt,
    "If you hit a problem, tell me and I'll fix it. Just reply here, it comes straight to me.",
    'Thanks,',
  ], { list: ['What made you want to try it?', 'Did something get in the way, like setup, an error, or not knowing where to start?', 'Is there anything that would make it worth coming back to?'], after: 2 });
}

export function buildLimit(u, until) {
  return letter(u, `Your ${BRAND} limit`, [
    `I'm Lush from ${BRAND}. I noticed you ran into the free limit, so lists are only showing the top 20 for you now. Sorry about that, it kicks in fast if you go through several diseases.`,
    `I've upgraded your account to our paid Solo plan until ${longDay(until)}, free and with no card needed. Every list now shows in full again, so you can carry on where you left off.`,
    "Would you be up for a 15-minute call sometime this week? I'd love to hear what you're working on and what's missing. You'd be one of the first people shaping where this goes. Just reply with a couple of times that suit you (and your time zone), and I'll send a link.",
    "If a call is too much, just reply with a line on what you were looking for. That helps a lot too.",
  ]);
}

// ---------- who is due, and sending ----------
// The first day CHECKINS was set (kept in meta): accounts and stops before it are never mailed.
function startDay(db) {
  let d = db.prepare("SELECT v FROM meta WHERE k='checkins_from'").pluck().get();
  if (!d) { d = new Date().toISOString().slice(0, 19).replace('T', ' '); db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('checkins_from', ?)").run(d); }
  return d;
}
// Within two hours after the hour of day they signed up.
const theirHour = (u, now) => (now.getUTCHours() - new Date(time(u.created_at)).getUTCHours() + 24) % 24 <= 2;

// What is due for one person now: { kind, build } or null.
export function dueFor(u, now = new Date(), start = '') {
  const db = getDb();
  const had = new Set(db.prepare(`SELECT kind FROM mail_log WHERE user_id=? AND kind IN (${KINDS.map(() => '?').join(',')})`).pluck().all(u.id, ...KINDS));
  if (u.test || (u.digest_off && u.news_off)) return null;
  // The limit: Free, stopped since the start, never had Solo given or paid, and the admin has not already dealt with it on Today.
  const stop = db.prepare("SELECT max(at) FROM usage WHERE user_id=? AND kind='drugs_stopped'").pluck().get(u.id);
  if (!had.has('checkin_limit') && !isPaid(u) && !u.solo_until) {
    const paidOnce = db.prepare('SELECT 1 FROM payment WHERE user_id=? OR lower(email)=lower(?)').get(u.id, u.email);
    const handled = stop && db.prepare("SELECT 1 FROM follow_up WHERE user_id=? AND kind='allowance' AND done_at >= ?").get(u.id, stop);
    if (stop && stop >= start && now - time(stop) >= H && !paidOnce && !handled) return { kind: 'checkin_limit' };
  }
  // Stopped by the allowance at all: the limit email (or the admin, by hand) covers it, so no first check-in.
  if (had.size || stop || u.created_at < start) return null;
  const age = (now - time(u.created_at)) / H;
  if (age > 10 * 24 || !theirHour(u, now)) return null;
  const used = usedIt(u.id);
  if (used && age >= 20) return { kind: 'checkin_used' };
  if (!used && age >= 68) return { kind: 'checkin_quiet' };
  return null;
}

// The hourly timer (src/digest.js runMail). `preview`: build and return what is due, send and change nothing.
export async function runCheckins({ now = new Date(), preview = false } = {}) {
  const m = mode(), out = { sent: 0, due: [] };
  if (!m && !preview) return out;
  const db = getDb(), start = m ? startDay(db) : db.prepare("SELECT v FROM meta WHERE k='checkins_from'").pluck().get() || '';
  for (const u of db.prepare('SELECT * FROM user ORDER BY id').all()) {
    const due = dueFor(u, now, start);
    if (!due) continue;
    const until = dayAfter(Q.today(), SOLO_DAYS);
    const d = due.kind === 'checkin_used' ? buildUsed(u) : due.kind === 'checkin_quiet' ? buildQuiet(u) : buildLimit(u, until);
    if (preview) { out.due.push({ kind: due.kind, ...d }); continue; }
    const copy = m === 'copy';
    // The log row first, so two timers never both send it; a failed send takes it out again.
    const id = db.prepare('INSERT INTO mail_log (user_id, kind, day, ref) VALUES (?,?,?,?)').run(u.id, due.kind, Q.today(), copy ? '{"copy":1}' : null).lastInsertRowid;
    try {
      if (copy) {
        const note = `Copy only: not sent to ${u.email}${due.kind === 'checkin_limit' ? ', and no Solo was given' : ''}. (CHECKINS=copy on the server.)`;
        await sendPersonal({ from: ME, to: ME, subject: `[Copy] ${d.subject} (for ${u.email})`, text: `${note}\n\n---\n\n${d.text}`,
          html: `<p style="font-family:Arial,sans-serif;font-size:13px;color:#77736D;margin:0 0 16px">${esc(note)}</p><hr style="border:0;border-top:1px solid #E6E3DE;margin:0 0 16px">${d.html}`, kind: due.kind });
      } else {
        if (due.kind === 'checkin_limit') db.prepare("UPDATE user SET plan='solo', solo_until=? WHERE id=? AND plan='free'").run(until, u.id);
        await sendPersonal({ from: ME, bcc: ME, ...d, kind: due.kind });
      }
      out.sent++;
    } catch (e) {
      db.prepare('DELETE FROM mail_log WHERE id=?').run(id);
      if (due.kind === 'checkin_limit' && !copy) db.prepare("UPDATE user SET plan='free', solo_until=NULL WHERE id=? AND solo_until=?").run(u.id, until);
      console.error('checkin', u.email, e.message);
    }
  }
  return out;
}
