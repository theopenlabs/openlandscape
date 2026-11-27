// The admin pages' small interactions (src/admin.js). Growth: a step of the funnel at the top shows only the new people who reached it;
// the trend's four numbers switch the chart, and pointing at a day shows it next to the same day of the period before; tabs inside a
// card switch what it shows. Without scripts the chart shows visits and each card its first tab.
const steps = document.querySelectorAll('.g4-col.pick');
const bar = document.querySelector('.g3-filter');
if (steps.length && bar) {
  const rows = document.querySelectorAll('.g3-people li[data-s]'), none = document.querySelector('.g3-empty');
  const pick = el => {
    const on = el && el.getAttribute('aria-pressed') !== 'true', i = el ? +el.dataset.step : 0;
    let shown = 0;
    steps.forEach(s => s.setAttribute('aria-pressed', String(on && s === el)));
    rows.forEach(r => { const ok = !on || i === 1 || r.dataset.s[i - 2] === '1'; r.hidden = !ok; if (ok) shown++; });
    bar.hidden = !on;
    if (none) none.hidden = shown > 0;
    if (on) { bar.querySelector('[data-fname]').textContent = el.querySelector('.g4-k').textContent; document.getElementById('new').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  };
  steps.forEach(s => {
    s.addEventListener('click', () => pick(s));
    s.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(s); } });
  });
  bar.querySelector('[data-fclear]').addEventListener('click', e => { e.preventDefault(); const on = document.querySelector('.g4-col[aria-pressed="true"]'); if (on) pick(on); });
}
const trendData = document.getElementById('trend-data');
if (trendData) {
  const data = JSON.parse(trendData.textContent), days = JSON.parse(document.getElementById('trend-days').textContent);
  const kpis = document.querySelectorAll('.g3-kpi'), charts = document.querySelectorAll('.g3-chart [data-series]'), tip = document.querySelector('.g3-tip'), hits = document.querySelectorAll('.g3-hits span');
  let cur = 'visits';
  kpis.forEach(b => b.addEventListener('click', () => {
    cur = b.dataset.series;
    kpis.forEach(k => k.setAttribute('aria-selected', String(k === b)));
    charts.forEach(c => c.toggleAttribute('hidden', c.dataset.series !== cur));   // an <svg> has no .hidden
  }));
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  hits.forEach(h => {
    h.addEventListener('mouseenter', () => {
      const i = +h.dataset.i, d = data[cur];
      if (!d) return;
      tip.innerHTML = `<b>${esc(days.now[i])}: ${esc(d.now[i])}</b><span>${esc(days.last[i])}: ${esc(d.last[i])}</span><span>${esc(d.label)}</span>`;
      tip.style.left = Math.min(92, Math.max(8, (i / Math.max(1, hits.length - 1)) * 100)) + '%'; tip.hidden = false;
    });
    h.addEventListener('mouseleave', () => { tip.hidden = true; });
  });
}
document.addEventListener('click', e => {
  const b = e.target.closest('.g3-tabs [data-tab]');
  if (!b) return;
  const name = b.dataset.tabs;
  document.querySelectorAll(`[data-tabs="${name}"]`).forEach(x => x.setAttribute('aria-selected', String(x === b)));
  document.querySelectorAll(`[data-pane^="${name}:"]`).forEach(p => { p.hidden = p.dataset.pane !== `${name}:${b.dataset.tab}`; });
});
// Today's "⋯" menus: Add a note opens the row's note field; a click elsewhere or Escape closes an open menu.
document.addEventListener('click', e => {
  const add = e.target.closest('[data-note]');
  if (add) { const f = add.closest('form'), i = f.querySelector('.nnote'); i.hidden = false; add.closest('details').open = false; i.focus(); return; }
  document.querySelectorAll('.adm details.pm[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; });
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') document.querySelectorAll('.adm details.pm[open]').forEach(d => { d.open = false; }); });
// Review: J and K move between items, P and D press Publish and Dismiss on the one you are on (the buttons say which).
const cards = [...document.querySelectorAll('.adm .rv[tabindex]')];
if (cards.length) document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input,textarea,select')) return;
  const i = cards.indexOf(document.activeElement.closest?.('.rv'));
  const go = c => { if (c) { c.focus(); c.scrollIntoView({ block: 'center', behavior: 'smooth' }); } };
  if (e.key === 'j') go(cards[i + 1] || cards[0]);
  else if (e.key === 'k') go(cards[Math.max(0, i - 1)]);
  else if ((e.key === 'p' || e.key === 'd') && i >= 0) { const b = cards[i].querySelector(`[data-key="${e.key}"]`); if (b) { cards[i].classList.add('done'); b.click(); } }
});
