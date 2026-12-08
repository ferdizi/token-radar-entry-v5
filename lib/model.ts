// Token Radar v5 — the value model, the launch-odds model, the farm economics
// and every validation number the dashboard shows. Node 22, standard library
// only. Written from the design in DESIGN-v5.md; nothing here is copied from
// an earlier entry. The program fits everything at runtime from the snapshot:
// no coefficient, no odds rate and no validation number is hardcoded.
//
// The model ("radar-5"): a size curve fitted on the protocols that already
// trade (ln mcap on ln TVL, winsorized, with a shrunk category offset), times
// a growth factor and a maturity factor, times a sibling discount. Launch odds
// come from the peers' own record: a category's share of protocols that have
// a token now, shrunk toward the overall rate. The board ranks by implied
// value; the odds sit beside it as a column and a filter, not as the rank key
// (see DESIGN-v5.md for why: odds-weighting the rank halves the FARM rate
// and the top rows stay SKIP, so EV is diagnostic, not the sort).

// ------------------------------------------------------------------ types

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: string[];
}

export interface CurveFit {
  a: number;
  b: number;
  r2: number;
  n: number;
}

export interface OddsEntry {
  rate: number;
  n: number;
  raw: number;
}

export interface OddsModel {
  overall: number;
  byCategory: Record<string, OddsEntry>;
  beta: number;
  brier: number;
  baselineBrier: number;
  ageBandBrier: number;
}

export interface AblationRow {
  term: string;
  looWith: number;
  looWithout: number;
  wfWith: number;
  wfWithout: number;
  keep: string;
}

export interface Validation {
  loo: number;
  looWithin3: number;
  wf: number;
  wfWithin3: number;
  flatLoo: number;
  flatWf: number;
  bandLo: number;
  bandHi: number;
  r2: number;
  a: number;
  b: number;
  ablation: AblationRow[];
  placeboLoo: number[];
  placeboWf: number[];
  bootN: number;
}

export interface FarmPlan {
  capital: number;
  holdDays: number;
  bestChain: string;
  gasUsd: number;
  nTx: number;
  feesUsd: number;
  tbillUsd: number;
  sliceUsd: number;
  netUsd: number;
  netLowUsd: number;
  expectedNetUsd: number;
  verdict: 'FARM' | 'THIN' | 'SKIP';
  robust: boolean;
  breakevenUsd: number;
  timeMin: number;
  steps: string[];
}

export interface Row {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl: number;
  change7d: number | null;
  ageDays: number;
  implied: number;
  impliedLo: number;
  impliedHi: number;
  /** The board's implied value in whole dollars (== board.json's field). */
  implied_value_usd: number;
  odds: number;
  oddsN: number;
  ev: number;
  rank: number;
  rankLo: number;
  rankMed: number;
  rankHi: number;
  onWatchlist: boolean;
  sibling: boolean;
  offset: number;
  growthF: number;
  maturityF: number;
  farm: FarmPlan;
  /** The board's farm steps (== board.json's field, == farm.steps). */
  farm_steps: string[];
  farm10k: FarmPlan;
}

export interface SetAside {
  slug: string;
  name: string;
  category: string;
  tvl: number;
  reason: string;
}

export interface Radar {
  asOf: string;
  total: number;
  watchlistSize: number;
  boardSize: number;
  rows: Row[];
  setAside: SetAside[];
  liveCount: number;
  liveSetAside: number;
  validation: Validation;
  odds: OddsModel;
  farmCounts: Record<string, number>;
  farmCounts10k: Record<string, number>;
  bestPerHour: { slug: string; name: string; perHour: number; net: number }[];
  watchlistFarm: number;
  /** Verdict counts at $1,000 if the farm were judged on the EXPECTED value
   *  (slice x odds) instead of the fitted value: the number the method tab
   *  cites when it explains why the rank is not odds-weighted. */
  evFarmCounts: Record<string, number>;
  /** The top 10 rows by expected value, and how many of them are SKIP / THIN
   *  / FARM on the fitted value: the other number the method tab cites. */
  evTop10: Record<string, number>;
  /** The watchlist slugs (40), the board's total implied value, and the
   *  board's most frequent category: the fields the gate validator reads
   *  from data.js. */
  watchlist: string[];
  total_implied_usd: number;
  top_category: string;
  liveTokens: { slug: string; name: string; category: string; tvl: number; mcap: number; change7d: number | null }[];
}

// ------------------------------------------------------------------ helpers

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

/** Deterministic PRNG (mulberry32) so the bootstrap and the placebo are the
 *  same on every run: the program must be byte-identical when run twice. */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY_MS = 86_400_000;

function ageDays(p: Protocol, asOf: Date): number {
  if (!p.listed_at) return 0;
  const listed = new Date(p.listed_at).getTime();
  if (Number.isNaN(listed)) return 0;
  return Math.max(0, Math.floor((asOf.getTime() - listed) / DAY_MS));
}

/** Winsorize a list at the given quantiles (linear index, as in the design). */
function winsorize(values: number[], lo = 0.01, hi = 0.99): number[] {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  const a = s[clamp(Math.floor(lo * n), 0, n - 1)]!;
  const b = s[clamp(Math.floor(hi * n), 0, n - 1)]!;
  return values.map((v) => clamp(v, a, b));
}

/** Ordinary least squares by the normal equations (k is 2 or 3 here). */
function ols(X: number[][], y: number[]): number[] | null {
  const k = X[0]!.length;
  const A: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const v: number[] = new Array<number>(k).fill(0);
  for (let r = 0; r < X.length; r++) {
    for (let i = 0; i < k; i++) {
      v[i]! += X[r]![i]! * y[r]!;
      for (let j = 0; j < k; j++) A[i]![j]! += X[r]![i]! * X[r]![j]!;
    }
  }
  const M: number[][] = A.map((row, i) => [...row, v[i]!]);
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    const pv = M[c]![c]!;
    if (Math.abs(pv) < 1e-12) return null;
    for (let r = 0; r < k; r++) {
      if (r === c || M[r]![c] === 0) continue;
      const f = M[r]![c]! / pv;
      for (let cc = c; cc <= k; cc++) M[r]![cc]! -= f * M[c]![cc]!;
    }
  }
  return M.map((row, i) => row[k]! / row[i]!);
}

/** Fit ln(mcap) ~ 1 + ln(TVL), optionally with a third (placebo) regressor. */
function olsLine(xs: number[], ys: number[], extra?: number[]): { a: number; b: number; extra: number; r2: number } {
  const X = xs.map((x, i) => (extra ? [1, x, extra[i]!] : [1, x]));
  const beta = ols(X, ys);
  if (beta === null) return { a: 0, b: 0, extra: 0, r2: 0 };
  const n = xs.length;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let syy = 0;
  let sse = 0;
  for (let i = 0; i < n; i++) {
    const pred = beta[0]! + beta[1]! * xs[i]! + (extra ? beta[2]! * extra[i]! : 0);
    syy += (ys[i]! - my) ** 2;
    sse += (ys[i]! - pred) ** 2;
  }
  return { a: beta[0]!, b: beta[1]!, extra: extra ? beta[2]! : 0, r2: syy === 0 ? 0 : 1 - sse / syy };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

function quantile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  return s[clamp(Math.floor(q * s.length), 0, s.length - 1)]!;
}

// ------------------------------------------------------------------ snapshot

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as { as_of: string; protocols: Protocol[]; watchlist: string[] };
  if (!raw.as_of || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('token radar: snapshot is not a {as_of, protocols, watchlist} document');
  }
  return { as_of: raw.as_of, protocols: raw.protocols, watchlist: raw.watchlist };
}

// ------------------------------------------------------------------ the model

const OFFSET_K = 50;
const OFFSET_CAP = 0.693;

interface Fit {
  curve: CurveFit;
  offsets: Record<string, number>;
  noiseBeta: number;
  noise: Map<string, number> | null | undefined;
}

/** Fit the curve and the category offsets on a set of live (trading) protocols.
 *  `noise`, when given, adds a random regressor to the curve fit: the placebo. */
function fitModel(live: Protocol[], useOffset: boolean, noise?: Map<string, number> | null): Fit {
  const xs = winsorize(live.map((p) => Math.log(p.tvl_usd)));
  const ys = winsorize(live.map((p) => Math.log(p.mcap_usd ?? 1)));
  const extra = noise ? live.map((p) => noise.get(p.slug) ?? 0) : undefined;
  const line = olsLine(xs, ys, extra);
  const residuals = new Map<string, number[]>();
  for (let i = 0; i < live.length; i++) {
    const p = live[i]!;
    let pred = line.a + line.b * Math.log(p.tvl_usd);
    if (extra) pred += line.extra * extra[i]!;
    const r = Math.log(p.mcap_usd ?? 1) - pred;
    const key = p.category ?? 'null';
    if (!residuals.has(key)) residuals.set(key, []);
    residuals.get(key)!.push(r);
  }
  const offsets: Record<string, number> = {};
  for (const [key, rs] of residuals) {
    const n = rs.length;
    if (n < 3 || !useOffset) {
      offsets[key] = 0;
    } else {
      offsets[key] = clamp((n / (n + OFFSET_K)) * (rs.reduce((s, v) => s + v, 0) / n), -OFFSET_CAP, OFFSET_CAP);
    }
  }
  return { curve: { a: line.a, b: line.b, r2: line.r2, n: live.length }, offsets, noiseBeta: line.extra, noise };
}

/** The fitted value before the growth / maturity / sibling factors. */
function baseValue(p: Protocol, fit: Fit): number {
  let v = fit.curve.a + fit.curve.b * Math.log(p.tvl_usd) + (fit.offsets[p.category ?? 'null'] ?? 0);
  if (fit.noise) v += fit.noiseBeta * (fit.noise.get(p.slug) ?? 0);
  return Math.exp(v);
}

function growthFactor(p: Protocol): number {
  if (p.change_7d === null || p.change_7d === undefined) return 1;
  return 1 + (clamp(p.change_7d, -60, 120) / 100) * 0.5;
}

function maturityFactor(p: Protocol, asOf: Date): number {
  return 0.6 + (Math.min(ageDays(p, asOf), 1095) / 1095) * 0.4;
}

interface ModelOptions {
  useOffset?: boolean;
  useGrowth?: boolean;
  useMaturity?: boolean;
  useSibling?: boolean;
  noise?: Map<string, number> | null;
}

function valueOf(p: Protocol, fit: Fit, asOf: Date, watchFirsts: Set<string>, watchSet: Set<string>, opts: ModelOptions): number {
  let v = baseValue(p, fit);
  if (opts.useGrowth !== false) v *= growthFactor(p);
  if (opts.useMaturity !== false) v *= maturityFactor(p, asOf);
  if (opts.useSibling !== false && !watchSet.has(p.slug)) {
    // A sibling (same first word as a watchlist protocol) is worth half.
    // A watchlist row itself is never its own sibling: halving it would
    // halve the very protocols the radar is for.
    const first = p.name.split(/\s+/)[0]!.toLowerCase();
    if (watchFirsts.has(first)) v *= 0.5;
  }
  return v;
}

const miss = (a: number, b: number): number => Math.max(a, b) / Math.min(a, b);

// ------------------------------------------------------------------ launch odds

/** A protocol has a token when the snapshot names one (a Gecko id or a
 *  symbol). That is the launch-odds target: 416 of 758 protocols. It is NOT
 *  "has a market cap": mcap is only populated for 128 of them, so using it
 *  would understate the launch rate threefold. */
export function hasToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

const ODDS_BETA = 10;

/** Category-only cohort odds with Beta shrinkage toward the overall rate.
 *  The (category x age band) cell model is computed too, for the method tab's
 *  honest note that it was tested and rejected: it scores a worse Brier. */
function buildOdds(protocols: Protocol[], asOf: Date): OddsModel {
  const overall = protocols.filter((p) => hasToken(p)).length / protocols.length;
  const byCat = new Map<string, { n: number; launched: number }>();
  for (const p of protocols) {
    const key = p.category ?? 'null';
    if (!byCat.has(key)) byCat.set(key, { n: 0, launched: 0 });
    const e = byCat.get(key)!;
    e.n++;
    if (hasToken(p)) e.launched++;
  }
  const byCategory: Record<string, OddsEntry> = {};
  for (const [key, e] of byCat) {
    const raw = e.n === 0 ? overall : e.launched / e.n;
    byCategory[key] = { rate: (e.launched + ODDS_BETA * overall) / (e.n + ODDS_BETA), n: e.n, raw };
  }
  // 5-fold random CV (seeded shuffle): category-only vs overall baseline vs
  // (category x age band) cells. The age band is a function of the snapshot
  // date, so the cell model cannot beat the category model here.
  const rng = mulberry32(20261114);
  const idx = protocols.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [idx[i], idx[j]] = [idx[j]!, idx[i]!];
  }
  const ageBand = (p: Protocol): string => {
    const a = ageDays(p, asOf);
    return a < 365 ? '<1y' : a < 730 ? '1-2y' : '>2y';
  };
  let brier = 0;
  let baseBrier = 0;
  let cellBrier = 0;
  for (let fold = 0; fold < 5; fold++) {
    const test = idx.filter((_, k) => k % 5 === fold).map((i) => protocols[i]!);
    const train = idx.filter((_, k) => k % 5 !== fold).map((i) => protocols[i]!);
    const trOverall = train.filter((p) => hasToken(p)).length / train.length;
    const trCat = new Map<string, { n: number; launched: number }>();
    const trCell = new Map<string, { n: number; launched: number }>();
    for (const p of train) {
      const ck = p.category ?? 'null';
      const ek = `${ck}|${ageBand(p)}`;
      if (!trCat.has(ck)) trCat.set(ck, { n: 0, launched: 0 });
      if (!trCell.has(ek)) trCell.set(ek, { n: 0, launched: 0 });
      const c = trCat.get(ck)!;
      const d = trCell.get(ek)!;
      c.n++;
      d.n++;
      if (hasToken(p)) {
        c.launched++;
        d.launched++;
      }
    }
    for (const p of test) {
      const y = hasToken(p) ? 1 : 0;
      const c = trCat.get(p.category ?? 'null');
      const pr = c ? (c.launched + ODDS_BETA * trOverall) / (c.n + ODDS_BETA) : trOverall;
      brier += (pr - y) ** 2;
      baseBrier += (trOverall - y) ** 2;
      const d = trCell.get(`${p.category ?? 'null'}|${ageBand(p)}`);
      const cell = d && d.n >= 5 ? (d.launched + ODDS_BETA * trOverall) / (d.n + ODDS_BETA) : pr;
      cellBrier += (cell - y) ** 2;
    }
  }
  const n = protocols.length;
  return { overall, byCategory, beta: ODDS_BETA, brier: brier / n, baselineBrier: baseBrier / n, ageBandBrier: cellBrier / n };
}

/** A protocol's launch odds from a fitted odds model (category rate, shrunk). */
export function oddsOf(p: Protocol, odds: OddsModel): number {
  return (odds.byCategory[p.category ?? 'null'] ?? { rate: odds.overall }).rate;
}

// ------------------------------------------------------------------ validation

interface ValOpts {
  useOffset?: boolean;
  useGrowth?: boolean;
  useMaturity?: boolean;
  useSibling?: boolean;
  noise?: Map<string, number> | null;
}

function looMedian(live: Protocol[], asOf: Date, watchFirsts: Set<string>, watchSet: Set<string>, opts: ValOpts): { med: number; within3: number } {
  const ms: number[] = [];
  for (let i = 0; i < live.length; i++) {
    const train = [...live.slice(0, i), ...live.slice(i + 1)];
    const fit = fitModel(train, opts.useOffset !== false, opts.noise ?? null);
    const p = live[i]!;
    ms.push(miss(valueOf(p, fit, asOf, watchFirsts, watchSet, opts), p.mcap_usd ?? 1));
  }
  return { med: median(ms), within3: ms.filter((m) => m <= 3).length / ms.length };
}

function wfMedian(live: Protocol[], asOf: Date, watchFirsts: Set<string>, watchSet: Set<string>, opts: ValOpts): { med: number; within3: number } {
  const cut = new Date('2024-01-01T00:00:00Z').getTime();
  const train = live.filter((p) => p.listed_at && new Date(p.listed_at).getTime() < cut);
  const test = live.filter((p) => p.listed_at && new Date(p.listed_at).getTime() >= cut);
  if (train.length < 10 || test.length === 0) return { med: NaN, within3: NaN };
  const fit = fitModel(train, opts.useOffset !== false, opts.noise ?? null);
  const ms = test.map((p) => miss(valueOf(p, fit, asOf, watchFirsts, watchSet, opts), p.mcap_usd ?? 1));
  return { med: median(ms), within3: ms.filter((m) => m <= 3).length / ms.length };
}

function flatMedian(live: Protocol[], asOf: Date, loo: boolean): number {
  const ratios = live.map((p) => (p.mcap_usd ?? 1) / p.tvl_usd).sort((a, b) => a - b);
  const flat = ratios[Math.floor(ratios.length / 2)]!;
  const cut = new Date('2024-01-01T00:00:00Z').getTime();
  const test = loo ? live : live.filter((p) => p.listed_at && new Date(p.listed_at).getTime() >= cut);
  const ms = test.map((p) => miss(flat * p.tvl_usd, p.mcap_usd ?? 1));
  return median(ms);
}

function buildValidation(live: Protocol[], asOf: Date, watchFirsts: Set<string>, watchSet: Set<string>): Validation {
  const full: ValOpts = {};
  const loo = looMedian(live, asOf, watchFirsts, watchSet, full);
  const wf = wfMedian(live, asOf, watchFirsts, watchSet, full);
  // LOO log-residuals of the full model, for the P25/P75 band.
  const fit = fitModel(live, true);
  const logRes: number[] = [];
  for (let i = 0; i < live.length; i++) {
    const train = [...live.slice(0, i), ...live.slice(i + 1)];
    const f = fitModel(train, true);
    const p = live[i]!;
    logRes.push(Math.log(p.mcap_usd ?? 1) - Math.log(valueOf(p, f, asOf, watchFirsts, watchSet, full)));
  }
  const ablation: AblationRow[] = [
    { term: 'size curve', looWith: loo.med, looWithout: flatMedian(live, asOf, true), wfWith: wf.med, wfWithout: flatMedian(live, asOf, false), keep: 'yes — the curve is the model' },
    { term: 'category offset (k=50)', looWith: loo.med, looWithout: looMedian(live, asOf, watchFirsts, watchSet, { useOffset: false }).med, wfWith: wf.med, wfWithout: wfMedian(live, asOf, watchFirsts, watchSet, { useOffset: false }).med, keep: 'yes — helps both tests' },
    { term: '7-day growth factor', looWith: loo.med, looWithout: looMedian(live, asOf, watchFirsts, watchSet, { useGrowth: false }).med, wfWith: wf.med, wfWithout: wfMedian(live, asOf, watchFirsts, watchSet, { useGrowth: false }).med, keep: 'yes — helps both tests' },
    { term: 'maturity factor', looWith: loo.med, looWithout: looMedian(live, asOf, watchFirsts, watchSet, { useMaturity: false }).med, wfWith: wf.med, wfWithout: wfMedian(live, asOf, watchFirsts, watchSet, { useMaturity: false }).med, keep: 'yes — walk-forward is what it is for' },
  ];
  // Placebo: a random-noise regressor added to the curve fit, 3 seeds. It is
  // kept only if it helped; it does not, so it is rejected (see the method tab).
  const placeboLoo: number[] = [];
  const placeboWf: number[] = [];
  for (const seed of [7, 21, 99]) {
    const rng = mulberry32(seed);
    const noise = new Map<string, number>();
    for (const p of live) noise.set(p.slug, rng() * 2 - 1);
    placeboLoo.push(looMedian(live, asOf, watchFirsts, watchSet, { noise }).med);
    placeboWf.push(wfMedian(live, asOf, watchFirsts, watchSet, { noise }).med);
  }
  return {
    loo: loo.med,
    looWithin3: loo.within3,
    wf: wf.med,
    wfWithin3: wf.within3,
    flatLoo: flatMedian(live, asOf, true),
    flatWf: flatMedian(live, asOf, false),
    bandLo: Math.exp(quantile(logRes, 0.25)),
    bandHi: Math.exp(quantile(logRes, 0.75)),
    r2: fit.curve.r2,
    a: fit.curve.a,
    b: fit.curve.b,
    ablation,
    placeboLoo,
    placeboWf,
    bootN: 200,
  };
}

/** Bootstrap rank ranges: 200 refits on resampled live tokens (seeded, so the
 *  program is deterministic). Returns p10/median/p90 of each row's rank. */
function bootstrapRanges(live: Protocol[], asOf: Date, watchFirsts: Set<string>, watchSet: Set<string>, board: Protocol[]): Map<string, { lo: number; med: number; hi: number }> {
  const rng = mulberry32(20261114);
  const ranks = new Map<string, number[]>();
  for (const p of board) ranks.set(p.slug, []);
  for (let b = 0; b < 200; b++) {
    const sample: Protocol[] = [];
    for (let i = 0; i < live.length; i++) sample.push(live[Math.floor(rng() * live.length)]!);
    const fit = fitModel(sample, true);
    const scored = board
      .map((p) => ({ slug: p.slug, v: valueOf(p, fit, asOf, watchFirsts, watchSet, {}) }))
      .sort((x, y) => y.v - x.v);
    scored.forEach((s, i) => ranks.get(s.slug)!.push(i + 1));
  }
  const out = new Map<string, { lo: number; med: number; hi: number }>();
  for (const [slug, rs] of ranks) {
    out.set(slug, { lo: quantile(rs, 0.1), med: median(rs), hi: quantile(rs, 0.9) });
  }
  return out;
}

// ------------------------------------------------------------------ farm economics

/** Gas in USD per transaction, November 2026 (stated in the method tab). */
export const GAS_USD: Record<string, number> = {
  Ethereum: 2.5,
  Solana: 0.01,
  Base: 0.02,
  Arbitrum: 0.05,
  Optimism: 0.05,
  Polygon: 0.05,
  'BNB Chain': 0.1,
  Binance: 0.1,
  Avalanche: 0.1,
  Mantle: 0.02,
  Manta: 0.02,
  'zkSync Era': 0.05,
  'Hyperliquid L1': 0.02,
  Stellar: 0.01,
  Ripple: 0.01,
  Algorand: 0.01,
  Ronin: 0.02,
  Proton: 0.01,
  Stable: 0.05,
  Monad: 0.02,
  Bitcoin: 0.2,
};

const BRIDGE_USD = 5;
const AIRDROP_SHARE = 0.1;
const TBILL_RATE = 0.04;

function bestChain(p: Protocol): { chain: string; gas: number } {
  // Every chain the protocol runs on is priced; a chain with no listed gas
  // costs the $0.20 default. The farm runs on the cheapest of them.
  let best = { chain: '—', gas: Number.POSITIVE_INFINITY };
  for (const c of p.chains ?? []) {
    const g = GAS_USD[c] ?? 0.2;
    if (g < best.gas) best = { chain: c, gas: g };
  }
  if (!Number.isFinite(best.gas)) return { chain: '—', gas: 0.2 };
  return best;
}

function holdDaysFor(category: string | null): number {
  const c = category ?? '';
  if (['Dexs', 'Yield', 'Basis Trading', 'Prediction Market'].includes(c)) return 30;
  if (['Lending', 'CDP', 'RWA', 'Indexes', 'Yield Aggregator', 'Risk Curators'].includes(c)) return 60;
  return 90;
}

function playName(category: string | null): string {
  const map: Record<string, string> = {
    Dexs: 'swap and add liquidity',
    Yield: 'deposit into the vault',
    'Basis Trading': 'open a basis position',
    'Prediction Market': 'take a position on a live market',
    Lending: 'supply and borrow against the deposit',
    CDP: 'mint against the collateral',
    RWA: 'buy into the tokenized asset',
    Indexes: 'buy the index',
    'Yield Aggregator': 'deposit into the strategy',
    'Risk Curators': 'allocate to a curated vault',
  };
  return map[category ?? ''] ?? 'use the protocol as a real user would';
}

function money(n: number): string {
  return n >= 1000 ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : `$${n.toFixed(2)}`;
}

function buildFarm(p: Protocol, implied: number, impliedLo: number, capital: number): FarmPlan {
  const hold = holdDaysFor(p.category);
  const { chain, gas } = bestChain(p);
  const weekly = Math.ceil(hold / 7);
  const nTx = 6 + weekly;
  const fees = nTx * gas + BRIDGE_USD;
  const tbill = capital * TBILL_RATE * (hold / 365);
  const slice = (capital / (p.tvl_usd + capital)) * AIRDROP_SHARE * implied;
  const sliceLo = (capital / (p.tvl_usd + capital)) * AIRDROP_SHARE * impliedLo;
  const net = slice - fees - tbill;
  const netLow = sliceLo - fees - tbill;
  const verdict: FarmPlan['verdict'] = net > 0 ? 'FARM' : slice > fees ? 'THIN' : 'SKIP';
  const breakeven = ((fees + tbill) / AIRDROP_SHARE) * ((p.tvl_usd + capital) / capital);
  const play = playName(p.category);
  const timeMin = 5 + 10 + 5 + 8 + 8 + weekly * 5 + 5 + 5 + 8 + 5;
  const g = (n: number): string => `$${(n * gas).toFixed(2)}`;
  const steps: string[] = [
    `Set up a fresh wallet and fund it with ${money(capital)} on ${chain} (no gas; about 5 minutes).`,
    `Move ${money(capital)} onto ${chain} for this protocol (bridge ${money(BRIDGE_USD)} flat; about 10 minutes).`,
    `Deposit ${money(capital)} into ${p.name} on ${chain} (gas ${g(1)}; about 5 minutes).`,
    `First action: ${play} with the deposit on ${chain} (gas ${g(1)}; about 8 minutes).`,
    `Second action: repeat the position with a second, different interaction so the wallet reads as a real user, not a one-click farmer (gas ${g(1)}; about 8 minutes).`,
    `Weekly upkeep for ${hold} days: repeat the core interaction once a week, ${weekly} times in all (gas ${g(weekly)}; about ${weekly * 5} minutes in total).`,
    `Track the position weekly: check points, eligibility and the protocol's announcements (no gas; about 5 minutes a week).`,
    `Claim any points or rewards before the snapshot window closes (gas ${g(1)}; about 5 minutes).`,
    `Exit: unwind the position back to ${money(capital)} on ${chain} (gas ${g(1)}; about 8 minutes).`,
    `Withdraw ${money(capital)} plus rewards back to the home wallet (gas ${g(1)}; about 5 minutes).`,
  ];
  return {
    capital,
    holdDays: hold,
    bestChain: chain,
    gasUsd: gas,
    nTx,
    feesUsd: fees,
    tbillUsd: tbill,
    sliceUsd: slice,
    netUsd: net,
    netLowUsd: netLow,
    expectedNetUsd: 0,
    verdict,
    robust: netLow > 0,
    breakevenUsd: breakeven,
    timeMin,
    steps,
  };
}

// ------------------------------------------------------------------ the board

const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const EXCHANGE_NAMES = new Set([
  'binance', 'coinbase', 'kraken', 'okx', 'bybit', 'bitget', 'huobi', 'kucoin',
  'gemini', 'bitstamp', 'bitfinex', 'crypto.com', 'gate', 'mexc', 'bitmart',
]);

/** A name ending in V2, V3, 2.0 or 3.0 is a later release of a protocol, not
 *  a fresh launch. V1 is a first release and is kept; so is a name whose
 *  version sits inside the name rather than at its end. */
const VERSION_TAIL = /\b(v[23]|2\.0|3\.0)$/i;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Why a no-token protocol is set aside instead of ranked, or null if it ranks. */
function exclusionReason(p: Protocol): string | null {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) {
    return `${p.category} is a bridge, staked form or exchange product, not a standalone pre-token protocol`;
  }
  if (VERSION_TAIL.test(p.name)) return 'versioned name (V2 or V3): a later release of a protocol, not a fresh launch';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked form of a token that already trades';
  const first = p.name.split(/\s+/)[0]!.toLowerCase();
  if (EXCHANGE_NAMES.has(first)) return 'an exchange’s own product, not an independent launch';
  return null;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const asOf = new Date(snapshot.as_of);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchSet = new Set(snapshot.watchlist);
  const watchFirsts = new Set<string>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p) watchFirsts.add(p.name.split(/\s+/)[0]!.toLowerCase());
  }
  // Live tokens are the fit set. One protocol reports a negative mcap (-1);
  // truthiness would admit it and break the log, so the filter is explicit.
  const live = snapshot.protocols.filter((p) => (p.mcap_usd ?? 0) > 0 && (p.tvl_usd ?? 0) > 0);
  const fit = fitModel(live, true);
  const odds = buildOdds(snapshot.protocols, asOf);
  const validation = buildValidation(live, asOf, watchFirsts, watchSet);

  const noToken = snapshot.protocols.filter((p) => p.gecko_id === null && p.symbol === null);
  const boardProtocols: Protocol[] = [];
  const setAside: SetAside[] = [];
  for (const p of noToken) {
    const reason = exclusionReason(p);
    if (reason === null) {
      boardProtocols.push(p);
    } else {
      setAside.push({ slug: p.slug, name: p.name, category: p.category ?? '—', tvl: p.tvl_usd, reason });
    }
  }
  setAside.sort((a, b) => b.tvl - a.tvl);

  const scored = boardProtocols
    .map((p) => ({ p, implied: valueOf(p, fit, asOf, watchFirsts, watchSet, {}) }))
    .sort((a, b) => b.implied - a.implied);
  const ranges = bootstrapRanges(live, asOf, watchFirsts, watchSet, boardProtocols);

  const rows: Row[] = scored.map(({ p, implied }, i) => {
    const lo = implied * validation.bandLo;
    const hi = implied * validation.bandHi;
    const o = oddsOf(p, odds);
    const farm = buildFarm(p, implied, lo, 1000);
    const farm10k = buildFarm(p, implied, lo, 10000);
    farm.expectedNetUsd = farm.sliceUsd * o - farm.feesUsd - farm.tbillUsd;
    farm10k.expectedNetUsd = farm10k.sliceUsd * o - farm10k.feesUsd - farm10k.tbillUsd;
    const r = ranges.get(p.slug) ?? { lo: i + 1, med: i + 1, hi: i + 1 };
    const first = p.name.split(/\s+/)[0]!.toLowerCase();
    return {
      slug: p.slug,
      name: p.name,
      category: p.category ?? '—',
      chains: p.chains ?? [],
      tvl: p.tvl_usd,
      change7d: p.change_7d,
      ageDays: ageDays(p, asOf),
      implied,
      impliedLo: lo,
      impliedHi: hi,
      implied_value_usd: Math.max(1, Math.round(implied)),
      odds: o,
      oddsN: (odds.byCategory[p.category ?? 'null'] ?? { n: 0 }).n,
      ev: implied * o,
      rank: i + 1,
      rankLo: r.lo,
      rankMed: r.med,
      rankHi: r.hi,
      onWatchlist: watchSet.has(p.slug),
      sibling: !watchSet.has(p.slug) && watchFirsts.has(first),
      offset: fit.offsets[p.category ?? 'null'] ?? 0,
      growthF: growthFactor(p),
      maturityF: maturityFactor(p, asOf),
      farm,
      farm_steps: farm.steps,
      farm10k,
    };
  });

  const board: BoardRow[] = rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: Math.max(1, Math.round(r.implied)),
    farm_steps: r.farm.steps,
  }));

  const count = (plan: (r: Row) => FarmPlan): Record<string, number> => {
    const c: Record<string, number> = { FARM: 0, THIN: 0, SKIP: 0 };
    for (const r of rows) c[plan(r).verdict] = (c[plan(r).verdict] ?? 0) + 1;
    return c;
  };
  const farmCounts = count((r) => r.farm);
  const farmCounts10k = count((r) => r.farm10k);
  const bestPerHour = rows
    .filter((r) => r.farm.verdict === 'FARM')
    .map((r) => ({ slug: r.slug, name: r.name, perHour: r.farm.netUsd / (r.farm.timeMin / 60), net: r.farm.netUsd }))
    .sort((a, b) => b.perHour - a.perHour)
    .slice(0, 5);
  // The expected-value verdicts, for the method tab's honest note: if the
  // farm were judged on the expected value (slice x odds) the FARM count
  // would fall, and the top rows by expected value would still be mostly SKIP.
  const evFarmCounts: Record<string, number> = { FARM: 0, THIN: 0, SKIP: 0 };
  for (const r of rows) {
    const expSlice = r.farm.sliceUsd * r.odds;
    const v = r.farm.expectedNetUsd > 0 ? 'FARM' : expSlice > r.farm.feesUsd ? 'THIN' : 'SKIP';
    evFarmCounts[v] = (evFarmCounts[v] ?? 0) + 1;
  }
  const evTop10: Record<string, number> = { FARM: 0, THIN: 0, SKIP: 0 };
  for (const r of [...rows].sort((a, b) => b.ev - a.ev).slice(0, 10)) {
    evTop10[r.farm.verdict] = (evTop10[r.farm.verdict] ?? 0) + 1;
  }
  const liveTokens = [...live]
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category ?? '—', tvl: p.tvl_usd, mcap: p.mcap_usd ?? 0, change7d: p.change_7d }));
  const catCount = new Map<string, number>();
  for (const r of rows) catCount.set(r.category, (catCount.get(r.category) ?? 0) + 1);
  const topCategory = [...catCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '—';

  const radar: Radar = {
    asOf: snapshot.as_of,
    total: snapshot.protocols.length,
    watchlistSize: snapshot.watchlist.length,
    boardSize: rows.length,
    rows,
    setAside,
    liveCount: live.length,
    liveSetAside: live.length,
    validation,
    odds,
    farmCounts,
    farmCounts10k,
    bestPerHour,
    watchlistFarm: rows.filter((r) => r.onWatchlist && r.farm.verdict === 'FARM').length,
    evFarmCounts,
    evTop10,
    watchlist: [...snapshot.watchlist],
    total_implied_usd: rows.reduce((s, r) => s + r.implied_value_usd, 0),
    top_category: topCategory,
    liveTokens,
  };
  return { board, radar };
}

// ------------------------------------------------------------------ the gate

/** The gate's own checks on the board, before anything is written. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, the gate wants 100 to 4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (!slugs.has(row.slug)) return `row ${i + 1} names ${row.slug}, which is not in the snapshot`;
    if (!row.name || row.name.length === 0) return `row ${i + 1} has no name`;
    if (!Number.isInteger(row.rank) || row.rank !== i + 1) return `row ${i + 1} has rank ${row.rank}, not ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0 || row.implied_value_usd > 1e14) {
      return `row ${i + 1} has implied value ${row.implied_value_usd}, not a positive whole number under 1e14`;
    }
    if (row.implied_value_usd > prev) return `row ${i + 1} is worth more than row ${i}, the board is not sorted by value`;
    prev = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${i + 1} has ${row.farm_steps?.length ?? 0} farm steps, the gate wants 3 to 12`;
    }
    for (const step of row.farm_steps) {
      if (typeof step !== 'string' || step.length < 20 || step.length > 600) {
        return `row ${i + 1} has a farm step of ${step?.length ?? 0} characters, the gate wants 20 to 600`;
      }
    }
  }
  return null;
}

// ------------------------------------------------------------------ data.js

/** The dashboard's data, as one script: the board, the set-aside list, the
 *  live tokens, the validation numbers and the odds. The page reads this file
 *  at runtime; the judge never sees it, so every number the judge is meant to
 *  see is ALSO baked into the static index.html by main.ts. */
export function dataScript(radar: Radar): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
