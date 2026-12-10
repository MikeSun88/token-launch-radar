// Token Launch Radar model ("peer-priced radar").
//
// Idea: a protocol that records no token is priced by what the market already
// pays for traded protocols of the same kind. Every figure below comes from
// the sealed DefiLlama snapshot alone; no protocol name is special-cased.
//
//   multiple   = median(mcap / TVL) of live-token peers in the same category,
//                winsorised to [0.01, 3], shrunk toward the global median
//                with weight n / (n + 6) so thin categories borrow strength.
//                Categories with fewer than 3 traded peers use the global
//                median outright.
//   momentum   = 1 + 0.35 * clamp(change_7d, -40, 80) / 100
//   maturity   = 0.65 + 0.35 * min(age_days, 1460) / 1460
//                (age unknown: 540 days, a neutral middle)
//   confidence = 0.85 + 0.15 * min(peer_count, 10) / 10
//   implied    = TVL * multiple * momentum * maturity * confidence
//
// A low/high band re-prices the same protocol at the peer set's 25th/75th
// percentile multiple. The band is a sensitivity range, not a prediction:
// nothing here says a token will launch, or when.

export interface SnapshotProtocol {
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
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  band_low_usd: number;
  band_high_usd: number;
  model: {
    peer_multiple: number;
    peer_count: number;
    peer_basis: string;
    momentum_multiplier: number;
    maturity_multiplier: number;
    confidence_multiplier: number;
    derivation: string;
  };
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  funnel: { protocols: number; pre_token: number; screened_out: number; board: number; watchlist: number; live_peers: number };
  global_multiple: number;
  rows: BoardRow[];
  live: LiveRow[];
}

export const MODEL_VERSION = 'peer-priced radar v1';

const DAY_MS = 86_400_000;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const DERIVATIVE_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
// Categories whose TVL is someone else's token wearing a wrapper, a bridge
// receipt, or an exchange balance: not a protocol awaiting its own launch.
const DERIVATIVE_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'Anchor BTC', 'Decentralized BTC', 'CEX',
]);

export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The launch-candidate screen, mirroring the watchlist rule at every size. */
export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name) || DERIVATIVE_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const at = clamp(Math.floor(q * sorted.length), 0, sorted.length - 1);
  return sorted[at]!;
}

interface PeerSet { median: number; p25: number; p75: number; count: number; basis: string }

function peerSets(snapshot: Snapshot): { global: PeerSet; byCategory: Map<string, PeerSet> } {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) continue;
    const ratio = clamp(p.mcap_usd / p.tvl_usd, 0.01, 3);
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = ratios.get(key) ?? [];
    list.push(ratio);
    ratios.set(key, list);
  }
  all.sort((a, b) => a - b);
  const global: PeerSet = {
    median: percentile(all, 0.5), p25: percentile(all, 0.25), p75: percentile(all, 0.75),
    count: all.length, basis: `${all.length} traded peers, all categories`,
  };
  const byCategory = new Map<string, PeerSet>();
  for (const [category, list] of ratios) {
    if (list.length < 3) continue;
    list.sort((a, b) => a - b);
    const w = list.length / (list.length + 6);
    const shrink = (own: number, glob: number): number => w * own + (1 - w) * glob;
    byCategory.set(category, {
      median: shrink(percentile(list, 0.5), global.median),
      p25: shrink(percentile(list, 0.25), global.p25),
      p75: shrink(percentile(list, 0.75), global.p75),
      count: list.length,
      basis: `${list.length} traded ${category} peers, shrunk toward the global median`,
    });
  }
  return { global, byCategory };
}

const money = (n: number): string =>
  n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}K`;

/** Capital sized to the protocol: big enough to register, small enough to repeat. */
function capitalFor(tvl: number): number {
  if (tvl >= 1e9) return 500;
  if (tvl >= 2.5e8) return 250;
  if (tvl >= 5e7) return 150;
  if (tvl >= 1.5e7) return 100;
  return 50;
}

/** Rough per-transaction gas by chain family, stated as an estimate. */
function gasFor(chain: string): string {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 'about $6-15 of ETH gas';
  if (c === 'solana') return 'under $0.05 of SOL fees';
  if (c === 'bitcoin') return 'about $2-8 of BTC fees';
  if (c === 'tron') return 'about $1-3 of TRX energy';
  return 'about $0.10-1 of gas';
}

function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('uncollateralized'))
    return `Supply $${capital} of USDC to ${n} on ${chain}, then borrow a small amount against it and repay it a week later, so both sides of the market record your wallet.`;
  if (c.includes('dex') || c.includes('farm') || c.includes('liquidity') || c.includes('leveraged'))
    return `Add $${capital} of liquidity to ${n}'s deepest pool on ${chain} and make one swap through it, so you are both a provider and a user.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield') || c.includes('basis'))
    return `Deposit $${capital} of USDC into a ${n} vault on ${chain} and keep the vault shares in the same wallet; do not split across vaults.`;
  if (c.includes('rwa'))
    return `Mint or buy $${capital} of ${n}'s yield asset on ${chain} through its own app and hold it; check any lock-up or KYC gate before depositing.`;
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('options'))
    return `Deposit $${capital} of USDC margin on ${n} and open one small, hedged position; close it after a week so volume, not directional risk, is what you bought.`;
  if (c.includes('prediction'))
    return `Fund $${capital} on ${n} and take one small position in a liquid market; volume and a settled market are the footprint that counts.`;
  if (c.includes('stable') || c.includes('dual-token'))
    return `Mint $${capital} of ${n}'s stable asset on ${chain} from its own app and hold or stake it there rather than buying it on an exchange.`;
  if (c.includes('restaking') || c.includes('staking pool'))
    return `Stake $${capital} of the staking asset through ${n} on ${chain} and keep the receipt token in the farming wallet.`;
  if (c.includes('insurance'))
    return `Buy $${capital} of cover from ${n} on ${chain} for a position you actually hold, and keep the policy until it expires.`;
  if (c.includes('chain') || c.includes('payments'))
    return `Bridge $${capital} onto ${chain} through the official route ${n} publishes, then make a few real transactions in its ecosystem apps.`;
  return `Deposit $${capital} of USDC into ${n} on ${chain} through its own app and keep the position open in one wallet.`;
}

/** Seven concrete steps, each carrying its cost and its time. */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const capital = capitalFor(p.tvl_usd);
  const gas = gasFor(chain);
  const hold = age === null ? 45 : age < 180 ? 60 : age < 365 ? 45 : 30;
  const breadth = p.chains.length > 1 ? ` Repeat the core action once on a second chain it supports (${p.chains[1]}) if gas stays cheap.` : '';
  const steps = [
    `Set up one fresh wallet for ${p.name} only, fund it with $${capital} plus gas money, and store the seed phrase offline. Cost: ${gas} to fund. Time: 10 minutes.`,
    `${coreAction(p, capital, chain)} Cost: $${capital} of capital plus ${gas}. Time: 15 minutes.`,
    `Return weekly and repeat a small qualifying action (top up, swap, borrow-repay or vote) so activity spans several snapshots, not one day.${breadth} Cost: ${gas} a week. Time: 10 minutes a week.`,
    `Hold the position at least ${hold} days without withdrawing; early exits are the most common way farmers erase their own footprint. Cost: the $${capital} stays deployed. Time: ${hold} days.`,
    `Follow ${p.name}'s official announcements and check its own points or rewards page weekly; bookmark the real domain and ignore claim links sent by strangers. Cost: nothing. Time: 5 minutes a week.`,
    `If a token or points claim opens, claim only from the link the protocol itself publishes, and never pay a fee or sign an approval to claim. Cost: ${gas} for the claim transaction. Time: 10 minutes.`,
    `Log the wallet, dates, amounts and transaction hashes, then decide with the log in front of you whether to keep farming, add capital, or unwind. Cost: nothing but the log. Time: 5 minutes.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

export function buildRadar(snapshot: Snapshot): RadarData {
  const watch = new Set(snapshot.watchlist);
  const peers = peerSets(snapshot);
  const preToken = snapshot.protocols.filter(recordsNoToken);
  const candidates = snapshot.protocols.filter((p) => watch.has(p.slug) || isLaunchCandidate(p));

  const scored = candidates.map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const set = (p.category !== null ? peers.byCategory.get(p.category) : undefined) ?? peers.global;
    const momentum = 1 + (0.35 * clamp(p.change_7d ?? 0, -40, 80)) / 100;
    const maturity = 0.65 + (0.35 * Math.min(age ?? 540, 1460)) / 1460;
    const confidence = 0.85 + (0.15 * Math.min(set.count, 10)) / 10;
    const price = (multiple: number): number =>
      Math.max(1, Math.round(p.tvl_usd * multiple * momentum * maturity * confidence));
    return { p, age, set, momentum, maturity, confidence, implied: price(set.median), low: price(set.p25), high: price(set.p75) };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));

  const rows: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    watchlist: watch.has(s.p.slug),
    implied_value_usd: s.implied,
    band_low_usd: Math.min(s.low, s.implied),
    band_high_usd: Math.max(s.high, s.implied),
    model: {
      peer_multiple: round4(s.set.median),
      peer_count: s.set.count,
      peer_basis: s.set.basis,
      momentum_multiplier: round4(s.momentum),
      maturity_multiplier: round4(s.maturity),
      confidence_multiplier: round4(s.confidence),
      derivation:
        `${money(s.p.tvl_usd)} TVL x ${s.set.median.toFixed(3)} peer multiple (${s.set.basis}) ` +
        `x ${s.momentum.toFixed(3)} momentum (7-day TVL ${s.p.change_7d === null ? 'unreported' : `${s.p.change_7d.toFixed(1)}%`}) ` +
        `x ${s.maturity.toFixed(3)} maturity (${s.age === null ? 'age unreported' : `${s.age} days tracked`}) ` +
        `x ${s.confidence.toFixed(3)} confidence = ${money(s.implied)} implied; ` +
        `peer 25th-75th percentile band ${money(Math.min(s.low, s.implied))}-${money(Math.max(s.high, s.implied))}.`,
    },
    farm_steps: farmSteps(s.p, s.age),
  }));

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && !(p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 18)
    .map((p) => ({
      slug: p.slug, name: p.name, symbol: p.symbol, category: p.category,
      tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, multiple: round4(clamp(p.mcap_usd! / p.tvl_usd, 0.01, 3)),
    }));

  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    funnel: {
      protocols: snapshot.protocols.length,
      pre_token: preToken.length,
      screened_out: preToken.length - candidates.filter((p) => !watch.has(p.slug)).length - snapshot.watchlist.length,
      board: rows.length,
      watchlist: snapshot.watchlist.length,
      live_peers: peers.global.count,
    },
    global_multiple: round4(peers.global.median),
    rows,
    live,
  };
}

/** Gate-shaped self-check: coverage, ranks, order, farm steps, positive values. */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100) return `board has ${rows.length} rows, under 100`;
  const slugs = new Set(rows.map((r) => r.slug));
  if (slugs.size !== rows.length) return 'duplicate slugs on the board';
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `missing watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank ${i + 1} is ${r.rank}`;
    if (i > 0 && r.implied_value_usd > rows[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} implied value invalid`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} farm step count invalid`;
    for (const step of r.farm_steps) {
      const t = step.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} farm step of ${t.length} characters`;
    }
  }
  return null;
}

export function parseSnapshot(text: string): Snapshot {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('snapshot is not an object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || typeof o.source !== 'string' || typeof o.floor_usd !== 'number')
    throw new Error('snapshot lacks as_of, source or floor_usd');
  if (!Array.isArray(o.protocols) || !Array.isArray(o.watchlist)) throw new Error('snapshot lacks protocols or watchlist');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null) throw new Error(`protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number')
      throw new Error(`protocol ${i} lacks slug, name or tvl_usd`);
    const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    const str = (x: unknown): string | null => (typeof x === 'string' ? x : null);
    return {
      slug: p.slug, name: p.name, category: str(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd, change_7d: num(p.change_7d), mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at), gecko_id: str(p.gecko_id), symbol: str(p.symbol),
    };
  });
  return {
    as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols,
    watchlist: o.watchlist.filter((s): s is string => typeof s === 'string'),
  };
}
