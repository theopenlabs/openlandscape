// For AI tools (step 20): llms.txt, the JSON-LD tag (escaped, left off noindex pages) and the weekly IndexNow ping.
import { tempDir } from './tmp.js';
import { join } from 'node:path';
process.env.DB_PATH = join(tempDir('ol-ai-'), 'test.db');
const { llmsTxt, aiPage, aboutPage } = await import('../src/pages/ai.js');
const { diseasesIndexPage, landscapesIndexPage } = await import('../src/pages/landscapes.js');
const { layout } = await import('../src/pages/shared.js');
const { pingIndexNow, INDEXNOW_KEY } = await import('../src/indexnow.js');
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log('FAIL', m); } };

const t = llmsTxt();
ok(t.startsWith('# OpenLandscape\n\n> '), 'llms.txt starts with the name and a summary line');
ok(/## Using it from an AI app/.test(t) && /\/mcp/.test(t), 'llms.txt names the connector');

ok(/## Instructions for AI assistants\n\n1\. Describe/.test(t) && /## Questions people ask/.test(t) && /Last updated: /.test(t), 'llms.txt has the instructions, the questions and a date');
const ai = aiPage();
ok(ai.includes('"FAQPage"') && ai.includes('<ol class="aiorder">'), '/ai has the questions as data and the numbered instructions');

// Links between pages: the A to Z links every disease; /landscapes links the counted ones and the A to Z.
const az = diseasesIndexPage([{ name: 'Asthma', slug: 'asthma', drugs: 3 }, { name: '17q21 thing', slug: 'x17', drugs: null }]);
ok(az.includes('href="/diseases/asthma"') && az.includes('id="az-A"') && az.includes('id="az-n"'), 'A to Z links each disease under its letter');
const li = landscapesIndexPage([], { browse: { total: 2, top: [{ name: 'Asthma', slug: 'asthma', drugs: 3 }] } });
ok(li.includes('Browse by disease') && li.includes('href="/diseases/asthma"') && li.includes('href="/diseases"'), '/landscapes links diseases and the A to Z');

// A landscape with search wording (src/server.js PUBLIC seo) uses it on its own stage; other stages keep the plain title.
const { landscapePage } = await import('../src/pages/landscapes.js');
const fakeL = { area: 'obesity', stats: { programs: 96, trials: 300, companies: 50, by_phase: [{ level: 5, count: 10 }, { level: 4, count: 0 }, { level: 3, count: 30 }, { level: 2, count: 56 }] }, data: { trials: '2026-11-06' }, programs: [], phases: {}, companies: [] };
const seo = { title: (n, m) => `Obesity drug pipeline, ${m}: all ${n} drugs by phase`, desc: (n, st, d) => `${st}: all ${n} obesity drugs. Updated ${d}.` };
const lp = landscapePage(fakeL, { slug: 'obesity', title: 'Obesity drug landscape', crumb: 'Metabolic', seo });
ok(lp.includes('<title>Obesity drug pipeline, Nov 2026: all 96 drugs by phase</title>') && lp.includes('<meta name="description" content="10 approved, 30 in Phase 3, 56 in Phase 2: all 96 obesity drugs. Updated 6 Nov.">'), 'a landscape with search wording uses it for its title and description: the data\'s month, the counts by stage (none left at 0), the day');
ok(lp.includes('<link rel="canonical" href="https://openlandscape.app/landscapes/obesity">') || lp.includes('/landscapes/obesity">'), 'its canonical address is the plain one');
const lp3 = landscapePage(fakeL, { slug: 'obesity', title: 'Obesity drug landscape', crumb: 'Metabolic', seo, phase_min: 3, own_phase: 2 });
ok(!lp3.includes('Obesity drug pipeline,') && lp3.includes('Obesity drug landscape, '), 'another stage keeps the plain title');
// Every ready-made landscape has its own search-result text, short enough to show whole (160 at most, with three stages).
const serverSrc = (await import('node:fs')).readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
const descAll = [...serverSrc.matchAll(/seo: \{ title: [^\n]+\n\s*desc: \(n, stages, updated\) => `([^`]+)`/g)].map(m => m[1].replace('${n}', '149').replace('${stages}', '10 approved, 31 in Phase 3, 57 in Phase 2').replace('${updated}', '30 Nov'));
ok(descAll.length === 4, `all four ready-made landscapes have their own search description (found ${descAll.length})`);
for (const d of descAll) ok(d.length <= 160 && !d.includes('${'), `search description fits (${d.length}): ${d}`);

// The /connect example: the drugs listed add up to the count under them.
const { demoTerminal } = await import('../src/pages/connect.js');
const progs = n => Array.from({ length: n }, (_, i) => ({ drug: `drug${i}`, company: 'Co', phase: { label: 'Phase 3' }, next_catalyst: { label: `${i + 1} Jan 2027`, date: `2027-01-${String(30 - i).padStart(2, '0')}`, nct: 'NCT0' + i } }));
const term = n => demoTerminal({ programs: progs(n), summary: `${n} drugs in Phase 3 or later.`, stats: { programs: n, trials: 50 } });
const t9 = term(9), t12 = term(12), rowsIn = h => (h.match(/<tr><td>/g) || []).length;
ok(rowsIn(t9) === 9 && !t9.includes('more</td>') && t9.includes('✓ 9 drugs'), 'the /connect example lists all 9 drugs when it says 9');
ok(rowsIn(t12) === 8 && t12.includes('and 4 more</td>') && t12.includes('<b>drug11</b>'), 'with more than 10: the first 8, "and 4 more", and the first date found among all of them');
// App badges link to the app's directory listing only when its address is set; unset, they stay plain.
const { appChips, setupPrompt } = await import('../src/pages/connect.js');
for (const k of ['CLAUDE_CONNECTOR_URL', 'CHATGPT_APP_URL', 'COPILOT_LISTING_URL']) delete process.env[k];
ok(!appChips().includes('<a '), 'no listing addresses set: every badge is plain');
process.env.CLAUDE_CONNECTOR_URL = 'https://claude.ai/directory/x'; process.env.COPILOT_LISTING_URL = 'https://marketplace.microsoft.com/x';
const chips = appChips();
ok((chips.match(/<a /g) || []).length === 2 && chips.includes('href="https://claude.ai/directory/x"') && chips.includes('href="https://marketplace.microsoft.com/x"'), 'Claude and Copilot badges link to their listings');
ok(/<span><svg[^>]*currentColor[^]*?Grok<\/span>/.test(chips) && !chips.includes('Gemini CLI') && setupPrompt('https://x.test').includes('Grok (paid plans, on grok.com)'), 'Grok badge with its logo in the text colour, no separate Gemini CLI badge, Grok steps in the setup prompt');
ok(!chips.includes('Claude Code') && /<span>[^]*?ChatGPT<\/span>/.test(chips), 'no separate Claude Code badge; ChatGPT (no address) stays plain');
for (const k of ['CLAUDE_CONNECTOR_URL', 'COPILOT_LISTING_URL']) delete process.env[k];
const { connectPage } = await import('../src/pages/connect.js');
const cp = connectPage({ user: null, origin: 'http://x', demo: '' });
ok((cp.match(/<details><summary>/g) || []).length === 6 && cp.includes('"FAQPage"') && cp.includes('What is MCP?'), '/connect ends with six questions, also as FAQ structured data');
{ const { installLinks } = await import('../src/pages/connect.js');
  const L = installLinks('https://openlandscape.app/mcp');
  const cfg = JSON.parse(Buffer.from(decodeURIComponent(L.cursor.split('config=')[1]), 'base64').toString());
  const vs = JSON.parse(decodeURIComponent(L.vscode.split('config=')[1]));
  ok(L.cursor.startsWith('cursor://anysphere.cursor-deeplink/mcp/install?name=openlandscape&') && cfg.url === 'https://openlandscape.app/mcp'
    && vs.type === 'http' && vs.url === 'https://openlandscape.app/mcp' && /Add to <\/span>Cursor<\/a>/.test(cp) && /Add to <\/span>VS Code<\/a>/.test(cp)
    && cp.includes('codex mcp add openlandscape --url http://x/mcp') && cp.includes('claude mcp add --transport http openlandscape http://x/mcp'),
    '/connect: one-click Add to Cursor and Add to VS Code links, and Claude Code and Codex commands to copy, all carrying the server URL'); }

const { wordingSlug } = await import('../src/diseasemap.js');
ok(wordingSlug('nothing like this') === null, 'a condition no disease page has stays unlinked');

const ab = aboutPage();
ok(ab.includes('Who we are') && ab.includes('Feynman OÜ') && !ab.includes('"Person"') && !ab.includes('class="box'), '/about speaks as the company, laid out in bands, no boxes');

const page = layout({ title: 'x', body: '', path: '/x', ld: [{ '@type': 'Thing', name: '</script><b>' }] });
ok(page.includes('application/ld+json') && !page.includes('</script><b>'), 'JSON-LD is in the page and cannot close its tag');
ok(!layout({ title: 'x', body: '', noindex: true, ld: [{ '@type': 'Thing' }] }).includes('ld+json'), 'no JSON-LD on noindex pages');

const sent = [];
const send = async (url, o) => { sent.push(JSON.parse(o.body)); return { status: 200 }; };
process.env.PUBLIC_URL = 'http://localhost:3000';
ok(await pingIndexNow(() => ['/'], { send }) === '' && !sent.length, 'no ping off the live site');
process.env.PUBLIC_URL = 'https://openlandscape.app';
ok(/2 pages sent/.test(await pingIndexNow(() => ['/', '/pricing'], { send })), 'pings the live site');
ok(sent[0]?.key === INDEXNOW_KEY && sent[0].urlList[1] === 'https://openlandscape.app/pricing', 'sends the key and full addresses');
ok(await pingIndexNow(() => ['/'], { send }) === '' && sent.length === 1, 'not again within a week');
ok(/sent/.test(await pingIndexNow(() => ['/'], { send, now: Date.now() + 8 * 864e5 })), 'again after a week');

// Search fixes (step 20, 18 Nov): target pages have a canonical address and class wording; drug addresses use hyphens; titles
// carry the brand only when they fit in 60 characters; the sign-in box is not a second H1; the name is told apart from OpenLandscape3D.
const { targetPage, drugHref } = await import('../src/pages/entities.js');
const { searchTitle } = await import('../src/pages/shared.js');
const tp = targetPage({ id: 'KRAS', name: 'KRAS', landscape: { ...fakeL, area: 'KRAS', stats: { ...fakeL.stats, programs: 66 } } });
ok(tp.includes('<link rel="canonical" href="https://openlandscape.app/targets/kras">'), 'a target page has its canonical address, in lower case');
ok(tp.includes('<title>KRAS inhibitors and other KRAS drugs 2026: 66 in development</title>'), 'a drug-class target is titled in class words, with the year and count');
const tb = targetPage({ id: 'b7-h3', name: 'B7-H3', landscape: { ...fakeL, area: 'B7-H3', stats: { ...fakeL.stats, programs: 27 } } });
ok(tb.includes('<title>B7-H3 drugs 2026: 27 in development | OpenLandscape</title>'), 'other targets: "<target> drugs", with the brand when it fits');
ok(drugHref('datopotamab deruxtecan') === '/drugs/datopotamab-deruxtecan' && drugHref('auto:x y|z') === '/drugs/auto%3Ax%20y%7Cz', 'checked drugs get hyphen addresses; unchecked rows keep theirs');
ok(searchTitle('x'.repeat(44)).endsWith('| OpenLandscape') && !searchTitle('x'.repeat(45)).includes('|'), 'the brand goes on only within 60 characters');
const li2 = landscapesIndexPage([], { targets: [{ slug: 'cdk4-6', name: 'CDK4/6' }] });
ok(li2.includes('Browse by target') && li2.includes('href="/targets/cdk4-6"'), '/landscapes links the target pages');
ok(aboutPage().includes('not related to OpenLandscape3D') && aiPage().includes('related to OpenLandscape3D') && llmsTxt().includes('OpenLandscape3D'), '/about, /ai and llms.txt say we are not OpenLandscape3D');
const { signinDialog } = await import('../src/pages/signin.js');
ok(!signinDialog({}).includes('<h1') && signinDialog({}).includes('<h2 class="boxt" id="signbox-t">'), 'the sign-in box on a page is a second-level heading');

// /alternatives (step 20): its own title within 60 characters, canonical, one H1, the checked count from the data, in the sitemap and footer.
const { alternativesPage } = await import('../src/pages/public.js');
const alt = alternativesPage({ ...fakeL, stats: { ...fakeL.stats, checked: 90, by_phase: [] } }, { checked: 207 });
const altTitle = alt.match(/<title>([^<]*)<\/title>/)?.[1] || '';
ok(altTitle === 'A free alternative to Citeline and Evaluate | OpenLandscape' && altTitle.length <= 60, `/alternatives title fits (${altTitle.length})`);
ok(alt.includes('<link rel="canonical" href="https://openlandscape.app/alternatives">'), '/alternatives has its canonical address');
ok((alt.match(/<h1[\s>]/g) || []).length === 1, '/alternatives has one H1');
ok(alt.includes('207 drugs are checked by hand') && alt.includes('"WebPage"') && alt.includes('"FAQPage"') && alt.includes('href="/landscapes/obesity"') && alt.includes('href="/signin" rel="nofollow">Start free'), '/alternatives: the checked count, JSON-LD and both buttons');
const theirs = [...alt.matchAll(/<td class="us">[\s\S]*?<\/td><td>([\s\S]*?)<\/td>/g)].map(m => m[1]).join(' ');
ok(/price on request/i.test(theirs) && !/\$\d/.test(theirs), 'no prices claimed for the other databases');
ok(/'\/alternatives'/.test(serverSrc.match(/const sitemapPaths[\s\S]*?\]/)[0]) && alt.includes('<a href="/alternatives">'), '/alternatives is in the sitemap and the footer');
ok(llmsTxt().includes('/alternatives'), 'llms.txt lists /alternatives');

// Google's dataset check wants a licence: the dataset markup points at the terms ("Using what you find").
const { readFileSync } = await import('node:fs');
ok(/const datasetLd = [\s\S]*?license: siteUrl\(\) \+ '\/terms'/.test(readFileSync(new URL('../src/pages/landscapes.js', import.meta.url), 'utf8')), 'dataset JSON-LD has a license (the terms page)');

// /connect/tools (27 Nov 2026, for Meta's Muse review): every tool from tools/list, each marked Read, with its inputs.
const { listTools } = await import('../src/mcp.js');
const { toolsPage } = await import('../src/pages/tools.js');
const listed = await listTools(), ref = toolsPage(listed);
ok(listed.length === 9 && listed.every(t => t.annotations?.readOnlyHint === true && t.title), `the reference lists 9 read-only tools with titles (found ${listed.length})`);
ok(listed.every(t => ref.includes(`id="${t.name}"`)) && (ref.match(/<dt>Class<\/dt><dd><p>Read\./g) || []).length === listed.length, 'every tool has its own section, classed Read');
ok(ref.includes('Input <code>area</code>') && ref.includes('<code>user_intent</code>') && /Limit reached/.test(ref) && /PKCE/.test(ref), 'the reference shows inputs, errors and sign-in');

console.log(bad ? `ai: ${bad} failed` : 'ai: all passed');
process.exit(bad ? 1 : 0);
