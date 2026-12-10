// Token Launch Radar dashboard. Renders window.RADAR (written by main.ts from
// the same board as board.json, so page and board can never disagree).
// No network, no framework. State lives in the URL hash, so a view can be
// linked or screenshotted: #detail=<slug>, #cat=<category>, #chain=<chain>,
// #q=<search>, #watch=1, #sort=<key>.
'use strict';

const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => n >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B'
  : n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M'
  : n >= 1e3 ? '$' + Math.round(n / 1e3) + 'K' : '$' + Math.round(n);
const age = (d) => d === null ? '—' : d >= 730 ? (d / 365).toFixed(1) + 'y'
  : d >= 60 ? Math.round(d / 30.4) + 'mo' : d + 'd';

const state = { q: '', cat: '', chain: '', watch: false, sort: 'rank', detail: R.rows[0]?.slug ?? '' };
for (const part of location.hash.replace(/^#/, '').split('&')) {
  const [k, v] = part.split('=').map((x) => decodeURIComponent(x || ''));
  if (k === 'q') state.q = v;
  if (k === 'cat') state.cat = v;
  if (k === 'chain') state.chain = v;
  if (k === 'watch') state.watch = v === '1';
  if (k === 'sort') state.sort = v;
  if (k === 'detail') state.detail = v;
}

$('stamp').innerHTML =
  'snapshot <b>' + esc(R.as_of) + '</b><br>global peer multiple <b>' +
  R.global_multiple.toFixed(3) + '× TVL</b>';

const f = R.funnel;
$('funnel').innerHTML = [
  [f.protocols, 'protocols in the sealed snapshot'],
  [f.pre_token, 'record no token'],
  [f.screened_out, 'screened out: wrapped / staked / bridged / exchange'],
  [f.board, 'on the board, ranked by implied value'],
  [f.watchlist + ' / ' + f.watchlist, 'watchlist covered (the $50M floor)'],
].map(([n, label], i) =>
  (i ? '<div class="arrow">→</div>' : '') +
  '<div><b>' + esc(n) + '</b><span>' + esc(label) + '</span></div>').join('');

function fillSelect(id, values, allLabel, current) {
  $(id).innerHTML = '<option value="">' + allLabel + '</option>' +
    values.map((v) => '<option' + (v === current ? ' selected' : '') + '>' + esc(v) + '</option>').join('');
}
fillSelect('cat', [...new Set(R.rows.map((r) => r.category).filter(Boolean))].sort(), 'All categories', state.cat);
fillSelect('chain', [...new Set(R.rows.flatMap((r) => r.chains))].sort(), 'All chains', state.chain);
$('q').value = state.q;
$('watch').checked = state.watch;
$('sort').value = state.sort;

const maxImplied = Math.max(...R.rows.map((r) => r.implied_value_usd));

function visibleRows() {
  const q = state.q.trim().toLowerCase();
  const rows = R.rows.filter((r) =>
    (!state.watch || r.watchlist) &&
    (!state.cat || r.category === state.cat) &&
    (!state.chain || r.chains.includes(state.chain)) &&
    (!q || (r.name + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().includes(q)));
  const by = {
    rank: (a, b) => a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -999) - (a.change_7d ?? -999),
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
    band: (a, b) => (b.band_high_usd / b.band_low_usd) - (a.band_high_usd / a.band_low_usd),
  };
  return rows.sort(by[state.sort] || by.rank);
}

function growthCell(v) {
  if (v === null) return '<span class="flat">—</span>';
  const cls = v > 0.5 ? 'up' : v < -0.5 ? 'down' : 'flat';
  return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
}

function renderBoard() {
  const rows = visibleRows();
  $('count').textContent = rows.length + ' of ' + R.rows.length + ' shown';
  $('empty').hidden = rows.length > 0;
  $('rows').innerHTML = rows.map((r) =>
    '<tr data-slug="' + esc(r.slug) + '"' + (r.slug === state.detail ? ' class="sel"' : '') + '>' +
    '<td class="rank">' + r.rank + '</td>' +
    '<td class="name">' + esc(r.name) + (r.watchlist ? '<span class="tag">WATCHLIST</span>' : '') +
      '<small>records no token</small></td>' +
    '<td class="cat">' + esc(r.category || '—') + '</td>' +
    '<td class="chains">' + esc(r.chains.slice(0, 2).join(', ') || '—') +
      (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</td>' +
    '<td class="num">' + money(r.tvl_usd) + '</td>' +
    '<td class="num">' + growthCell(r.change_7d) + '</td>' +
    '<td class="num">' + age(r.age_days) + '</td>' +
    '<td class="num">' + r.model.peer_multiple.toFixed(3) + '×</td>' +
    '<td><span class="implied">' + money(r.implied_value_usd) + '</span>' +
      '<div class="bar"><i style="width:' + Math.max(2, 100 * r.implied_value_usd / maxImplied) + '%"></i></div></td>' +
    '<td class="band">' + money(r.band_low_usd) + ' – ' + money(r.band_high_usd) + '</td></tr>'
  ).join('');
  for (const tr of $('rows').querySelectorAll('tr')) {
    tr.addEventListener('click', () => { state.detail = tr.dataset.slug; sync(); });
  }
}

function renderDetail() {
  const r = R.rows.find((x) => x.slug === state.detail) || R.rows[0];
  if (!r) return;
  state.detail = r.slug;
  $('detail').innerHTML =
    '<h2>#' + r.rank + ' ' + esc(r.name) + (r.watchlist ? '<span class="tag">WATCHLIST</span>' : '') + '</h2>' +
    '<div class="sub">' + esc(r.category || 'Uncategorised') + ' · ' +
      esc(r.chains.join(', ') || 'chain unrecorded') + ' · records no token</div>' +
    '<div class="big">' + money(r.implied_value_usd) + '</div>' +
    '<div class="bandline">implied launch value · peer band ' +
      money(r.band_low_usd) + ' – ' + money(r.band_high_usd) + '</div>' +
    '<dl class="kv">' +
    '<dt>TVL</dt><dd>' + money(r.tvl_usd) + '</dd>' +
    '<dt>7-day TVL change</dt><dd>' + (r.change_7d === null ? 'unreported' : r.change_7d.toFixed(1) + '%') + '</dd>' +
    '<dt>Tracked since</dt><dd>' + esc(r.listed_at || 'unreported') + ' (' + age(r.age_days) + ')</dd>' +
    '<dt>Peer multiple</dt><dd>' + r.model.peer_multiple.toFixed(3) + '× TVL</dd>' +
    '<dt>Peer basis</dt><dd>' + esc(r.model.peer_basis) + '</dd>' +
    '<dt>Momentum × maturity × confidence</dt><dd>' + r.model.momentum_multiplier.toFixed(3) +
      ' × ' + r.model.maturity_multiplier.toFixed(3) + ' × ' +
      r.model.confidence_multiplier.toFixed(3) + '</dd></dl>' +
    '<p class="deriv">' + esc(r.model.derivation) + '</p>' +
    '<h3>How to farm it</h3><ol class="farm">' +
    r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>';
}

function sync() {
  const parts = [];
  if (state.q) parts.push('q=' + encodeURIComponent(state.q));
  if (state.cat) parts.push('cat=' + encodeURIComponent(state.cat));
  if (state.chain) parts.push('chain=' + encodeURIComponent(state.chain));
  if (state.watch) parts.push('watch=1');
  if (state.sort !== 'rank') parts.push('sort=' + state.sort);
  parts.push('detail=' + encodeURIComponent(state.detail));
  history.replaceState(null, '', '#' + parts.join('&'));
  renderBoard();
  renderDetail();
}

$('q').addEventListener('input', (e) => { state.q = e.target.value; sync(); });
$('cat').addEventListener('change', (e) => { state.cat = e.target.value; sync(); });
$('chain').addEventListener('change', (e) => { state.chain = e.target.value; sync(); });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; sync(); });
$('watch').addEventListener('change', (e) => { state.watch = e.target.checked; sync(); });

$('live').innerHTML = R.live.map((p) =>
  '<div><b>' + esc(p.name) + (p.symbol ? ' (' + esc(p.symbol) + ')' : '') + '</b>' +
  '<span>' + esc(p.category || '—') + ' · mcap ' + money(p.mcap_usd) +
  ' · TVL ' + money(p.tvl_usd) + ' · ' + p.multiple.toFixed(3) + '×</span></div>').join('');

$('source').textContent = 'Source: ' + R.source + '. Model: ' + R.model_version + '.';
// #farm=1 opens the detail panel at the farm plan (used for the detail screenshot).
const openAtFarm = /(^|&)farm=1/.test(location.hash.replace(/^#/, ''));
sync();
if (openAtFarm) {
  const panel = $('detail');
  const heading = panel.querySelector('h3');
  if (heading) panel.scrollTop = heading.offsetTop - 14;
}
