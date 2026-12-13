import { trendingPools } from '../lib/exit-radar.js';

export default async function handler(req, res) {
  try {
    const pools = await trendingPools();
    res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=600');
    return res.status(200).json({ pools, source: 'CoinGecko Onchain API' });
  } catch (e) {
    return res.status(502).json({ error: 'Trending data unavailable right now.', pools: [] });
  }
}
