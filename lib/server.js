// Server-side live data loader for ON TIP (used by /api/* serverless functions).
import { computePulse } from './analyze.js';

const METHODS = [
  ['getSlot', []],
  ['getEpochInfo', []],
  ['getRecentPerformanceSamples', [45]],
  ['getVoteAccounts', []],
  ['getClusterNodes', []],
];

const PUBLIC_FALLBACKS = [
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
];

function endpoints() {
  // up to 3 private endpoints (e.g. Helius keys), then public failover
  const env = [process.env.SOLANA_RPC_URL, process.env.SOLANA_RPC_URL_2, process.env.SOLANA_RPC_URL_3]
    .filter(Boolean)
    .flatMap((s) => String(s).split(/[\s,]+/))
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set([...env, ...PUBLIC_FALLBACKS]));
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch (err) {
    return url;
  }
}

async function fetchJson(url, options = {}, timeoutMs = 6000) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' from ' + hostOf(url));
  return res.json();
}

async function rpcBatch(endpoint, timeoutMs = 5000) {
  const body = METHODS.map(([method, params], i) => ({ jsonrpc: '2.0', id: i + 1, method, params }));
  const started = Date.now();
  const payload = await fetchJson(
    endpoint,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    timeoutMs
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

// Private endpoints (e.g. Helius) serve five parallel single calls faster than one big 1.6 MB batch.
async function rpcSplit(endpoint, timeoutMs = 4000) {
  const started = Date.now();
  const results = await Promise.all(
    METHODS.map(async ([method, params], i) => {
      const item = await fetchJson(
        endpoint,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: i + 1, method, params }),
        },
        timeoutMs
      );
      if (Array.isArray(item)) throw new Error('single response expected from ' + hostOf(endpoint));
      if (item && item.error) throw new Error('RPC error: ' + (item.error.message || JSON.stringify(item.error)));
      return item ? item.result : undefined;
    })
  );
  return {
    raw: {
      slot: results[0],
      epochInfo: results[1],
      perfSamples: results[2],
      voteAccounts: results[3],
      clusterNodes: results[4],
    },
    ms: Date.now() - started,
  };
}

async function fetchPrice() {
  try {
    const data = await fetchJson(
      'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true',
      {},
      1500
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
  const started = Date.now();
  const BUDGET_MS = 9200;

  for (const ep of eps) {
    const isFallback = PUBLIC_FALLBACKS.includes(ep);
    const remaining = BUDGET_MS - (Date.now() - started);
    if (remaining < 600) break;
    // private keys get a shorter slice so dead/hung keys can't starve the public fallback
    const slice = Math.min(isFallback ? 4500 : 4000, remaining);
    try {
      const call = isFallback ? rpcBatch(ep, slice) : rpcSplit(ep, slice);
      const [batch, price] = await Promise.all([call, fetchPrice()]);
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
