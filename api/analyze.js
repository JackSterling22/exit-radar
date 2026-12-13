import { analyzeWallet, isSolanaAddress } from '../lib/exit-radar.js';

export default async function handler(req, res) {
  const wallet = (req.query.wallet || '').trim();
  if (!isSolanaAddress(wallet)) {
    return res.status(400).json({ error: 'Enter a valid Solana wallet address.' });
  }
  try {
    const data = await analyzeWallet(wallet);
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    return res.status(200).json(data);
  } catch (e) {
    return res.status(502).json({ error: 'Data source temporarily unavailable. Please retry in a minute.', detail: String(e.message || e) });
  }
}
