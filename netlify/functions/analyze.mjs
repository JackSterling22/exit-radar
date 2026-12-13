import { analyzeWallet, isSolanaAddress } from '../../lib/exit-radar.js';
export default async (req) => {
  const wallet = (new URL(req.url).searchParams.get('wallet') || '').trim();
  if (!isSolanaAddress(wallet)) return Response.json({ error: 'Enter a valid Solana wallet address.' }, { status: 400 });
  try {
    const data = await analyzeWallet(wallet);
    return Response.json(data, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } });
  } catch (e) {
    return Response.json({ error: 'Data source temporarily unavailable. Please retry in a minute.' }, { status: 502 });
  }
};
