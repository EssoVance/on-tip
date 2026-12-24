// Shared pure logic for ON TIP — used by the browser app and the serverless API.

export const SIMD_NAMES = [
  'AVX-512', 'branchless', 'unroll 8x', 'inline asm',
  'zero-copy', 'no bounds check', 'f32x16', 'sbpf opt',
];

export const DEFAULT_SIM = { ai: 20, simds: 8, proofs: 'antt-qa', systems: 3 };

export function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function num(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

function round(v, d) {
  const p = Math.pow(10, d);
  return Math.round(v * p) / p;
}

function pct(part, whole) {
  if (!whole) return 0;
  return (part / whole) * 100;
}

function cleanClient(cid) {
  if (!cid) return 'Unknown';
  const s = String(cid)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  if (!s || /^Unknown/i.test(s)) return 'Unknown';
  return s;
}

function shortKey(pk) {
  const s = String(pk || '');
  if (s.length <= 12) return s;
  return s.slice(0, 6) + '…' + s.slice(-4);
}

function nakamoto(stakes, frac) {
  if (!stakes.length) return 0;
  const arr = stakes.slice().sort((a, b) => b - a);
  let total = 0;
  for (const s of arr) total += s;
  if (total <= 0) return 0;
  let cum = 0;
  for (let i = 0; i < arr.length; i++) {
    cum += arr[i];
    if (cum >= total * frac) return i + 1;
  }
  return arr.length;
}

/**
 * Turns raw Solana RPC payloads into the compact pulse object.
 * raw = { slot, epochInfo, perfSamples, voteAccounts, clusterNodes, price }
 */
export function computePulse(raw, fetchedAt = new Date().toISOString()) {
  const slot = num(raw.slot);
  const epochInfo = raw.epochInfo || {};
  const perfSamples = Array.isArray(raw.perfSamples) ? raw.perfSamples : [];
  const voteAccounts = raw.voteAccounts || {};
  const clusterNodes = Array.isArray(raw.clusterNodes) ? raw.clusterNodes : [];
  const price = raw.price || null;

  const cur = Array.isArray(voteAccounts.current) ? voteAccounts.current : [];
  const del = Array.isArray(voteAccounts.delinquent) ? voteAccounts.delinquent : [];

  let activeStake = 0;
  for (const v of cur) activeStake += num(v.activatedStake);
  let delStake = 0;
  for (const v of del) delStake += num(v.activatedStake);
  const totalStake = activeStake + delStake;

  const sortedCur = cur.slice().sort((a, b) => num(b.activatedStake) - num(a.activatedStake));
  const stakes = sortedCur.map((v) => num(v.activatedStake));

  // join gossip nodes (self-reported clientId) to vote accounts by node pubkey
  const nodeMap = new Map();
  for (const n of clusterNodes) {
    if (n && n.pubkey) nodeMap.set(n.pubkey, n);
  }

  const clientAgg = new Map();
  let joinedStake = 0;
  let joinedValidators = 0;
  for (const v of cur) {
    const node = nodeMap.get(v.nodePubkey);
    const cid = cleanClient(node && node.clientId);
    const rec = clientAgg.get(cid) || { id: cid, stake: 0, validators: 0 };
    rec.stake += num(v.activatedStake);
    rec.validators += 1;
    clientAgg.set(cid, rec);
    if (node) {
      joinedStake += num(v.activatedStake);
      joinedValidators += 1;
    }
  }

  // per-validator list (for the 3D live network map)
  const validatorsList = [];
  for (const v of cur) {
    const node = nodeMap.get(v.nodePubkey);
    const stake = num(v.activatedStake);
    const lastVote = num(v.lastVote);
    validatorsList.push({
      id: shortKey(v.nodePubkey),
      client: cleanClient(node && node.clientId),
      stakeSol: round(stake / 1e9, 2),
      stakePct: round(pct(stake, activeStake), 3),
      commission: num(v.commission),
      version: node && node.version ? String(node.version) : '',
      lagSlots: slot > 0 && lastVote > 0 ? Math.max(0, slot - lastVote) : null,
      delinquent: false,
    });
  }
  for (const v of del) {
    const node = nodeMap.get(v.nodePubkey);
    const stake = num(v.activatedStake);
    const lastVote = num(v.lastVote);
    validatorsList.push({
      id: shortKey(v.nodePubkey),
      client: cleanClient(node && node.clientId),
      stakeSol: round(stake / 1e9, 2),
      stakePct: round(pct(stake, totalStake), 3),
      commission: num(v.commission),
      version: node && node.version ? String(node.version) : '',
      lagSlots: slot > 0 && lastVote > 0 ? Math.max(0, slot - lastVote) : null,
      delinquent: true,
    });
  }
  validatorsList.sort((a, b) => (a.delinquent === b.delinquent ? b.stakeSol - a.stakeSol : a.delinquent ? 1 : -1));

  let clients = Array.from(clientAgg.values())
    .map((c) => ({
      id: c.id,
      stakeLamports: c.stake,
      stakeSol: Math.round(c.stake / 1e9),
      stakePct: round(pct(c.stake, activeStake), 2),
      validators: c.validators,
    }))
    .sort((a, b) => b.stakeLamports - a.stakeLamports);

  // group the tail into "Others" (keep top 9)
  if (clients.length > 9) {
    const tail = clients.slice(9);
    const tailStake = tail.reduce((s, c) => s + c.stakeLamports, 0);
    const tailVals = tail.reduce((s, c) => s + c.validators, 0);
    clients = clients.slice(0, 9);
    clients.push({
      id: 'Others',
      stakeLamports: tailStake,
      stakeSol: Math.round(tailStake / 1e9),
      stakePct: round(pct(tailStake, activeStake), 2),
      validators: tailVals,
    });
  }
  clients = clients.map(({ id, stakeSol, stakePct, validators }) => ({ id, stakeSol, stakePct, validators }));

  // version mix by gossip node count
  const verAgg = new Map();
  for (const n of clusterNodes) {
    const v = n && n.version ? String(n.version) : null;
    if (!v) continue;
    verAgg.set(v, (verAgg.get(v) || 0) + 1);
  }
  const versions = Array.from(verAgg.entries())
    .map(([version, nodes]) => ({ version, nodes }))
    .sort((a, b) => b.nodes - a.nodes)
    .slice(0, 8);

  // performance samples (RPC returns newest first; sort ascending by slot)
  const valid = perfSamples.filter((s) => s && num(s.numSlots) > 0 && num(s.samplePeriodSecs) > 0);
  const bySlot = new Map();
  for (const s of valid) bySlot.set(num(s.slot), s);
  const ordered = Array.from(bySlot.values()).sort((a, b) => num(a.slot) - num(b.slot));

  const series = ordered.map((s) => ({
    slot: num(s.slot),
    tps: round(num(s.numTransactions) / num(s.samplePeriodSecs), 1),
    slotMs: round((num(s.samplePeriodSecs) * 1000) / num(s.numSlots), 1),
  }));

  let txSum = 0;
  let slotSum = 0;
  let secSum = 0;
  for (const s of ordered) {
    txSum += num(s.numTransactions);
    slotSum += num(s.numSlots);
    secSum += num(s.samplePeriodSecs);
  }
  const tpsAvg = secSum ? txSum / secSum : 0;
  const slotMsAvg = slotSum ? (secSum * 1000) / slotSum : 0;
  const latest = series.length ? series[series.length - 1] : null;

  const slotIndex = num(epochInfo.slotIndex);
  const slotsInEpoch = num(epochInfo.slotsInEpoch) || 1;
  const epochProgressPct = pct(slotIndex, slotsInEpoch);
  const epochEndsInMin = ((slotsInEpoch - slotIndex) * slotMsAvg) / 60000;

  return {
    ok: true,
    network: 'mainnet-beta',
    fetchedAt,
    slot: slot || num(epochInfo.absoluteSlot),
    blockHeight: num(epochInfo.blockHeight),
    epoch: num(epochInfo.epoch),
    slotIndex,
    slotsInEpoch,
    epochProgressPct: round(epochProgressPct, 2),
    epochEndsInMin: round(epochEndsInMin, 1),
    tps: latest ? latest.tps : 0,
    tpsAvg: round(tpsAvg, 1),
    slotMs: latest ? latest.slotMs : 0,
    slotMsAvg: round(slotMsAvg, 1),
    validators: {
      active: cur.length,
      delinquent: del.length,
      delinquentStakePct: round(pct(delStake, totalStake), 3),
    },
    stake: {
      activeSol: Math.round(activeStake / 1e9),
      delinquentSol: Math.round(delStake / 1e9),
      totalSol: Math.round(totalStake / 1e9),
    },
    nakamoto33: nakamoto(stakes, 0.33),
    nakamoto66: nakamoto(stakes, 0.66),
    top1StakePct: round(pct(stakes[0] || 0, activeStake), 2),
    top10StakePct: round(pct(stakes.slice(0, 10).reduce((s, x) => s + x, 0), activeStake), 2),
    clientJoin: {
      joinedStakePct: round(pct(joinedStake, activeStake), 2),
      joinedValidators,
      totalValidators: cur.length,
    },
    validatorsList,
    clients,
    versions,
    price: price && price.usd != null
      ? { usd: round(num(price.usd), 2), change24h: round(num(price.change24h), 2) }
      : null,
    series: series.slice(-30),
  };
}

/**
 * Transparent what-if model. Live inputs: baseline.slotMsAvg, baseline.tpsAvg.
 * Modeled: Rattle kernel latency curve (420 ms raw -> 112 ms at 8/8 SIMDs),
 * proof overhead, projected TPS scaling, correlated-bug risk index.
 */
export function simulate(baseline, rawParams = {}) {
  const ai = clamp(Number(rawParams.ai ?? DEFAULT_SIM.ai), 0, 50);
  const simds = clamp(Math.round(Number(rawParams.simds ?? DEFAULT_SIM.simds)), 0, 8);
  const proofs = ['off', 'antt', 'antt-qa'].includes(rawParams.proofs) ? rawParams.proofs : DEFAULT_SIM.proofs;
  const systems = clamp(Math.round(Number(rawParams.systems ?? DEFAULT_SIM.systems)), 1, 5);

  const share = ai / 100;
  const humanMs = baseline && baseline.slotMsAvg > 0 ? baseline.slotMsAvg : 223;
  const baselineTps = baseline && baseline.tpsAvg > 0 ? baseline.tpsAvg : 2000;

  const rattleMs = 420 * Math.pow(112 / 420, simds / 8);
  const proofMsPerSystem = proofs === 'off' ? 0 : proofs === 'antt' ? 4 : 6;
  const overheadMs = share * proofMsPerSystem * systems;
  const effectiveSlotMs = (1 - share) * humanMs + share * rattleMs + overheadMs;

  const projectedTps = baselineTps * clamp(humanMs / effectiveSlotMs, 0.25, 4);
  const tpsDeltaPct = (projectedTps / baselineTps - 1) * 100;

  const baseRisk = proofs === 'off' ? 100 : proofs === 'antt' ? 38 : 10;
  const bugRisk = clamp((share * baseRisk) / Math.sqrt(systems), 0, 100);

  const onTip = rattleMs <= effectiveSlotMs;
  const marginMs = effectiveSlotMs - rattleMs;

  // live top-client concentration applied to the human side: bug insurance from an independent AI share
  const top = baseline && Array.isArray(baseline.clients) && baseline.clients.length ? baseline.clients[0] : null;
  const largestClientPct = top ? num(top.stakePct) : 0;
  const maxClientExposurePct = largestClientPct * (1 - share);

  return {
    params: { ai, simds, proofs, systems },
    baseline: {
      slotMsAvg: round(humanMs, 1),
      tpsAvg: round(baselineTps, 1),
      stakeSol: baseline && baseline.stake ? baseline.stake.activeSol : null,
      validators: baseline && baseline.validators ? baseline.validators.active : null,
    },
    humanMs: round(humanMs, 2),
    rattleMs: round(rattleMs, 2),
    overheadMs: round(overheadMs, 2),
    effectiveSlotMs: round(effectiveSlotMs, 2),
    slotDeltaPct: round((humanMs / effectiveSlotMs - 1) * 100, 2),
    projectedTps: Math.round(projectedTps),
    tpsDeltaPct: round(tpsDeltaPct, 2),
    speedupVsAgavePct: round((humanMs / rattleMs - 1) * 100, 2),
    bugRisk: round(bugRisk, 2),
    largestClient: { id: top ? top.id : null, stakePct: round(largestClientPct, 2) },
    maxClientExposurePct: round(maxClientExposurePct, 2),
    onTip,
    marginMs: round(marginMs, 2),
    stakeSplit: {
      humanPct: round(100 - ai, 2),
      aiPct: round(ai, 2),
      humanClients: 3,
      aiProvers: systems,
    },
    simdNames: SIMD_NAMES.slice(0, simds),
    model: 'effective_slot_ms = (1-s)*agave_live_slot + s*rattle(simds) + s*proof_ms*systems; rattle = 420*(112/420)^(simds/8); projected_tps = live_tps * clamp(agave/rattle_eff, .25, 4); ai_side_risk = s*base(off=100,antt=38,qa=10)/sqrt(systems); max_client_exposure = live_top_client_share*(1-s)',
  };
}
