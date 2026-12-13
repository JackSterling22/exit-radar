// Exit Radar core logic: Solana holdings + CoinGecko onchain data -> exitability.
const CG_BASE = 'https://api.coingecko.com/api/v3';
const RPCS = [
  process.env.SOLANA_RPC_URL,
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com',
].filter(Boolean);
const TOKEN_PROGRAMS = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
];
export const WSOL = 'So11111111111111111111111111111111111111112';

const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function cg(path) {
  const headers = { accept: 'application/json' };
  if (process.env.COINGECKO_DEMO_API_KEY) headers['x-cg-demo-api-key'] = process.env.COINGECKO_DEMO_API_KEY;
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(CG_BASE + path, { headers });
      if (r.status === 429) { await new Promise(s => setTimeout(s, 1500 * (attempt + 1))); continue; }
      if (!r.ok) throw new Error('CoinGecko ' + r.status);
      return await r.json();
    } catch (e) { lastErr = e; await new Promise(s => setTimeout(s, 800)); }
  }
  throw lastErr || new Error('CoinGecko request failed');
}

async function rpc(method, params) {
  let lastErr;
  for (const url of RPCS) {
    try {
      const r = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (!r.ok) throw new Error('RPC ' + r.status);
      const j = await r.json();
      if (j.error) throw new Error(j.error.message || 'RPC error');
      return j.result;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Solana RPC failed');
}

export function isSolanaAddress(a) {
  return typeof a === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a.trim());
}

export async function getHoldings(wallet) {
  const [balance, ...tokenResults] = await Promise.all([
    rpc('getBalance', [wallet]),
    ...TOKEN_PROGRAMS.map(p => rpc('getTokenAccountsByOwner', [wallet, { programId: p }, { encoding: 'jsonParsed' }]).catch(() => ({ value: [] }))),
  ]);
  const holdings = [];
  const sol = (balance?.value || 0) / 1e9;
  if (sol > 0) holdings.push({ mint: WSOL, amount: sol, decimals: 9, native: true });
  for (const res of tokenResults) {
    for (const acc of res?.value || []) {
      const info = acc.account?.data?.parsed?.info;
      const amt = info?.tokenAmount;
      if (!info?.mint || !amt || !(amt.uiAmount > 0)) continue;
      holdings.push({ mint: info.mint, amount: amt.uiAmount, decimals: amt.decimals });
    }
  }
  // merge duplicates by mint
  const byMint = new Map();
  for (const h of holdings) {
    const prev = byMint.get(h.mint);
    if (prev) prev.amount += h.amount; else byMint.set(h.mint, { ...h });
  }
  return [...byMint.values()];
}

export async function getTokenData(mints) {
  const out = new Map();
  for (let i = 0; i < mints.length; i += 30) {
    if (i > 0) await new Promise(s => setTimeout(s, 400)); // stay under Demo rate limit
    const chunk = mints.slice(i, i + 30);
    const data = await cached('multi:' + chunk.join(','), 60_000, () =>
      cg('/onchain/networks/solana/tokens/multi/' + chunk.join(',')));
    for (const t of data?.data || []) {
      const a = t.attributes || {};
      out.set(a.address, {
        name: a.name, symbol: a.symbol, image: a.image_url,
        priceUsd: parseFloat(a.price_usd) || 0,
        reserveUsd: parseFloat(a.total_reserve_in_usd) || 0,
        volume24h: parseFloat(a.volume_usd?.h24) || 0,
        fdvUsd: parseFloat(a.fdv_usd) || 0,
        marketCapUsd: parseFloat(a.market_cap_usd) || 0,
      });
    }
  }
  return out;
}

// Constant-product (x*y=k) sell simulation against aggregate pool reserve.
// Reserve is total USD across pools; the token side is approximated as half.
export function simulateSell(valueUsd, reserveUsd, fraction) {
  const sell = valueUsd * fraction;
  if (!(sell > 0)) return { sellUsd: 0, receiveUsd: 0, impactPct: 0 };
  if (!(reserveUsd > 0)) return { sellUsd: sell, receiveUsd: 0, impactPct: 100 };
  const poolSide = reserveUsd / 2;
  const receive = (poolSide * sell) / (poolSide + sell);
  return { sellUsd: sell, receiveUsd: receive, impactPct: Math.max(0, (1 - receive / sell) * 100) };
}

export function exitScore({ valueUsd, reserveUsd, volume24h }) {
  if (!(valueUsd > 0)) return 0;
  if (!(reserveUsd > 0)) return 2;
  const depth = Math.min(1, Math.log10(reserveUsd + 1) / 7);           // $10M reserve -> 1
  const positionShare = valueUsd / (reserveUsd / 2);                     // vs token side of pools
  const shareScore = 1 / (1 + positionShare * 20);                       // 5% of pool -> 0.5
  const volCover = volume24h / Math.max(valueUsd, 1);
  const volScore = Math.min(1, Math.log10(volCover + 1) / 2);            // 100x cover -> 1
  const sim = simulateSell(valueUsd, reserveUsd, 1);
  const impactScore = Math.max(0, 1 - sim.impactPct / 60);
  return Math.round(100 * (0.3 * depth + 0.3 * shareScore + 0.2 * volScore + 0.2 * impactScore));
}

// Staged-exit plan: largest single sell keeping model impact <=2%, how many
// such tranches a full exit needs, and days to exit selling at most 10% of
// 24h volume per day. All derived from the same CoinGecko reserve/volume.
export function exitPlan({ valueUsd, reserveUsd, volume24h, native }) {
  if (!(valueUsd > 0)) return null;
  if (native) return { safeSellUsd: valueUsd, tranches: 1, daysAt10PctVolume: 0 };
  if (!(reserveUsd > 0)) return { safeSellUsd: 0, tranches: null, daysAt10PctVolume: null };
  const safeSellUsd = (reserveUsd / 2) * (0.02 / 0.98);
  return {
    safeSellUsd,
    tranches: Math.max(1, Math.ceil(valueUsd / safeSellUsd)),
    daysAt10PctVolume: volume24h > 0 ? valueUsd / (0.1 * volume24h) : null,
  };
}

export function grade(score) {
  if (score >= 80) return 'Liquid';
  if (score >= 60) return 'OK';
  if (score >= 40) return 'Thin';
  if (score >= 20) return 'Risky';
  return 'Trapped';
}

export async function analyzeWallet(wallet) {
  const allHoldings = await getHoldings(wallet);
  // Spam-airdrop wallets can hold thousands of mints; cap analysis to keep
  // CoinGecko Demo quota and response time sane. Native SOL always first.
  const holdings = [...allHoldings].sort((a, b) => (b.native ? 1 : 0) - (a.native ? 1 : 0)).slice(0, 240);
  const truncated = allHoldings.length > holdings.length;
  const tokenData = await getTokenData(holdings.map(h => h.mint));
  const rows = holdings.map(h => {
    const t = tokenData.get(h.mint) || {};
    const valueUsd = h.amount * (t.priceUsd || 0);
    const score = h.native && h.mint === WSOL ? 100 : exitScore({ valueUsd, reserveUsd: t.reserveUsd, volume24h: t.volume24h });
    const sims = [0.1, 0.5, 1].map(f => ({ fraction: f, ...simulateSell(valueUsd, h.native ? Infinity : t.reserveUsd, f) }));
    if (h.native) sims.forEach(s => { s.receiveUsd = s.sellUsd; s.impactPct = 0; });
    return {
      mint: h.mint, amount: h.amount, native: !!h.native,
      name: h.native ? 'Solana' : (t.name || 'Unknown token'),
      symbol: h.native ? 'SOL' : (t.symbol || h.mint.slice(0, 4) + '…'),
      image: t.image || null, priceUsd: t.priceUsd || 0,
      valueUsd, reserveUsd: t.reserveUsd || 0, volume24h: t.volume24h || 0,
      fdvUsd: t.fdvUsd || 0, exitScore: score, grade: grade(score),
      exitPlan: exitPlan({ valueUsd, reserveUsd: t.reserveUsd, volume24h: t.volume24h, native: !!h.native }),
      noMarket: !t.priceUsd, sims,
    };
  }).sort((a, b) => b.valueUsd - a.valueUsd);

  const priced = rows.filter(r => r.valueUsd > 0);
  const paperTotal = priced.reduce((s, r) => s + r.valueUsd, 0);
  const exitTotal = priced.reduce((s, r) => s + (r.sims[2]?.receiveUsd || 0), 0);
  const weightedScore = paperTotal > 0
    ? Math.round(priced.reduce((s, r) => s + r.exitScore * r.valueUsd, 0) / paperTotal) : 0;
  const trappedValue = priced.filter(r => r.exitScore < 20).reduce((s, r) => s + r.valueUsd, 0);
  const illiquidValue = priced.filter(r => r.exitScore < 40).reduce((s, r) => s + r.valueUsd, 0);
  const premiumPct = paperTotal > 0 ? Math.max(0, (1 - exitTotal / paperTotal) * 100) : 0;
  const verdict = paperTotal <= 0
    ? 'No priced holdings found — nothing to exit.'
    : premiumPct < 1
      ? 'Genuinely liquid: paper value and exit value almost match.'
      : premiumPct < 5
        ? 'Mostly liquid, with a small paper premium that would evaporate on exit.'
        : premiumPct < 15
          ? 'A meaningful slice of this wallet is paper-only value — exiting in one go would cost real money.'
          : 'Heavily paper-valued: a full exit would give back a large share of the headline number. Stage exits and check the watchlist.';
  return {
    wallet, generatedAt: new Date().toISOString(),
    summary: {
      paperTotalUsd: paperTotal, exitTotalUsd: exitTotal,
      paperPremiumPct: premiumPct,
      trappedValueUsd: trappedValue,
      illiquidSharePct: paperTotal > 0 ? (illiquidValue / paperTotal) * 100 : 0,
      topHoldingSharePct: paperTotal > 0 && priced.length ? (priced[0].valueUsd / paperTotal) * 100 : 0,
      verdict,
      weightedExitScore: weightedScore, grade: grade(weightedScore),
      tokenCount: allHoldings.length, pricedCount: priced.length, truncated,
      trappedCount: rows.filter(r => r.exitScore < 20 && r.valueUsd > 1).length,
    },
    holdings: rows.slice(0, 60),
    riskiest: [...priced].sort((a, b) => a.exitScore - b.exitScore).slice(0, 3),
    sources: ['CoinGecko Onchain API (price, reserve, volume)', 'Solana public RPC (holdings)'],
    modelNote: 'Slippage is a constant-product estimate against aggregate pool reserves, not a quote.',
  };
}

export async function trendingPools() {
  const data = await cached('trending', 120_000, () => cg('/onchain/networks/solana/trending_pools?page=1'));
  return (data?.data || []).slice(0, 8).map(p => {
    const a = p.attributes || {};
    return {
      name: a.name, address: a.address,
      priceUsd: parseFloat(a.base_token_price_usd) || 0,
      reserveUsd: parseFloat(a.reserve_in_usd) || 0,
      volume24h: parseFloat(a.volume_usd?.h24) || 0,
      change24h: parseFloat(a.price_change_percentage?.h24) || 0,
    };
  });
}
