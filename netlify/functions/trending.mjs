import { trendingPools } from '../../lib/exit-radar.js';
export default async () => {
  try {
    const pools = await trendingPools();
    return Response.json({ pools, source: 'CoinGecko Onchain API' }, { headers: { 'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=600' } });
  } catch (e) {
    return Response.json({ error: 'Trending data unavailable right now.', pools: [] }, { status: 502 });
  }
};
