// Token Radar v5 — the dashboard's interactivity. No framework, no network:
// the page reads window.RADAR from data.js, which the program wrote from the
// same snapshot as the board. Every verdict re-runs in the browser when the
// capital or the airdrop share changes, from the same formulas the method tab
// states, so the page and the program always agree.

const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const fmtBig = (n) => {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
};
const fmtUsd = (n) => (n < 0 ? `-$${Math.abs(n).toFixed(2)}` : `$${n.toFixed(2)}`);
const fmtSigned = (n) => (n >= 0 ? `+${fmtUsd(n)}` : fmtUsd(n));
const fmtPct = (n) => (n === null || n === undefined ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`);
const fmtAge = (d) => {
  if (!d) return '—';
  if (d < 30) return `${d}d`;
  if (d < 365) return `${Math.floor(d / 30)}mo`;
  const y = Math.floor(d / 365);
  const m = Math.floor((d % 365) / 30);
  return m ? `${y}y ${m}mo` : `${y}y`;
};

const AIRDROP_SHARE_DEFAULT = 0.1;
const TBILL = 0.04;
const BRIDGE = 5;

/** Recompute a row's farm numbers at a capital and an airdrop share, with the
 *  same formulas the method tab states. The plan's steps stay the $1,000 plan;
 *  only the numbers move. */
function farmAt(row, capital, share) {
  const f = row.farm;
  const fees = f.feesUsd;
  const tbill = capital * TBILL * (f.holdDays / 365);
  const slice = (capital / (row.tvl + capital)) * share * row.implied;
  const net = slice - fees - tbill;
  const verdict = net > 0 ? 'FARM' : slice > fees ? 'THIN' : 'SKIP';
  const perHour = net / (f.timeMin / 60);
  return { fees, tbill, slice, net, verdict, perHour };
}

const state = {
  search: '',
  category: '',
  chain: '',
  verdict: '',
  minTvl: 0,
  capital: 1000,
  share: AIRDROP_SHARE_DEFAULT,
  sort: 'implied',
};

function visibleRows() {
  const q = state.search.trim().toLowerCase();
  let rows = R.rows.filter((r) => {
    if (q && !r.name.toLowerCase().includes(q)) return false;
    if (state.category && r.category !== state.category) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (state.minTvl && r.tvl < state.minTvl) return false;
    const f = farmAt(r, state.capital, state.share);
    if (state.verdict && f.verdict !== state.verdict) return false;
    return true;
  });
  const key = {
    implied: (r) => -r.implied,
    ev: (r) => -r.ev,
    net: (r) => -farmAt(r, state.capital, state.share).net,
    perhour: (r) => -farmAt(r, state.capital, state.share).perHour,
  }[state.sort];
  rows = [...rows].sort((a, b) => key(a) - key(b));
  return rows;
}

function renderBoard() {
  const rows = visibleRows();
  const cap = state.capital;
  const body = $('board-body');
  body.innerHTML = rows
    .map((r) => {
      const f = farmAt(r, cap, state.share);
      const watchOnly = f.verdict === 'SKIP' && r.rank <= 20;
      const rangePct = Math.max(0, Math.min(100, ((Math.log(r.impliedHi) - Math.log(r.implied)) / (Math.log(r.impliedHi) - Math.log(r.impliedLo))) * 100 || 50));
      return `<tr>
        <td>${r.rank}</td>
        <td><span class="name"><a href="#detail=${r.slug}">${esc(r.name)}</a></span>${r.onWatchlist ? '<span class="watch">WATCHLIST</span>' : ''}${watchOnly ? '<span class="watchonly">WATCH-ONLY</span>' : ''}<span class="sub">${esc(r.category)} &middot; ${r.chains.map(esc).join(', ')}</span></td>
        <td class="num">${fmtBig(r.tvl)}</td>
        <td class="num ${r.change7d === null ? '' : r.change7d >= 0 ? 'pos' : 'neg'}">${fmtPct(r.change7d)}</td>
        <td class="num">${fmtAge(r.ageDays)}</td>
        <td class="num"><strong>${fmtBig(r.implied)}</strong><span class="rangebar"><i style="left:${Math.max(0, rangePct - 25)}%;width:50%"></i></span><span class="sub">${fmtBig(r.impliedLo)}&ndash;${fmtBig(r.impliedHi)}</span></td>
        <td class="num">${(r.odds * 100).toFixed(0)}%<span class="sub">n=${r.oddsN}</span></td>
        <td class="num">${fmtBig(r.ev)}</td>
        <td class="num">${fmtUsd(f.slice)}</td>
        <td class="num ${f.net >= 0 ? 'pos' : 'neg'}"><strong>${fmtSigned(f.net)}</strong></td>
        <td class="num ${f.perHour >= 0 ? 'pos' : 'neg'}">${fmtSigned(f.perHour)}/h</td>
        <td><span class="badge ${f.verdict}">${f.verdict}</span><span class="sub">${fmtUsd(f.fees)} fees &middot; ${r.farm.holdDays}d</span></td>
      </tr>`;
    })
    .join('');
  const farmN = rows.filter((r) => farmAt(r, cap, state.share).verdict === 'FARM').length;
  $('resultline').textContent = `Showing ${rows.length} of ${R.rows.length} rows at $${cap.toLocaleString('en-US')} capital, ${(state.share * 100).toFixed(0)}% airdrop share — ${farmN} FARM.`;
  const sliceHead = document.querySelector('#board thead th:nth-child(9)');
  const netHead = document.querySelector('#board thead th:nth-child(10)');
  if (sliceHead) sliceHead.textContent = `$${cap >= 1000 ? (cap / 1000).toFixed(0) + 'K' : cap} slice`;
  if (netHead) netHead.textContent = 'Net of all costs';
}

function fillFilters() {
  const cats = [...new Set(R.rows.map((r) => r.category))].sort();
  $('f-category').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
  $('f-chain').innerHTML = '<option value="">All chains</option>' + chains.map((c) => `<option>${esc(c)}</option>`).join('');
  const bind = (id, key, parse) => {
    $(id).addEventListener('input', () => {
      state[key] = parse ? parse($(id).value) : $(id).value;
      renderBoard();
    });
  };
  bind('f-search', 'search');
  bind('f-category', 'category');
  bind('f-chain', 'chain');
  bind('f-verdict', 'verdict');
  bind('f-tvl', 'minTvl', Number);
  bind('f-capital', 'capital', Number);
  bind('f-share', 'share', Number);
  bind('f-sort', 'sort');
}

function renderLive() {
  $('live-body').innerHTML = R.liveTokens
    .map((p, i) => `<tr><td>${i + 1}</td><td><span class="name">${esc(p.name)}</span></td><td>${esc(p.category)}</td><td class="num">${fmtBig(p.tvl)}</td><td class="num">${fmtBig(p.mcap)}</td><td class="num ${p.change7d === null ? '' : p.change7d >= 0 ? 'pos' : 'neg'}">${fmtPct(p.change7d)}</td></tr>`)
    .join('');
}

function renderSetAside() {
  $('setaside-body').innerHTML = R.setAside
    .map((p) => `<tr><td><span class="name">${esc(p.name)}</span></td><td>${esc(p.category)}</td><td class="num">${fmtBig(p.tvl)}</td><td>${esc(p.reason)}</td></tr>`)
    .join('');
}

function showTab(name) {
  for (const t of ['board', 'live', 'setaside', 'method']) {
    $(`tab-${t}`).classList.toggle('hidden', t !== name);
  }
  for (const b of document.querySelectorAll('.tab')) {
    b.classList.toggle('active', b.dataset.tab === name);
  }
}

// ------------------------------------------------------------------ detail view

function renderDetail(slug) {
  const r = R.rows.find((x) => x.slug === slug);
  const view = $('detail-view');
  if (!r) {
    view.innerHTML = `<p class="backlink"><a href="#">&larr; Back to the board</a></p><p>No protocol with that slug is on the board.</p>`;
    return;
  }
  const f = r.farm;
  const v = R.validation;
  const curve = Math.exp(v.a + v.b * Math.log(r.tvl));
  const afterOffset = curve * Math.exp(r.offset);
  const afterGrowth = afterOffset * r.growthF;
  const afterMaturity = afterGrowth * r.maturityF;
  const siblingF = r.sibling ? 0.5 : 1;
  const peers = R.rows.filter((x) => x.category === r.category && x.slug !== r.slug).slice(0, 5);
  const caps = [150, 1000, 10000];
  const shares = [0.05, 0.1, 0.2];
  const sens = [];
  for (const c of caps) {
    for (const s of shares) {
      const x = farmAt(r, c, s);
      sens.push({ c, s, net: x.net, verdict: x.verdict });
    }
  }
  view.innerHTML = `
    <p class="backlink"><a href="#">&larr; Back to the board</a></p>
    <div class="detail-head"><h1>${esc(r.name)}</h1><span class="badge ${f.verdict}">${f.verdict}</span>${r.onWatchlist ? '<span class="watch">WATCHLIST</span>' : ''}<span class="detail-sub">Rank ${r.rank} of ${R.rows.length} &middot; bootstrap range ${r.rankLo}&ndash;${r.rankHi} over ${v.bootN} refits (median ${r.rankMed})</span></div>
    <p class="detail-sub">${esc(r.category)} &middot; ${r.chains.map(esc).join(', ')} &middot; TVL ${fmtBig(r.tvl)} &middot; 7-day ${fmtPct(r.change7d)} &middot; no token for ${fmtAge(r.ageDays)}</p>
    <div class="kpi-grid">
      <div class="kpi"><span class="kpi-num">${fmtBig(r.implied)}</span><span class="kpi-label">implied value (band ${fmtBig(r.impliedLo)}&ndash;${fmtBig(r.impliedHi)})</span></div>
      <div class="kpi"><span class="kpi-num">${(r.odds * 100).toFixed(0)}%</span><span class="kpi-label">launch odds, ${esc(r.category)} (n=${r.oddsN})</span></div>
      <div class="kpi"><span class="kpi-num">${fmtBig(r.ev)}</span><span class="kpi-label">expected value (implied &times; odds)</span></div>
      <div class="kpi"><span class="kpi-num">${fmtSigned(f.netUsd)}</span><span class="kpi-label">net at $1,000, 10% share</span></div>
      <div class="kpi"><span class="kpi-num">${fmtSigned(f.netUsd / (f.timeMin / 60))}/h</span><span class="kpi-label">pay per hands-on hour</span></div>
    </div>
    <section class="build">
      <h2>How ${fmtBig(r.implied)} is built</h2>
      <p>Each line multiplies the last. Recomputed on this page from the snapshot values above, with the fitted coefficients ln(mcap) = ${v.a.toFixed(4)} + ${v.b.toFixed(4)} &middot; ln(TVL).</p>
      <table><tbody>
        <tr><td>Size curve: exp(${v.a.toFixed(2)} + ${v.b.toFixed(3)} &middot; ln(${fmtBig(r.tvl)}))</td><td>${fmtBig(curve)}</td></tr>
        <tr><td>Category offset (${esc(r.category)}): &times; ${Math.exp(r.offset).toFixed(3)}</td><td>${fmtBig(afterOffset)}</td></tr>
        <tr><td>Growth factor (7-day ${fmtPct(r.change7d)}): &times; ${r.growthF.toFixed(3)}</td><td>${fmtBig(afterGrowth)}</td></tr>
        <tr><td>Maturity factor (${fmtAge(r.ageDays)} with no token): &times; ${r.maturityF.toFixed(3)}</td><td>${fmtBig(afterMaturity)}</td></tr>
        ${r.sibling ? `<tr><td>Sibling discount (same team as a watchlist protocol): &times; 0.5</td><td>${fmtBig(afterMaturity * 0.5)}</td></tr>` : ''}
        <tr><td><strong>Implied value</strong></td><td><strong>${fmtBig(r.implied)}</strong></td></tr>
        <tr><td>Launch odds (${esc(r.category)}, n=${r.oddsN})</td><td>${(r.odds * 100).toFixed(0)}%</td></tr>
        <tr><td><strong>Expected value</strong></td><td><strong>${fmtBig(r.ev)}</strong></td></tr>
      </tbody></table>
      <p>Launch odds ${(r.odds * 100).toFixed(0)}%: ${r.oddsN} protocols in ${esc(r.category)} were counted, and the rate is shrunk toward the overall ${(R.odds.overall * 100).toFixed(0)}% so a small category never claims 0% or 100%. The expected net at $1,000 is ${fmtSigned(f.expectedNetUsd)} (the slice if it launches, times the odds, minus fees and the Treasury-bill cost). The farm verdict uses the fitted value, not the expected one: the plan answers what the farm pays if the token launches at the fitted value.</p>
      <h2>Peers in ${esc(r.category)}</h2>
      <table><thead><tr><th>Protocol</th><th>TVL</th><th>Implied value</th><th>Verdict at $1,000</th></tr></thead><tbody>
      ${peers.map((p) => `<tr><td><span class="name"><a href="#detail=${p.slug}">${esc(p.name)}</a></span></td><td class="num">${fmtBig(p.tvl)}</td><td class="num">${fmtBig(p.implied)}</td><td><span class="badge ${p.farm.verdict}">${p.farm.verdict}</span></td></tr>`).join('')}
      </tbody></table>
    </section>
    <section class="plan">
      <h2>The farm plan: ${f.nTx} transactions, ${fmtUsd(f.feesUsd)} in fees, ${f.timeMin} minutes</h2>
      <p>Best chain ${esc(f.bestChain)} ($${f.gasUsd.toFixed(2)} per transaction). Bridge $5.00 flat. Hold ${f.holdDays} days. Treasury-bill cost at $1,000: ${fmtUsd(f.tbillUsd)}. Slice at $1,000 and a 10% airdrop share: ${fmtUsd(f.sliceUsd)}. Net: ${fmtSigned(f.netUsd)}. ${f.robust ? 'ROBUST: the net stays positive at the low end of the value band.' : 'Not robust: at the low end of the value band the net is ' + fmtSigned(f.netLowUsd) + '.'} Break-even capital: ${fmtBig(f.breakevenUsd)}.</p>
      <ol>${f.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
      <h2>Sensitivity: net at each capital and airdrop share</h2>
      <div class="sens">${sens.map((x) => `<div><b class="${x.net >= 0 ? 'pos' : 'neg'}">${fmtSigned(x.net)}</b>$${x.c.toLocaleString('en-US')} at ${(x.s * 100).toFixed(0)}% &middot; ${x.verdict}</div>`).join('')}</div>
    </section>`;
}

function route() {
  const hash = location.hash || '';
  const detail = hash.match(/^#detail=([\w-]+)/);
  if (detail) {
    $('main-view').classList.add('hidden');
    $('detail-view').classList.remove('hidden');
    renderDetail(detail[1]);
    window.scrollTo(0, 0);
    return;
  }
  $('detail-view').classList.add('hidden');
  $('main-view').classList.remove('hidden');
  if (hash === '#farm') {
    state.verdict = 'FARM';
    $('f-verdict').value = 'FARM';
    showTab('board');
  } else if (hash === '#method') {
    showTab('method');
  }
  renderBoard();
  window.scrollTo(0, 0);
}

for (const b of document.querySelectorAll('.tab')) {
  b.addEventListener('click', () => showTab(b.dataset.tab));
}
window.addEventListener('hashchange', route);

fillFilters();
renderLive();
renderSetAside();
route();
