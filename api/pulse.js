import { getPulse } from '../lib/server.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, s-maxage=5, stale-while-revalidate=30');
  try {
    const pulse = await getPulse();
    res.status(200).json(pulse);
  } catch (err) {
    res.status(502).json({ ok: false, error: String((err && err.message) || err) });
  }
}
