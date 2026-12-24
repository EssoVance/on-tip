// Server-side live data loader for ON TIP (used by /api/* serverless functions).
import { computePulse } from './analyze.js';

const METHODS = [
  ['getSlot', []],
  ['getEpochInfo', []],
  ['getRecentPerformanceSamples', [45]],
  ['getVoteAccounts', []],
  ['getClusterNodes', []],
];

function endpoints() {
  const list = [
    process.env.SOLANA_RPC_URL,
    'https://solana-rpc.publicnode.com',
    'https://api.mainnet-beta.solana.com',
  ].filter(Boolean);
  return Array.from(new Set(list));
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch (err) {
    return url;
  }
}

async function fetchJson(url, options = {}, timeoutMs = 12000) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' from ' + hostOf(url));
  return res.json();
}

async function rpcBatch(endpoint) {
  const body = METHODS.map(([method, params], i) => ({ jsonrpc: '2.0', id: i + 1, method, params }));
  const started = Date.now();
  const payload = await fetchJson(
    endpoint,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    12000
  );
  if (!Array.isArray(payload)) throw new Error('batch response expected from ' + hostOf(endpoint));
  const byId = new Map(payload.map((x) => [x && x.id, x]));
  const get = (i) => {
    const item = byId.get(i + 1);
    if (!item) throw new Error('missing batch item ' + i);
    if (item.error) throw new Error('RPC error: ' + (item.error.message || JSON.stringify(item.error)));
    return item.result;
  };
  return {
    raw: {
      slot: get(0),
      epochInfo: get(1),
      perfSamples: get(2),
      voteAccounts: get(3),
      clusterNodes: get(4),
    },
    ms: Date.now() - started,
  };
}

async function fetchPrice() {
  try {
    const data = await fetchJson(
      'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true',
      {},
      8000
    );
    const s = data && data.solana;
    if (s && s.usd != null) {
      return { usd: s.usd, change24h: s.usd_24h_change != null ? s.usd_24h_change : 0 };
    }
  } catch (err) {
    /* price is optional */
  }
  return null;
}

let cache = { pulse: null, ts: 0 };
const FRESH_MS = 4000;

export async function getPulse({ force = false } = {}) {
  const now = Date.now();
  if (!force && cache.pulse && now - cache.ts < FRESH_MS) {
    return { ...cache.pulse, cached: true };
  }

  const eps = endpoints();
  let lastErr = null;

  for (const ep of eps) {
    try {
      const [batch, price] = await Promise.all([rpcBatch(ep), fetchPrice()]);
      const pulse = computePulse({ ...batch.raw, price }, new Date().toISOString());
      pulse.source = hostOf(ep);
      pulse.fetchMs = batch.ms;
      pulse.cached = false;
      cache = { pulse, ts: Date.now() };
      return pulse;
    } catch (err) {
      lastErr = err;
    }
  }

  if (cache.pulse) {
    return { ...cache.pulse, stale: true, cached: true, error: String((lastErr && lastErr.message) || lastErr) };
  }
  throw lastErr || new Error('all RPC endpoints failed');
}
