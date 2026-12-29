import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { computePulse, simulate, DEFAULT_SIM, clamp } from './lib/analyze.js';

const RPC_ENDPOINTS = ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'];
const RPC_METHODS = [
  ['getSlot', []],
  ['getEpochInfo', []],
  ['getRecentPerformanceSamples', [45]],
  ['getVoteAccounts', []],
  ['getClusterNodes', []],
];

const START_MS = 420;
const RUST_MS = 120;
const TARGET_MS = 112;
const WIN_SECONDS_FULL_YELL = 11.5;
const ACT2_GOAL = 18;
const SLOT_INTERVAL = 1.15;

const SIMD_NAMES = ['AVX-512', 'branchless', 'unroll 8x', 'inline asm', 'zero-copy', 'no bounds check', 'f32x16', 'sbpf opt'];
const PROPOSALS = [
  { kind: 'good', title: 'unroll vote loop 8x' },
  { kind: 'bad', title: 'skip bounds check in tx path' },
  { kind: 'good', title: 'zero-copy block decode' },
];
const PROPOSAL_AT = [3.0, 8.2, 13.0];
const PROPOSAL_DUR = 2.2;
const BEST_KEY = 'ontip-best-run-v1';

const CLIENT_COLORS = {
  AgaveBam: '#2fb7ff', JitoLabs: '#9a6bff', HarmonicAgave: '#6f8cff',
  HarmonicFiredancer: '#ff8a2a', Firedancer: '#ff5a3c', FireBAM: '#ffd166',
  Agave: '#3fd8ff', Rakurai: '#7dff9b', Raiku: '#9be8c8', Unknown: '#6c7da1',
};
const FALLBACK_COLORS = ['#54d7ff', '#a78bff', '#ffb02e', '#7dff9b', '#ff7a9c', '#8fb4ff', '#ffd166'];
const OTHER_COLOR = '#5d7098';

const FLOAT_WORDS = [
  '+SIMD', 'AVX-512', 'unroll 8x', 'inline asm', 'branchless', 'no bounds check',
  'f32x16', 'hot loop!', 'YELL HARDER', 'add SIMD', 'zero-copy', 'remove alloc',
  'vaddps', 'AnTT proof', 'cargo build --release', 'ON TIP',
];

const $ = (id) => document.getElementById(id);
const ui = {
  livePill: $('livePill'), liveText: $('liveText'), muteBtn: $('muteBtn'),
  mapHud: $('mapHud'), hSlot: $('hSlot'), hTps: $('hTps'), hSlotMs: $('hSlotMs'),
  hValidators: $('hValidators'), hStake: $('hStake'), hNakamoto: $('hNakamoto'), hEpoch: $('hEpoch'),
  legend: $('legend'), legendStamp: $('legendStamp'), inspectorBody: $('inspectorBody'), insertBtn: $('insertBtn'),
  rattleHud: $('rattleHud'), stageTag: $('stageTag'), mainStat: $('mainStat'), targetLbl: $('targetLbl'),
  bar: $('bar'), barFill: $('barFill'), status: $('status'), chips: Array.from(document.querySelectorAll('.chip')),
  rSpikes: $('rSpikes'), rBugs: $('rBugs'), rBugTick: $('rBugTick'), rProposals: $('rProposals'),
  proposalCard: $('proposalCard'), propTitle: $('propTitle'), propAction: $('propAction'),
  propTimer: $('propTimer'), propBarFill: $('propBarFill'),
  kernelLine: $('kernelLine'), impactStamp: $('impactStamp'),
  aiRange: $('aiRange'), aiVal: $('aiVal'), sysRange: $('sysRange'), sysVal: $('sysVal'),
  proofSeg: $('proofSeg'), proofVal: $('proofVal'),
    outSlot: $('outSlot'), outTps: $('outTps'), outTip: $('outTip'), outRisk: $('outRisk'), outExposure: $('outExposure'),
  splitBar: $('splitBar'), splitLegend: $('splitLegend'),
  yellWrap: $('yellWrap'), yellBtn: $('yellBtn'), yellLevel: $('yellLevel'), yellLabel: $('yellLabel'),
  backToMapBtn: $('backToMapBtn'), micBtn: $('micBtn'),
  rattleIntro: $('rattleIntro'), startRattleBtn: $('startRattleBtn'), cancelRattleBtn: $('cancelRattleBtn'),
  midModal: $('midModal'), midStats: $('midStats'), nextStageBtn: $('nextStageBtn'),
  finalReport: $('finalReport'), rTip: $('rTip'), rKernel: $('rKernel'), rSplit: $('rSplit'),
  winStats: $('winStats'), winRating: $('winRating'),
  copyBtn: $('copyBtn'), againBtn: $('againBtn'), liveMapBtn: $('liveMapBtn'),
  floats: $('floats'),
  inspector: $('inspector'), inspClose: $('inspClose'),
  impactPanel: $('impactPanel'), impactToggle: $('impactToggle'), impactClose: $('impactClose'),
  mobBanner: $('mobBanner'), mobBannerClose: $('mobBannerClose'), mobLegend: $('mobLegend'),
  glFail: $('glFail'),
};

const state = {
  pulse: null, lastUpdate: 0, stale: false, fetching: false, error: null,
  mode: 'map', phase: 'idle', act: 1,
  progress: 0, simdCount: 0, yell: 0, yellHeld: false, micOn: false, micLevel: 0,
  elapsed: 0, yellSeconds: 0, peakYell: 0, floatTimer: 0, kernelLevel: 0,
  lag: 2, tipTimer: 0, slotTimer: 0, slotNum: 48120, slotStep: 5, flashTimer: 0,
  act1Time: 0, act2Time: 0,
  spike: null, spikesHeld: 0, spikesTotal: 0, nextSpikeIn: 4.5,
  proposal: null, proposalIdx: 0, proposalsTotal: 0, proposalsHandled: 0, bugs: 0, badShipped: 0,
  statusNote: '', statusNoteT: 0,
  sim: { ...DEFAULT_SIM },
  districts: [], towerCount: 0, selected: null, hovered: null,
  cam: { az: 0.7, pol: 0.72, dist: 22, lookY: 0.55, tAz: 0.7, tPol: 0.72, tDist: 22, tLookY: 0.55 },
};

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
function fmt(n, d = 0) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}
function fmtStake(sol) {
  if (!Number.isFinite(sol)) return '—';
  if (sol >= 1e6) return (sol / 1e6).toFixed(2) + 'M';
  if (sol >= 1e3) return (sol / 1e3).toFixed(1) + 'k';
  return sol.toFixed(1);
}
function signed(v, d = 1) {
  const n = Number(v) || 0;
  return `${n >= 0 ? '+' : ''}${n.toFixed(d)}`;
}

// ---------------------------------------------------------------------------
// LIVE DATA
// ---------------------------------------------------------------------------
// Live polling only runs while this tab is visible AND focused. Hidden tab, minimized window,
// another tab, another app or an unfocused window => in-flight request is aborted and polling stops.
const live = {
  focused: typeof document.hasFocus === 'function' ? document.hasFocus() : true,
  timer: null,
  ctrl: null,
  audioPaused: false,
  reducedMotion: !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches),
};

function isViewing() {
  return !document.hidden && document.visibilityState === 'visible' && live.focused;
}

function schedulePulse() {
  if (live.timer) { clearTimeout(live.timer); live.timer = null; }
  if (!isViewing()) return;
  live.timer = setTimeout(() => {
    live.timer = null;
    if (isViewing()) fetchPulse();
    else schedulePulse();
  }, 5000);
}

async function fetchDirect(extSignal) {
  let lastErr = null;
  const body = JSON.stringify(RPC_METHODS.map(([method, params], i) => ({ jsonrpc: '2.0', id: i + 1, method, params })));
  for (const ep of RPC_ENDPOINTS) {
    if (extSignal && extSignal.aborted) throw new Error('aborted');
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    if (extSignal) extSignal.addEventListener('abort', onAbort, { once: true });
    const to = setTimeout(() => ctrl.abort(), 12000);
    try {
      const started = performance.now();
      const res = await fetch(ep, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: ctrl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const arr = await res.json();
      if (!Array.isArray(arr)) throw new Error('batch not supported');
      const byId = new Map(arr.map((x) => [x && x.id, x]));
      const get = (i) => {
        const it = byId.get(i + 1);
        if (!it) throw new Error('missing RPC item ' + i);
        if (it.error) throw new Error(it.error.message || 'RPC error');
        return it.result;
      };
      const raw = { slot: get(0), epochInfo: get(1), perfSamples: get(2), voteAccounts: get(3), clusterNodes: get(4), price: null };
      const p = computePulse(raw, new Date().toISOString());
      p.source = new URL(ep).host;
      p.fetchMs = Math.round(performance.now() - started);
      return p;
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(to);
      if (extSignal) extSignal.removeEventListener('abort', onAbort);
    }
  }
  throw lastErr || new Error('all RPC endpoints failed');
}

async function fetchPulse() {
  if (state.fetching || !isViewing()) return;
  state.fetching = true;
  const ctrl = new AbortController();
  live.ctrl = ctrl;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, 8000);
  try {
    let p = null;
    if (!location.port) {
      try {
        const res = await fetch('/api/pulse', { signal: ctrl.signal, headers: { accept: 'application/json' } });
        if (res.ok) {
          const j = await res.json();
          if (j && j.ok !== false && j.slot) p = j;
        }
      } catch (err) {
        if (ctrl.signal.aborted && !timedOut) return;
        /* static host or proxy error -> direct RPC */
      }
    }
    if (!p) p = await fetchDirect(ctrl.signal);
    if (ctrl.signal.aborted || !isViewing()) return;
    const prevCount = state.towerCount;
    state.pulse = p;
    state.stale = !!p.stale;
    state.error = null;
    state.lastUpdate = Date.now();
    const list = Array.isArray(p.validatorsList) ? p.validatorsList : [];
    if (!towersBuilt || prevCount !== list.length) {
      buildTowers(p);
      towersBuilt = true;
    }
    renderMapHud(p);
    renderImpact();
    renderLivePill();
  } catch (err) {
    if (ctrl.signal.aborted && !timedOut) return;
    state.error = String((err && err.message) || err);
    if (state.pulse) state.stale = true;
    renderLivePill();
    if (!state.pulse) ui.legend.innerHTML = '<div class="panelNote">Waiting for Solana mainnet data — retrying every 5s.</div>';
  } finally {
    clearTimeout(timer);
    if (live.ctrl === ctrl) live.ctrl = null;
    state.fetching = false;
    schedulePulse();
  }
}

function handleViewChange() {
  if (!isViewing()) {
    if (live.timer) { clearTimeout(live.timer); live.timer = null; }
    if (live.ctrl) { const c = live.ctrl; live.ctrl = null; try { c.abort(); } catch (err) {} }
    state.yellHeld = false;
    drag.active = false;
    if (audio.ctx && audio.ctx.state === 'running') {
      live.audioPaused = true;
      Promise.resolve(audio.ctx.suspend()).catch(() => {});
    }
  } else {
    if (live.audioPaused && audio.ctx && audio.ctx.state === 'suspended' && state.mode === 'rattle') {
      Promise.resolve(audio.ctx.resume()).catch(() => {});
    }
    live.audioPaused = false;
    fetchPulse();
  }
  renderLivePill();
}

function renderLivePill() {
  const el = ui.livePill;
  el.classList.remove('stale', 'off', 'paused');
  const age = state.pulse ? Math.max(0, Math.round((Date.now() - state.lastUpdate) / 1000)) : 0;
  if (!isViewing()) {
    el.classList.add('paused');
    ui.liveText.textContent = state.pulse ? `PAUSED · ${age}s old` : 'PAUSED';
    return;
  }
  if (!state.pulse) {
    if (state.error) el.classList.add('off');
    ui.liveText.textContent = state.error ? 'RPC unreachable — retrying' : 'connecting…';
    return;
  }
  if (state.error || state.stale) {
    el.classList.add('stale');
    ui.liveText.textContent = `STALE · ${age}s old · retrying`;
  } else {
    ui.liveText.textContent = `LIVE · mainnet · ${age}s ago`;
  }
}

// ---------------------------------------------------------------------------
// AUDIO
// ---------------------------------------------------------------------------
const audio = { ctx: null, master: null, osc1: null, osc2: null, gain: null, filter: null, muted: false };

function initAudio() {
  if (audio.ctx) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  audio.ctx = new AC();
  audio.master = audio.ctx.createGain();
  audio.master.gain.value = audio.muted ? 0 : 0.9;
  audio.master.connect(audio.ctx.destination);

  const o1 = audio.ctx.createOscillator();
  o1.type = 'sawtooth';
  o1.frequency.value = 95;
  const o2 = audio.ctx.createOscillator();
  o2.type = 'square';
  o2.frequency.value = 48;
  const filter = audio.ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 700;
  filter.Q.value = 4;
  const g = audio.ctx.createGain();
  g.gain.value = 0;
  o1.connect(filter); o2.connect(filter); filter.connect(g); g.connect(audio.master);
  o1.start(); o2.start();

  const padGain = audio.ctx.createGain();
  padGain.gain.value = 0.026;
  const padFilter = audio.ctx.createBiquadFilter();
  padFilter.type = 'lowpass';
  padFilter.frequency.value = 380;
  padFilter.connect(padGain);
  padGain.connect(audio.master);
  const p1 = audio.ctx.createOscillator(); p1.type = 'sine'; p1.frequency.value = 55; p1.connect(padFilter); p1.start();
  const p2 = audio.ctx.createOscillator(); p2.type = 'sawtooth'; p2.frequency.value = 82.4;
  const p2g = audio.ctx.createGain(); p2g.gain.value = 0.3; p2.connect(p2g); p2g.connect(padFilter); p2.start();
  const lfo = audio.ctx.createOscillator(); lfo.frequency.value = 0.08;
  const lfoGain = audio.ctx.createGain(); lfoGain.gain.value = 130;
  lfo.connect(lfoGain); lfoGain.connect(padFilter.frequency); lfo.start();

  audio.osc1 = o1; audio.osc2 = o2; audio.filter = filter; audio.gain = g;
}

function resumeAudio() {
  if (audio.ctx && audio.ctx.state === 'suspended') audio.ctx.resume();
}

function updateAudio(yell) {
  if (!audio.ctx || !audio.gain) return;
  const t = audio.ctx.currentTime;
  if (audio.muted) {
    audio.gain.gain.setTargetAtTime(0, t, 0.05);
    return;
  }
  const wob = Math.sin(t * 27) * 9 + Math.sin(t * 11.3) * 5;
  audio.osc1.frequency.setTargetAtTime(92 + yell * 85 + wob, t, 0.03);
  audio.osc2.frequency.setTargetAtTime(46 + yell * 40, t, 0.05);
  audio.filter.frequency.setTargetAtTime(500 + yell * 1700, t, 0.05);
  audio.gain.gain.setTargetAtTime(yell * 0.05, t, 0.04);
}

function tone(freq, dur, type = 'triangle', vol = 0.08, delay = 0) {
  if (!audio.ctx || audio.muted) return;
  const t = audio.ctx.currentTime + delay;
  const o = audio.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
  const g = audio.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(audio.master); o.start(t); o.stop(t + dur + 0.04);
}
function chime(i) {
  const notes = [523.25, 587.33, 659.25, 783.99, 880, 987.77, 1046.5, 1174.66];
  tone(notes[i % notes.length], 0.32, 'triangle', 0.09);
  tone(notes[i % notes.length] * 2, 0.22, 'sine', 0.035, 0.02);
}
function tickSound() { tone(175, 0.1, 'sine', 0.06); tone(350, 0.05, 'triangle', 0.02); }
function buzzSound() { tone(110, 0.3, 'sawtooth', 0.05); tone(82, 0.3, 'square', 0.028, 0.02); }
function playWinSound() {
  if (!audio.ctx || audio.muted) return;
  const t0 = audio.ctx.currentTime;
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
    const o = audio.ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
    const g = audio.ctx.createGain();
    const ts = t0 + i * 0.09;
    g.gain.setValueAtTime(0.0001, ts);
    g.gain.exponentialRampToValueAtTime(0.15, ts + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ts + 0.38);
    o.connect(g); g.connect(audio.master); o.start(ts); o.stop(ts + 0.42);
  });
}

// ---------------------------------------------------------------------------
// MIC
// ---------------------------------------------------------------------------
const mic = { stream: null, analyser: null, data: null };

async function toggleMic() {
  if (state.micOn) {
    if (mic.stream) mic.stream.getTracks().forEach((tr) => tr.stop());
    mic.stream = null; mic.analyser = null; state.micOn = false; state.micLevel = 0;
    syncMicUI();
    return;
  }
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no mediaDevices');
    initAudio();
    resumeAudio();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true } });
    const src = audio.ctx.createMediaStreamSource(stream);
    const analyser = audio.ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.45;
    src.connect(analyser);
    mic.stream = stream; mic.analyser = analyser; mic.data = new Uint8Array(analyser.fftSize);
    state.micOn = true;
    syncMicUI();
  } catch (err) {
    state.micOn = false;
    syncMicUI();
  }
}

function syncMicUI() {
  const on = state.micOn;
  ui.micBtn.textContent = on ? '🎤 MIC ON' : '🎤 MIC';
  ui.micBtn.classList.toggle('micOn', on);
}

function readMic() {
  if (!state.micOn || !mic.analyser) return 0;
  mic.analyser.getByteTimeDomainData(mic.data);
  let sum = 0;
  for (let i = 0; i < mic.data.length; i++) {
    const v = (mic.data[i] - 128) / 128;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / mic.data.length);
  return Math.max(0, Math.min(1.5, (rms - 0.04) * 7.5));
}

// ---------------------------------------------------------------------------
// REAL KERNEL BENCHMARK (Web Worker)
// ---------------------------------------------------------------------------
const bench = { worker: null, results: {}, baseMs: null };

function benchWorkerBody() {
  function makeRng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  const N = 1500000;
  let A = null, B = null;
  function ensure() {
    if (A) return;
    const rng = makeRng(12345);
    A = new Float32Array(N); B = new Float32Array(N);
    for (let i = 0; i < N; i++) { A[i] = rng() * 2 - 1; B[i] = rng() * 2 - 1; }
  }
  const LEVELS = [
    { name: 'scalar loop', kind: 'branch' },
    { name: 'branchless clamp', kind: 'abs', U: 1, wl: false },
    { name: '2-acc unroll', kind: 'abs', U: 2, wl: false },
    { name: '2-acc while', kind: 'abs', U: 2, wl: true },
    { name: 'unroll 4x', kind: 'abs', U: 4, wl: false },
    { name: 'unroll 8x', kind: 'abs', U: 8, wl: false },
    { name: 'f32x16 lanes', kind: 'abs', U: 16, wl: false },
    { name: 'sbpf 32x', kind: 'abs', U: 32, wl: false },
    { name: 'sbpf while-8', kind: 'abs', U: 8, wl: true },
  ];
  function buildKernel(cfg) {
    if (cfg.kind === 'branch') {
      return new Function('A', 'B', 'n',
        'let s = 0;\n' +
        'for (let i = 0; i < n; i++) {\n' +
        '  const x = A[i] * 1.5 + B[i];\n' +
        '  if (x > 1) s += 1; else if (x < -1) s += -1; else s += x;\n' +
        '}\n' +
        'return s;');
    }
    const { U, wl } = cfg;
    const lines = ['let s0 = 0, s1 = 0;', 'let i = 0;'];
    if (wl) lines.push('while (i + ' + U + ' <= n) {');
    else lines.push('for (; i + ' + U + ' <= n; i += ' + U + ') {');
    for (let j = 0; j < U; j++) {
      const acc = j % 2 ? 's1' : 's0';
      lines.push('  { const x = A[i + ' + j + '] * 1.5 + B[i + ' + j + ']; const y = 0.5 * (x + 1 - Math.abs(x - 1)); ' + acc + ' += 0.5 * (y - 1 + Math.abs(y + 1)); }');
    }
    if (wl) lines.push('  i += ' + U + ';');
    lines.push('}');
    lines.push('for (; i < n; i++) { const x = A[i] * 1.5 + B[i]; const y = 0.5 * (x + 1 - Math.abs(x - 1)); s0 += 0.5 * (y - 1 + Math.abs(y + 1)); }');
    lines.push('return s0 + s1;');
    return new Function('A', 'B', 'n', lines.join('\n'));
  }
  function median(arr) {
    const s = arr.slice().sort((a, b) => a - b);
    return Math.max(s[Math.floor(s.length / 2)], 0.0001);
  }
  self.onmessage = (e) => {
    try {
      ensure();
      const level = Math.max(0, Math.min(LEVELS.length - 1, Number(e.data && e.data.level) || 0));
      const cfg = LEVELS[level];
      const fn = buildKernel(cfg);
      const baseFn = level === 0 ? fn : buildKernel(LEVELS[0]);
      for (let w = 0; w < 3; w++) { baseFn(A, B, N); if (level) fn(A, B, N); }
      const runs = 11;
      const baseTimes = [];
      const times = [];
      let out = 0;
      for (let r = 0; r < runs; r++) {
        // interleave scalar and optimized runs, alternating order so load/thermal drift hits both
        if (r % 2 === 0) {
          let t0 = performance.now(); baseFn(A, B, N); baseTimes.push(performance.now() - t0);
          t0 = performance.now(); out = fn(A, B, N); times.push(performance.now() - t0);
        } else {
          let t0 = performance.now(); out = fn(A, B, N); times.push(performance.now() - t0);
          t0 = performance.now(); baseFn(A, B, N); baseTimes.push(performance.now() - t0);
        }
      }
      const ms = median(times);
      const baseMs = level === 0 ? ms : median(baseTimes);
      const speedup = level === 0 ? 1 : baseMs / ms;
      self.postMessage({ level, name: cfg.name, ms, baseMs, speedup, mops: N / ms / 1000, out });
    } catch (err) {
      self.postMessage({ error: String((err && err.message) || err) });
    }
  };
}

function initKernelBench() {
  try {
    const src = '(' + benchWorkerBody.toString() + ')();';
    const blob = new Blob([src], { type: 'text/javascript' });
    bench.worker = new Worker(URL.createObjectURL(blob));
    bench.worker.onmessage = (e) => {
      const d = e.data || {};
      if (d.error) {
        if (ui.kernelLine) ui.kernelLine.textContent = 'REAL KERNEL BENCH · worker error: ' + d.error;
        return;
      }
      if (typeof d.level !== 'number') return;
      bench.results[d.level] = d;
      if (d.level === 0) bench.baseMs = d.ms;
      if (d.level === state.kernelLevel) updateKernelLine();
      updateWinKernelRow();
    };
    bench.worker.onerror = () => {
      if (ui.kernelLine) ui.kernelLine.textContent = 'REAL KERNEL BENCH · worker unavailable in this browser';
    };
  } catch (err) {
    bench.worker = null;
  }
}

function updateKernelLine() {
  if (!ui.kernelLine || !bench.worker) return;
  const k = bench.results[state.kernelLevel];
  if (!k) {
    ui.kernelLine.textContent = `REAL KERNEL BENCH · measuring level ${state.kernelLevel}/8…`;
    return;
  }
  const sp = typeof k.speedup === 'number' ? ` · ${k.speedup.toFixed(2)}× vs scalar` : '';
  ui.kernelLine.textContent =
    `REAL KERNEL BENCH · ${state.kernelLevel}/8 · ${k.name} · ${k.ms.toFixed(2)} ms · ${k.mops.toFixed(1)} Mops/s${sp} · measured on this device`;
}

function updateWinKernelRow() {
  if (!ui.rKernel) return;
  const k = bench.results[8];
  if (k && typeof k.speedup === 'number') {
    ui.rKernel.textContent = `measured ${k.ms.toFixed(2)} ms · ${k.speedup.toFixed(2)}× vs scalar · ${k.mops.toFixed(1)} Mops/s`;
  } else if (k) {
    ui.rKernel.textContent = `measured ${k.ms.toFixed(2)} ms · ${k.mops.toFixed(1)} Mops/s`;
  }
}

function setKernelLevel(level) {
  state.kernelLevel = level;
  if (!bench.worker) return;
  if (bench.results[level]) updateKernelLine();
  else {
    updateKernelLine();
    bench.worker.postMessage({ level });
  }
}

// ---------------------------------------------------------------------------
// THREE WORLD
// ---------------------------------------------------------------------------
const R_MIN = 2.45, R_SPACING = 0.42, ARC = 0.4, R_MAX = 9.0;

let renderer, scene, camera, composer;
let worldGroup, dust, coreGroup, coreTower, coreHalo, coreHalo2, coreLight;
let rattleGroup, rattleTower, rattleHalo, rattleHalo2, rattleLight;
let towerMesh = null, capMesh = null, hoverRing;
let towersData = [], towersBuilt = false, robots = [];
let blocksGroup, confetti = [];
const rattleBlocks = [];
let towerGeo, capGeo, towerMatTemplate, capMatTemplate, blockGeo, blockMatCyan, blockMatGold;

const quality = {
  coarse: typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
  mobile: false, step: 0, prScale: 1,
};
quality.mobile = quality.coarse || window.innerWidth <= 960;
let glDead = false;

function showGlFail() {
  glDead = true;
  if (ui.glFail) ui.glFail.classList.remove('hidden');
}

function qualityBasePR() {
  const dpr = window.devicePixelRatio || 1;
  return quality.mobile ? Math.min(dpr, 1.25) : Math.min(dpr, 2);
}

function applyPixelRatio() {
  if (!renderer) return;
  const pr = Math.max(0.7, qualityBasePR() * quality.prScale);
  renderer.setPixelRatio(pr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (composer) {
    composer.setPixelRatio(Math.min(pr, 1.5));
    composer.setSize(window.innerWidth, window.innerHeight);
  }
}

function dropQuality() {
  if (quality.step >= 3) return;
  quality.step++;
  if (quality.step === 1) {
    composer = null; // bloom composer is the main GPU cost on phones / weak GPUs
    quality.prScale = 0.82;
    if (dust) dust.visible = false;
  } else if (quality.step === 2) {
    quality.prScale = 0.66;
    if (capGlow) capGlow.visible = false;
  } else {
    quality.prScale = 0.55;
  }
  applyPixelRatio();
}

function layoutMobTop() {
  const w = window.innerWidth, h = window.innerHeight;
  const root = document.documentElement;
  if (w > 960) { root.style.removeProperty('--mobTop'); root.style.removeProperty('--mobLegendTop'); return; }
  const base = h <= 480 ? 50 : w <= 480 ? 54 : 58;
  let top = base;
  if (h > 480 && ui.mobBanner && ui.mobBanner.classList.contains('show')) {
    const r = ui.mobBanner.getBoundingClientRect();
    if (r.height > 0) top = Math.max(base, Math.ceil(r.bottom + 6));
  }
  root.style.setProperty('--mobTop', top + 'px');
  const ms = $('metricStrip');
  if (ms) {
    const b = ms.getBoundingClientRect();
    if (b.height > 0) root.style.setProperty('--mobLegendTop', Math.ceil(b.bottom + 6) + 'px');
  }
}

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.14)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2(-2, -2);
const drag = { active: false, moved: 0, x: 0, y: 0 };
const touches = new Map();
let pinchDist = 0;
let glowTex = null, capGlow = null, coreGlow = null, rattleGlow = null;
const WC = {
  cGold: new THREE.Color(0xffd166), cRed: new THREE.Color(0xff4d3a),
  eyeHot: new THREE.Color(0xffb23c), eyeGold: new THREE.Color(0xffd166),
  v: new THREE.Vector3(),
};

function createRobot(idx, angle) {
  const g = new THREE.Group();
  const x = Math.cos(angle) * 1.2, z = Math.sin(angle) * 1.2;
  g.position.set(x, 0, z);
  g.rotation.y = Math.atan2(-x, -z);
  const bodyMat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(0.6 + idx * 0.012, 0.42, 0.2), metalness: 0.55, roughness: 0.35 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.42, 6, 18), bodyMat);
  body.position.y = 0.88; g.add(body);
  const bellyMat = new THREE.MeshStandardMaterial({ color: 0x081018, emissive: 0x3fd8ff, emissiveIntensity: 1.2 });
  const belly = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.03), bellyMat);
  belly.position.set(0, 0.94, 0.215); g.add(belly);
  const head = new THREE.Group(); head.position.set(0, 1.46, 0.02); g.add(head);
  const headMat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(0.6 + idx * 0.012, 0.45, 0.31), metalness: 0.5, roughness: 0.3 });
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.21, 22, 16), headMat);
  skull.scale.set(1, 0.92, 0.96); head.add(skull);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.11, 0.09), new THREE.MeshStandardMaterial({ color: 0x04060c, metalness: 0.6, roughness: 0.25 }));
  visor.position.set(0, 0.02, 0.155); head.add(visor);
  const eyeBase = new THREE.Color([0x45d7ff, 0x5ab4ff, 0x7f95ff, 0x3fe0d2][idx % 4]);
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x061018, emissive: eyeBase.getHex(), emissiveIntensity: 1.5 });
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.06, 0.03), eyeMat);
  eyeL.position.set(-0.075, 0.02, 0.195); head.add(eyeL);
  const eyeR = eyeL.clone(); eyeR.position.x = 0.075; head.add(eyeR);
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.2, 8), new THREE.MeshStandardMaterial({ color: 0x3a4c7a }));
  antenna.position.set(0, 0.3, 0); head.add(antenna);
  const antennaMat = new THREE.MeshStandardMaterial({ color: 0x1a0c02, emissive: 0xff8a2a, emissiveIntensity: 0.7 });
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), antennaMat);
  tip.position.set(0, 0.42, 0); head.add(tip);
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.36), bodyMat);
  armL.position.set(-0.2, 1.05, 0.28); armL.rotation.set(0.5, 0.2, 0); g.add(armL);
  const armR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.36), bodyMat);
  armR.position.set(0.2, 1.05, 0.28); armR.rotation.set(0.5, -0.2, 0); g.add(armR);
  const handGeo = new THREE.SphereGeometry(0.06, 10, 8);
  const handMat = new THREE.MeshStandardMaterial({ color: 0x39d0ff, metalness: 0.4, roughness: 0.3, emissive: 0x0d5f80, emissiveIntensity: 0.8 });
  const handL = new THREE.Mesh(handGeo, handMat); handL.position.set(-0.14, 0.86, 0.46); g.add(handL);
  const handR = new THREE.Mesh(handGeo, handMat); handR.position.set(0.14, 0.86, 0.46); g.add(handR);
  handL.userData.baseY = 0.86; handR.userData.baseY = 0.86;
  const pad = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.3), new THREE.MeshBasicMaterial({ color: 0x0d2b4a, transparent: true, opacity: 0.5, side: THREE.DoubleSide, toneMapped: false }));
  pad.position.set(0, 0.88, 0.44); pad.rotation.x = -0.75; g.add(pad);
  const anchor = new THREE.Object3D(); anchor.position.set(0, 2.0, 0); g.add(anchor);
  return { group: g, head, eyeMat, eyeBase, antennaMat, bellyMat, handL, handR, anchor, phase: idx * 1.7 + 0.4 };
}

function makeArcTorus(radius, tube, arc, colorHex) {
  const geo = new THREE.TorusGeometry(radius, tube, 8, 72, arc);
  geo.rotateX(Math.PI / 2);
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: colorHex, toneMapped: false }));
}

function initScene() {
  const canvas = $('scene');
  quality.mobile = quality.coarse || window.innerWidth <= 960;
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  applyPixelRatio();
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); showGlFail(); }, false);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x04060c);
  scene.fog = new THREE.FogExp2(0x04060c, 0.017);
  camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 140);

  scene.add(new THREE.HemisphereLight(0x5a78ff, 0x05060c, 1.05));
  const key = new THREE.DirectionalLight(0xbfe4ff, 2.1); key.position.set(6, 14, 8); scene.add(key);
  const rim = new THREE.DirectionalLight(0xff7a3a, 0.9); rim.position.set(-8, 6, -6); scene.add(rim);

  worldGroup = new THREE.Group(); scene.add(worldGroup);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(13.5, 96),
    quality.mobile
      ? new THREE.MeshLambertMaterial({ color: 0x060a16 })
      : new THREE.MeshStandardMaterial({ color: 0x060a16, roughness: 0.88, metalness: 0.15 })
  );
  floor.rotation.x = -Math.PI / 2; worldGroup.add(floor);

  [R_MIN - 0.1, 4.4, 6.5, 8.7].forEach((r) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.012, 6, 96), new THREE.MeshBasicMaterial({ color: 0x17346e, transparent: true, opacity: 0.55 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.02; worldGroup.add(ring);
  });

  coreGroup = new THREE.Group(); worldGroup.add(coreGroup);
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.28, 0.22, 44), new THREE.MeshStandardMaterial({ color: 0x0b1226, metalness: 0.55, roughness: 0.35 }));
  pedestal.position.y = 0.11; coreGroup.add(pedestal);
  coreTower = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.56, 1.5, 28), new THREE.MeshStandardMaterial({ color: 0x081018, emissive: 0x39d0ff, emissiveIntensity: 1.5, roughness: 0.25, metalness: 0.4 }));
  coreTower.position.y = 0.95; coreGroup.add(coreTower);
  coreHalo = makeArcTorus(1.32, 0.035, Math.PI * 1.35, 0x66e0ff); coreHalo.position.y = 1.55; coreGroup.add(coreHalo);
  coreHalo2 = makeArcTorus(1.75, 0.02, Math.PI * 1.1, 0x2f7dff); coreHalo2.position.y = 0.9; coreGroup.add(coreHalo2);
  coreLight = new THREE.PointLight(0x2f8dff, 55, 22); coreLight.position.set(0, 2.6, 0); coreGroup.add(coreLight);

  rattleGroup = new THREE.Group(); rattleGroup.visible = false; worldGroup.add(rattleGroup);
  const rattleGeo = new THREE.CylinderGeometry(0.3, 0.42, 1, 24);
  rattleGeo.translate(0, 0.5, 0);
  rattleTower = new THREE.Mesh(rattleGeo, new THREE.MeshStandardMaterial({ color: 0x081018, emissive: 0x3fd8ff, emissiveIntensity: 1.7, roughness: 0.25, metalness: 0.45 }));
  rattleTower.position.y = 0.22; rattleTower.scale.y = 1.55; rattleGroup.add(rattleTower);
  rattleHalo = makeArcTorus(0.95, 0.035, Math.PI * 1.35, 0xffd166); rattleHalo.position.y = 1.6; rattleGroup.add(rattleHalo);
  rattleHalo2 = makeArcTorus(1.5, 0.02, Math.PI * 1.15, 0x3fd8ff); rattleHalo2.position.y = 1.05; rattleGroup.add(rattleHalo2);
  rattleLight = new THREE.PointLight(0xffb23c, 10, 16); rattleLight.position.set(0, 2.4, 0); rattleGroup.add(rattleLight);

  robots = [];
  [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75].forEach((ang, i) => {
    const r = createRobot(i, ang);
    robots.push(r);
    rattleGroup.add(r.group);
  });

  towerGeo = new THREE.BoxGeometry(0.36, 1, 0.36); towerGeo.translate(0, 0.5, 0);
  capGeo = new THREE.SphereGeometry(0.072, 8, 6);
  towerMatTemplate = quality.mobile
    ? new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x0a1226, emissiveIntensity: 0.7 })
    : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.38, metalness: 0.22, emissive: 0x0a1226, emissiveIntensity: 0.65 });
  capMatTemplate = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });

  hoverRing = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.022, 8, 36), new THREE.MeshBasicMaterial({ color: 0xffd166, toneMapped: false }));
  hoverRing.rotation.x = Math.PI / 2; hoverRing.visible = false; worldGroup.add(hoverRing);

  blocksGroup = new THREE.Group(); worldGroup.add(blocksGroup);
  blockGeo = new THREE.BoxGeometry(0.26, 0.26, 0.26);
  blockMatCyan = new THREE.MeshBasicMaterial({ color: 0x66e0ff, toneMapped: false });
  blockMatGold = new THREE.MeshBasicMaterial({ color: 0xffd166, toneMapped: false });

  const palette = [0xffd166, 0xff8a2a, 0x63dcff, 0xfff4d6];
  const confGeo = new THREE.BoxGeometry(0.09, 0.09, 0.02);
  for (let i = 0; i < 130; i++) {
    const m = new THREE.Mesh(confGeo, new THREE.MeshBasicMaterial({ color: palette[i % palette.length], toneMapped: false }));
    m.visible = false; m.userData = { vel: new THREE.Vector3(), rot: new THREE.Vector3() };
    scene.add(m); confetti.push(m);
  }

  const dustGeo = new THREE.BufferGeometry();
  const N = quality.mobile ? 150 : 380;
  const pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 30;
    pos[i * 3 + 1] = Math.random() * 10;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 30;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: 0x4f8fff, size: 0.035, transparent: true, opacity: 0.5, depthWrite: false }));
  scene.add(dust);

  composer = null;
  if (!quality.mobile) {
    try {
      composer = new EffectComposer(renderer);
      composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      composer.setSize(window.innerWidth, window.innerHeight);
      composer.addPass(new RenderPass(scene, camera));
      composer.addPass(new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.52, 0.5, 0.84));
      composer.addPass(new OutputPass());
    } catch (err) {
      composer = null;
    }
  } else {
    // mobile: no post-processing composer; cheap additive glow sprites instead
    glowTex = makeGlowTexture();
    coreGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: 0x66e0ff, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    coreGlow.position.set(0, 1.5, 0); coreGlow.scale.set(5.5, 5.5, 1); coreGroup.add(coreGlow);
    rattleGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: 0xffb23c, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    rattleGlow.position.set(0, 1.2, 0); rattleGlow.scale.set(4, 4, 1); rattleGroup.add(rattleGlow);
  }
  window.addEventListener('resize', updateCameraLayout);
  updateCameraLayout();
}

function updateCameraLayout() {
  if (renderer) renderer.setSize(window.innerWidth, window.innerHeight);
  if (composer) composer.setSize(window.innerWidth, window.innerHeight);
  if (camera) {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  }
  layoutMobTop();
}

// ---------------------------------------------------------------------------
// BUILD 3D VALIDATOR CITY
// ---------------------------------------------------------------------------
function buildTowers(p) {
  const list = Array.isArray(p.validatorsList) ? p.validatorsList : [];
  if (!list.length) return;

  if (towerMesh) { worldGroup.remove(towerMesh); towerMesh.dispose && towerMesh.dispose(); towerMesh = null; }
  if (capMesh) { worldGroup.remove(capMesh); capMesh.dispose && capMesh.dispose(); capMesh = null; }
  towersData = [];

  const groups = new Map();
  let activeStake = 0;
  for (const v of list) {
    if (v.delinquent) continue;
    activeStake += v.stakeSol;
    const k = v.client || 'Unknown';
    let g = groups.get(k);
    if (!g) { g = { id: k, validators: [], stake: 0 }; groups.set(k, g); }
    g.validators.push(v); g.stake += v.stakeSol;
  }
  for (const v of list) {
    if (!v.delinquent) continue;
    const k = v.client || 'Unknown';
    let g = groups.get(k);
    if (!g) { g = { id: k, validators: [], stake: 0 }; groups.set(k, g); }
    g.validators.push(v);
  }

  const arr = Array.from(groups.values()).sort((a, b) => b.stake - a.stake);
  const top = arr.slice(0, 7);
  const rest = arr.slice(7);
  const districts = top.map((g, i) => ({
    id: g.id, key: g.id, validators: g.validators, stakeSol: g.stake,
    sharePct: activeStake ? (100 * g.stake) / activeStake : 0,
    validatorsCount: g.validators.length,
    color: CLIENT_COLORS[g.id] || FALLBACK_COLORS[i % FALLBACK_COLORS.length],
    other: false,
  }));
  if (rest.length) {
    const otherVals = rest.flatMap((g) => g.validators);
    const otherStake = rest.reduce((s, g) => s + g.stake, 0);
    districts.push({
      id: 'OTHER CLIENTS', key: 'Other', validators: otherVals, stakeSol: otherStake,
      sharePct: activeStake ? (100 * otherStake) / activeStake : 0,
      validatorsCount: otherVals.length, color: OTHER_COLOR, other: true,
    });
  }

  const totalVals = districts.reduce((s, d) => s + d.validators.length, 0) || 1;
  const gap = 0.075;
  const usable = Math.PI * 2 - gap * districts.length;
  let ang = Math.PI / 2 - usable / 2;

  for (const d of districts) {
    const width = usable * (d.validators.length / totalVals);
    const start = ang, end = start + width;
    d.start = start; d.end = end; d.mid = (start + end) / 2;
    ang = end + gap;
    const vals = d.validators.slice().sort((a, b) => a.stakeSol - b.stakeSol);
    let idx = 0;
    for (let r = R_MIN; r <= R_MAX + 1e-6 && idx < vals.length; r += R_SPACING) {
      const cap = Math.max(1, Math.floor((width * r) / ARC));
      for (let j = 0; j < cap && idx < vals.length; j++, idx++) {
        const a = start + ((j + 0.5) / cap) * width;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        const v = vals[idx];
        const h = clamp(0.5 + (Math.log10(Math.max(1, v.stakeSol)) - 1.1) * 0.68, 0.42, 3.3);
        const col = v.delinquent ? '#ff4d4d' : d.other ? '#62779f' : d.color;
        towersData.push({ x, z, h, v, color: col, district: d.key, rot: (a * 1.7 + r) % (Math.PI / 2) });
      }
    }
  }

  state.districts = districts.map((d) => ({
    id: d.id, key: d.key, color: d.color, other: d.other,
    sharePct: d.sharePct, validators: d.validatorsCount, stakeSol: d.stakeSol,
  }));
  state.towerCount = list.length;

  const count = towersData.length;
  if (!count) return;
  towerMesh = new THREE.InstancedMesh(towerGeo, towerMatTemplate, count);
  capMesh = new THREE.InstancedMesh(capGeo, capMatTemplate, count);
  const dummy = new THREE.Object3D();
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const e = towersData[i];
    dummy.position.set(e.x, 0, e.z); dummy.rotation.set(0, e.rot, 0); dummy.scale.set(1, e.h, 1);
    dummy.updateMatrix(); towerMesh.setMatrixAt(i, dummy.matrix);
    c.set(e.color); towerMesh.setColorAt(i, c);
    dummy.position.set(e.x, e.h + 0.02, e.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1);
    dummy.updateMatrix(); capMesh.setMatrixAt(i, dummy.matrix);
    capMesh.setColorAt(i, c.clone().multiplyScalar(1.8));
  }
  towerMesh.instanceMatrix.needsUpdate = true;
  capMesh.instanceMatrix.needsUpdate = true;
  if (towerMesh.instanceColor) towerMesh.instanceColor.needsUpdate = true;
  if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;
  worldGroup.add(towerMesh);
  worldGroup.add(capMesh);

  if (quality.mobile) {
    if (capGlow) { worldGroup.remove(capGlow); capGlow.geometry.dispose(); capGlow = null; }
    if (!glowTex) glowTex = makeGlowTexture();
    const gpos = new Float32Array(count * 3), gcol = new Float32Array(count * 3);
    const gc = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const e = towersData[i];
      gpos[i * 3] = e.x; gpos[i * 3 + 1] = e.h + 0.04; gpos[i * 3 + 2] = e.z;
      gc.set(e.color); gcol[i * 3] = gc.r; gcol[i * 3 + 1] = gc.g; gcol[i * 3 + 2] = gc.b;
    }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(gpos, 3));
    gg.setAttribute('color', new THREE.BufferAttribute(gcol, 3));
    capGlow = new THREE.Points(gg, new THREE.PointsMaterial({
      map: glowTex, size: 0.5, sizeAttenuation: true, vertexColors: true, transparent: true,
      opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    worldGroup.add(capGlow);
  }

  renderLegend(p);
  hoverRing.visible = false;
}

function updateDistrictShares(p) {
  const list = p && p.validatorsList;
  if (!state.districts.length || !list) return;
  const named = new Map();
  let other = null;
  for (const d of state.districts) { if (d.other) other = d; else named.set(d.key, d); }
  const sums = new Map();
  let total = 0;
  for (const v of list) {
    if (v.delinquent) continue;
    const d = named.get(v.client) || other;
    if (!d) continue;
    sums.set(d, (sums.get(d) || 0) + v.stakeSol);
    total += v.stakeSol;
  }
  for (const d of state.districts) {
    const s = sums.get(d) || 0;
    d.stakeSol = s;
    d.sharePct = total ? (100 * s) / total : 0;
  }
}

function renderLegend(p) {
  if (!state.districts.length) return;
  ui.legend.innerHTML = state.districts.map((d) =>
    `<div class="legRow" title="${esc(d.id)} — ${d.validators} validators">` +
    `<span class="legDot" style="background:${d.color}"></span>` +
    `<span class="legName">${esc(d.id)}<span class="legSub">${d.validators} validators · ${fmtStake(d.stakeSol)} SOL</span></span>` +
    `<span class="legShare">${d.sharePct.toFixed(1)}%</span></div>`
  ).join('');
  if (p) {
    ui.legendStamp.textContent = `live · ${p.clientJoin.joinedValidators}/${p.clientJoin.totalValidators}`;
    ui.legendStamp.title = `${p.clientJoin.joinedValidators} of ${p.clientJoin.totalValidators} active validators joined to gossip client software`;
  }
  if (ui.mobLegend) {
    ui.mobLegend.innerHTML = state.districts.map((d) =>
      `<span class="mobLegChip" title="${esc(d.id)} — ${d.validators} validators · ${fmtStake(d.stakeSol)} SOL">` +
      `<i class="legDot" style="background:${d.color}"></i>${esc(d.id)} <b>${d.sharePct.toFixed(1)}%</b></span>`
    ).join('');
  }
}

// ---------------------------------------------------------------------------
// MAP HUD + INSPECTOR
// ---------------------------------------------------------------------------
function renderMapHud(p) {
  ui.hSlot.textContent = fmt(p.slot);
  ui.hTps.textContent = fmt(Math.round(p.tpsAvg));
  ui.hSlotMs.textContent = `${p.slotMsAvg.toFixed(1)} ms`;
  ui.hValidators.textContent = fmt(p.validators.active);
  ui.hStake.textContent = `${(p.stake.activeSol / 1e6).toFixed(1)}M SOL`;
  ui.hNakamoto.textContent = fmt(p.nakamoto33);
  ui.hEpoch.textContent = `${p.epoch} · ${p.epochProgressPct.toFixed(0)}%`;
  ui.hValidators.title = `${p.validators.active} active · ${p.validators.delinquent} delinquent (${p.validators.delinquentStakePct}% of stake) · ${p.clientJoin.joinedValidators}/${p.clientJoin.totalValidators} joined to gossip client software`;
  updateDistrictShares(p);
  renderLegend(p);
}

const DEFAULT_INSPECTOR = '<span class="inspHint">Hover or tap a tower to inspect a real validator — stake, client, commission, version, tip lag, status.</span>';

function renderInspector(entry) {
  if (ui.inspector) ui.inspector.classList.toggle('show', !!entry);
  if (!entry) { ui.inspectorBody.innerHTML = DEFAULT_INSPECTOR; return; }
  const col = entry.delinquent ? '#ff4d4d' : entry.districtColor || '#8fe8ff';
  const lag = entry.lagSlots;
  const lagTxt = lag == null ? '—' : lag <= 0 ? 'at tip · 0 slots' : `${fmt(lag)} slot${lag === 1 ? '' : 's'} behind`;
  ui.inspectorBody.innerHTML =
    `<div class="inspClient"><span class="legDot" style="background:${col}"></span>${esc(entry.client)}</div>` +
    `<div class="inspStake">${fmt(entry.stakeSol)} SOL</div>` +
    `<div class="inspStakeSub">${Number(entry.stakePct).toFixed(2)}% of stake · ${entry.delinquent ? 'delinquent' : 'active'}</div>` +
    `<div class="inspRow"><span>Node</span><b>${esc(entry.id)}</b></div>` +
    `<div class="inspRow"><span>Commission</span><b>${entry.commission}%</b></div>` +
    `<div class="inspRow"><span>Version</span><b>${esc(entry.version || '—')}</b></div>` +
    `<div class="inspRow"><span>Tip lag</span><b>${lagTxt}</b></div>` +
    `<div class="inspRow"><span>Status</span><b>${entry.delinquent ? 'DELINQUENT' : 'ACTIVE'}</b></div>` +
    `<span class="${entry.delinquent ? 'badgeDel' : 'badgeLive'}">${entry.delinquent ? 'DELINQUENT · MISSING VOTES' : 'ON TIP · VOTING'}</span>`;
}

function setHover(e) {
  if (state.hovered === e) return;
  state.hovered = e;
  if (e) { hoverRing.position.set(e.x, e.h + 0.12, e.z); hoverRing.visible = true; }
  else hoverRing.visible = false;
  renderInspector(e || state.selected);
}

function pickTower(clientX, clientY) {
  if (!towerMesh || !towersData.length) return null;
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera);
  const hits = raycaster.intersectObject(towerMesh);
  if (!hits.length) return null;
  const id = hits[0].instanceId;
  if (id == null) return null;
  const t = towersData[id];
  if (!t) return null;
  const d = state.districts.find((x) => x.key === t.district);
  return { ...t.v, districtColor: t.v.delinquent ? '#ff4d4d' : d ? d.color : '#8fe8ff' };
}

// ---------------------------------------------------------------------------
// NETWORK IMPACT PANEL
// ---------------------------------------------------------------------------
function renderImpact() {
  const sim = simulate(state.pulse, state.sim);
  ui.aiRange.value = String(sim.params.ai);
  ui.aiVal.textContent = `${sim.params.ai}%`;
  ui.sysRange.value = String(sim.params.systems);
  ui.sysVal.textContent = String(sim.params.systems);
  ui.proofVal.textContent = sim.params.proofs === 'off' ? 'Off — unverified' : sim.params.proofs === 'antt' ? 'AnTT proofs' : 'AnTT + adversarial QA';
  ui.proofSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.proof === sim.params.proofs));

  ui.impactStamp.textContent = state.pulse ? `live · ${sim.baseline.slotMsAvg} ms` : 'connecting…';
  ui.impactStamp.title = state.pulse ? `Live baseline: ${sim.baseline.slotMsAvg} ms slot · ${fmt(Math.round(sim.baseline.tpsAvg))} TPS` : '';

  ui.outSlot.textContent = `${sim.effectiveSlotMs.toFixed(1)} ms`;
  ui.outSlot.className = sim.slotDeltaPct > 0.05 ? 'good' : sim.slotDeltaPct < -0.05 ? 'bad' : '';
  ui.outSlot.title = `Agave baseline ${sim.humanMs.toFixed(1)} ms · ${signed(sim.slotDeltaPct)}%`;

  ui.outTps.textContent = `${fmt(sim.projectedTps)} (${signed(sim.tpsDeltaPct)}%)`;
  ui.outTps.className = sim.tpsDeltaPct > 0.05 ? 'good' : sim.tpsDeltaPct < -0.05 ? 'bad' : '';

  ui.outTip.textContent = sim.onTip ? 'ON TIP ✓' : 'LAGGING';
  ui.outTip.className = sim.onTip ? 'good' : 'bad';

  ui.outRisk.textContent = `${sim.bugRisk.toFixed(1)} / 100`;
  ui.outRisk.className = sim.bugRisk < 5 ? 'good' : sim.bugRisk < 20 ? 'warn' : 'bad';
  ui.outRisk.title = `Modeled risk introduced by the AI side: share × base(off=100, AnTT=38, AnTT+QA=10) ÷ √systems`;

  if (sim.largestClient.id) {
    ui.outExposure.textContent = `${sim.maxClientExposurePct.toFixed(1)}% of stake`;
    ui.outExposure.className = sim.maxClientExposurePct < 25 ? 'good' : sim.maxClientExposurePct < 40 ? 'warn' : 'bad';
    ui.outExposure.title = `Live top client: ${sim.largestClient.id} · ${sim.largestClient.stakePct.toFixed(1)}% of stake. Model: top-client share × human share (${100 - sim.params.ai}%). Adding an independent AI share shrinks single-implementation exposure.`;
  } else {
    ui.outExposure.textContent = '—';
    ui.outExposure.className = '';
    ui.outExposure.title = '';
  }

  const segs = [];
  const humans = 100 - sim.params.ai;
  if (humans > 0) for (let i = 0; i < 3; i++) segs.push(`<div class="spSeg spHuman" style="width:${(humans / 3).toFixed(3)}%"></div>`);
  if (sim.params.ai > 0)
    for (let i = 0; i < sim.params.systems; i++)
      segs.push(`<div class="spSeg spAI" style="width:${(sim.params.ai / sim.params.systems).toFixed(3)}%"></div>`);
  ui.splitBar.innerHTML = segs.join('');
  ui.splitLegend.innerHTML =
    `<span><i class="dot dotH"></i>3 human clients · ${humans.toFixed(0)}%</span>` +
    `<span><i class="dot dotA"></i>${sim.params.systems} AI prover${sim.params.systems > 1 ? 's' : ''} · ${sim.params.ai}%</span>`;
}

// ---------------------------------------------------------------------------
// RATTLE SIM
// ---------------------------------------------------------------------------
let lastStatus = '';

function clearTipBlocks() {
  for (const b of rattleBlocks) blocksGroup.remove(b);
  rattleBlocks.length = 0;
}

function spawnTipBlock() {
  if (rattleBlocks.length > 28) return;
  const a = Math.random() * Math.PI * 2;
  const m = new THREE.Mesh(blockGeo, Math.random() < 0.3 ? blockMatGold : blockMatCyan);
  m.position.set(Math.cos(a) * 9.4, 0.9 + Math.random() * 0.5, Math.sin(a) * 9.4);
  m.userData.tx = Math.cos(a) * 0.45;
  m.userData.tz = Math.sin(a) * 0.45;
  m.userData.ty = 1.4 + Math.random() * 0.8;
  blocksGroup.add(m);
  rattleBlocks.push(m);
}

function resetRattleRound() {
  state.act = 1; state.progress = 0; state.simdCount = 0; state.yell = 0; state.yellHeld = false;
  state.elapsed = 0; state.yellSeconds = 0; state.peakYell = 0; state.floatTimer = 0; state.kernelLevel = 0;
  state.lag = 2; state.tipTimer = 0; state.slotTimer = 0.45;
  state.slotNum = state.pulse ? state.pulse.slot : 48120;
  state.slotStep = state.pulse && state.pulse.slotMsAvg > 0 ? Math.max(1, Math.round((SLOT_INTERVAL * 1000) / state.pulse.slotMsAvg)) : 5;
  state.flashTimer = 0; state.act1Time = 0; state.act2Time = 0; lastStatus = '';
  state.spike = null; state.spikesHeld = 0; state.spikesTotal = 0; state.nextSpikeIn = 4.5;
  state.proposal = null; state.proposalIdx = 0; state.proposalsTotal = 0; state.proposalsHandled = 0;
  state.bugs = 0; state.badShipped = 0; state.statusNote = ''; state.statusNoteT = 0;
  ui.floats.innerHTML = '';
  if (ui.status) ui.status.classList.remove('alert', 'bad');
  confetti.forEach((m) => (m.visible = false));
  clearTipBlocks();
  ui.chips.forEach((c) => c.classList.remove('on'));
  ui.bar.classList.remove('act2');
  ui.barFill.style.width = '100%';
  ui.mainStat.textContent = START_MS + ' ms';
  ui.targetLbl.textContent = `RUST ${RUST_MS} ms`;
  ui.stageTag.textContent = 'STAGE 1 · BEAT RUST · SIMD 0/8';
  ui.status.textContent = 'the agents suck at performance — Agave is at 120 ms';
  setKernelLevel(0);
  updateRattleHud();
}

function openRattleIntro() {
  initAudio();
  ui.rattleIntro.classList.remove('hidden');
}

function startRattleSim() {
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  initAudio();
  resumeAudio();
  ui.rattleIntro.classList.add('hidden');
  ui.midModal.classList.add('hidden');
  ui.finalReport.classList.add('hidden');
  state.mode = 'rattle';
  state.phase = 'act1';
  state.selected = null;
  state.hovered = null;
  resetRattleRound();
  ui.mapHud.classList.add('hidden');
  ui.rattleHud.classList.remove('hidden');
  ui.yellWrap.classList.remove('hidden');
  rattleGroup.visible = true;
  coreTower.visible = false;
  coreHalo.visible = false;
  coreHalo2.visible = false;
  if (coreGlow) coreGlow.visible = false;
  if (capGlow) capGlow.material.opacity = 0.16;
  if (ui.impactPanel) ui.impactPanel.classList.remove('open');
  hoverRing.visible = false;
  towerMatTemplate.color.setHex(0x3a4560);
  capMatTemplate.color.setHex(0x4a5778);
  state.cam.tPol = 0.64;
  state.cam.tDist = 7.6;
  state.cam.tLookY = 1.3;
  updateRattleHud();
}

function exitRattle() {
  state.mode = 'map';
  state.phase = 'idle';
  state.yellHeld = false;
  state.yell = 0;
  state.spike = null;
  state.proposal = null;
  state.statusNoteT = 0;
  state.flashTimer = 0;
  updateAudio(0);
  ui.rattleHud.classList.add('hidden');
  ui.rattleIntro.classList.add('hidden');
  ui.midModal.classList.add('hidden');
  ui.finalReport.classList.add('hidden');
  ui.mapHud.classList.remove('hidden');
  ui.floats.innerHTML = '';
  clearTipBlocks();
  confetti.forEach((m) => (m.visible = false));
  rattleGroup.visible = false;
  coreTower.visible = true;
  coreHalo.visible = true;
  coreHalo2.visible = true;
  if (coreGlow) coreGlow.visible = true;
  if (capGlow) capGlow.material.opacity = 0.75;
  if (ui.impactPanel) ui.impactPanel.classList.remove('open');
  state.selected = null;
  state.hovered = null;
  hoverRing.visible = false;
  renderInspector(null);
  towerMatTemplate.color.setHex(0xffffff);
  capMatTemplate.color.setHex(0xffffff);
  state.cam.tPol = 0.72;
  state.cam.tDist = 22;
  state.cam.tLookY = 0.55;
  if (state.pulse) renderMapHud(state.pulse);
}

function startStage2() {
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  initAudio();
  resumeAudio();
  state.phase = 'act2';
  state.act = 2;
  state.elapsed = 0;
  state.yell = 0;
  state.yellHeld = false;
  state.tipTimer = 0;
  state.lag = 2;
  state.slotTimer = 0.45;
  state.slotNum = state.pulse ? state.pulse.slot : state.slotNum;
  state.slotStep = state.pulse && state.pulse.slotMsAvg > 0 ? Math.max(1, Math.round((SLOT_INTERVAL * 1000) / state.pulse.slotMsAvg)) : 5;
  state.flashTimer = 0;
  state.spike = null;
  state.proposal = null;
  state.proposalIdx = 0;
  state.statusNoteT = 0;
  state.nextSpikeIn = 4.2;
  lastStatus = '';
  ui.midModal.classList.add('hidden');
  ui.finalReport.classList.add('hidden');
  ui.yellWrap.classList.remove('hidden');
  ui.bar.classList.add('act2');
  ui.chips.forEach((c) => c.classList.add('on'));
  clearTipBlocks();
  confetti.forEach((m) => (m.visible = false));
  setKernelLevel(8);
  updateRattleHud();
}

function checkSimdUnlock() {
  while (state.simdCount < 8 && state.progress >= (state.simdCount + 1) / 8 - 1e-9) {
    const i = state.simdCount;
    state.simdCount++;
    ui.chips[i].classList.add('on');
    spawnFloat('+ ' + SIMD_NAMES[i], true);
    chime(i);
    setKernelLevel(state.simdCount);
  }
}

function stage1Clear() {
  state.phase = 'mid';
  state.act1Time = state.elapsed;
  state.yellHeld = false;
  playWinSound();
  burstConfetti();
  ui.midStats.textContent = `Rattle ${TARGET_MS} ms · Rust ${RUST_MS} ms · 8/8 SIMDs · ${state.act1Time.toFixed(1)}s`;
  ui.midModal.classList.remove('hidden');
  ui.yellWrap.classList.add('hidden');
  updateRattleHud();
}

function loadBest() {
  try {
    const b = JSON.parse(localStorage.getItem(BEST_KEY) || 'null');
    if (b && Number.isFinite(b.total)) return b;
  } catch (err) {}
  return null;
}

function finalWin() {
  state.phase = 'done';
  state.act2Time = state.tipTimer;
  state.yellHeld = false;
  state.spike = null;
  state.proposal = null;
  state.statusNoteT = 0;
  const bugs = state.bugs;
  const total = state.act1Time + state.act2Time;
  const rating = bugs > 0
    ? 'BUG SHIPPER'
    : total <= 34 ? 'RAGE PROMPT ENGINEER' : total <= 44 ? 'AGENT WHISPERER' : 'PATIENT YELLER';
  if (bugs === 0) {
    playWinSound();
    burstConfetti();
  } else {
    buzzSound();
  }
  ui.winRating.textContent = rating;
  ui.winRating.classList.toggle('bad', bugs > 0);
  updateWinKernelRow();
  ui.rTip.textContent = `${state.act2Time.toFixed(1)}s · final lag ${state.lag}/7`;
  if (ui.rSpikes) ui.rSpikes.textContent = `${state.spikesHeld} / ${state.spikesTotal}`;
  if (ui.rProposals) ui.rProposals.textContent = `${state.proposalsHandled} / ${state.proposalsTotal}`;
  if (ui.rBugs) {
    ui.rBugs.textContent = String(bugs);
    ui.rBugs.classList.toggle('rbad', bugs > 0);
  }
  if (ui.rBugTick) {
    ui.rBugTick.textContent = bugs > 0 ? '✕' : '✓';
    ui.rBugTick.classList.toggle('rbad', bugs > 0);
  }
  let best = loadBest();
  let newBest = false;
  if (bugs === 0 && (!best || total < best.total)) {
    newBest = true;
    best = { total: +total.toFixed(1), rating };
    try { localStorage.setItem(BEST_KEY, JSON.stringify(best)); } catch (err) {}
  }
  const bestLine = best
    ? `Personal best  ${Number(best.total).toFixed(1)}s${newBest ? '  ·  NEW BEST' : '  ·  ' + String(best.rating || '').toLowerCase()}\n`
    : '';
  const sim = simulate(state.pulse, state.sim);
  ui.rSplit.textContent = `3 human clients ${sim.stakeSplit.humanPct.toFixed(0)}% · ${sim.params.systems} AI provers ${sim.stakeSplit.aiPct.toFixed(0)}%`;
  ui.winStats.textContent =
    `Stage 1  ${state.act1Time.toFixed(1)}s   beat Rust · Rattle ${TARGET_MS} ms vs Rust ${RUST_MS} ms\n` +
    `Stage 2  ${state.act2Time.toFixed(1)}s   on tip · ${bugs} critical bug${bugs === 1 ? '' : 's'}\n` +
    `Slot spikes  ${state.spikesHeld} held / ${state.spikesTotal} hit\n` +
    `SIMD proposals  ${state.proposalsHandled} handled / ${state.proposalsTotal}  ·  ${state.badShipped} bad shipped\n` +
    bestLine +
    `Yelling  ${state.yellSeconds.toFixed(1)}s total  ·  peak ${Math.min(140, Math.round(state.peakYell * 100))}%\n` +
    `Network at ${sim.params.ai}% Rattle stake: ${sim.effectiveSlotMs.toFixed(1)} ms slot · ${fmt(sim.projectedTps)} TPS (${signed(sim.tpsDeltaPct)}%)`;
  ui.finalReport.classList.remove('hidden');
  ui.yellWrap.classList.add('hidden');
  updateRattleHud();
}

function burstConfetti() {
  for (const m of confetti) {
    m.visible = true;
    m.position.set((Math.random() - 0.5) * 4.5, 2.0 + Math.random() * 1.6, -0.8 + Math.random() * 2.4);
    m.userData.vel.set((Math.random() - 0.5) * 5.5, 3.2 + Math.random() * 5, (Math.random() - 0.5) * 4);
    m.userData.rot.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
    m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
  }
}

function renderProposalCard() {
  const card = ui.proposalCard;
  if (!card) return;
  const p = state.proposal;
  if (!p) {
    if (!card.classList.contains('hidden')) card.classList.add('hidden');
    return;
  }
  const bad = p.def.kind === 'bad';
  if (card.classList.contains('hidden')) card.classList.remove('hidden');
  card.classList.toggle('good', !bad);
  card.classList.toggle('bad', bad);
  const left = Math.max(0, p.dur - p.t);
  if (ui.propTitle.textContent !== p.def.title) ui.propTitle.textContent = p.def.title;
  const action = bad ? 'LET GO → VETO' : 'KEEP YELLING → SHIP';
  if (ui.propAction.textContent !== action) ui.propAction.textContent = action;
  ui.propTimer.textContent = left.toFixed(1) + 's';
  ui.propBarFill.style.width = Math.max(0, 100 * (1 - p.t / p.dur)).toFixed(1) + '%';
}

function startProposal() {
  const def = PROPOSALS[state.proposalIdx];
  if (!def) return;
  state.proposalIdx++;
  state.proposal = { def, t: 0, dur: PROPOSAL_DUR };
  if (def.kind === 'bad') {
    tone(196, 0.14, 'sawtooth', 0.06);
    tone(147, 0.18, 'square', 0.05, 0.09);
  } else {
    tone(660, 0.09, 'triangle', 0.06);
    tone(880, 0.1, 'triangle', 0.05, 0.07);
  }
  spawnFloat(def.kind === 'bad' ? 'BAD SIMD PROPOSAL' : 'SIMD PROPOSAL', def.kind === 'good');
}

function resolveProposal() {
  const p = state.proposal;
  if (!p) return;
  state.proposal = null;
  state.proposalsTotal++;
  const heldHigh = state.yell >= 0.55;
  const low = state.yell < 0.45;
  if (p.def.kind === 'good') {
    if (heldHigh) {
      state.proposalsHandled++;
      state.tipTimer = Math.min(ACT2_GOAL, state.tipTimer + 0.4);
      state.statusNote = 'SIMD SHIPPED — faster client';
      state.statusNoteT = 1.8;
      spawnFloat('SIMD SHIPPED', true);
      chime(6);
    } else {
      state.lag = Math.min(7, state.lag + 1);
      state.statusNote = 'SIMD STALLED — LAG +1';
      state.statusNoteT = 1.8;
      spawnFloat('SIMD STALLED', false);
      buzzSound();
    }
  } else {
    if (low) {
      state.proposalsHandled++;
      state.tipTimer = Math.min(ACT2_GOAL, state.tipTimer + 0.4);
      state.statusNote = 'VETOED — critical bug prevented';
      state.statusNoteT = 1.8;
      spawnFloat('VETOED — 0 BUGS', true);
      chime(5);
    } else {
      state.badShipped++;
      state.bugs++;
      state.lag = Math.min(7, state.lag + 2);
      state.statusNote = 'BUG SHIPPED — CRITICAL BUG +1';
      state.statusNoteT = 2.1;
      spawnFloat('BUG SHIPPED', false);
      buzzSound();
      if (state.lag >= 7) {
        state.lag = 2; state.tipTimer = 0; state.flashTimer = 1.7;
      }
    }
  }
  renderProposalCard();
}

function updateRattleHud() {
  const act2 = state.act === 2 || state.phase === 'act2' || state.phase === 'done';
  const spike = state.spike;
  const prop = state.proposal;
  ui.bar.classList.toggle('act2', act2);
  renderProposalCard();
  if (ui.status) {
    ui.status.classList.toggle('alert', !!spike || !!(prop && prop.def.kind === 'bad'));
    ui.status.classList.toggle('bad', !!(prop && prop.def.kind === 'bad') || state.statusNoteT > 0 && state.bugs > 0 && state.statusNote.indexOf('BUG') === 0);
  }

  if (!act2) {
    const ms = START_MS + (TARGET_MS - START_MS) * state.progress;
    ui.mainStat.textContent = Math.round(ms) + ' ms';
    ui.targetLbl.textContent = `RUST ${RUST_MS} ms`;
    ui.barFill.style.width = ((ms / START_MS) * 100).toFixed(2) + '%';
    ui.stageTag.textContent = state.phase === 'mid' ? 'STAGE 1 CLEARED · RUST BEATEN' : `STAGE 1 · BEAT RUST · SIMD ${state.simdCount}/8`;
  } else {
    ui.mainStat.textContent = `ON TIP ${state.tipTimer.toFixed(1)}s`;
    ui.targetLbl.textContent = `LAG ${state.lag}/7 · GOAL ${ACT2_GOAL}s`;
    ui.barFill.style.width = Math.min(100, (state.tipTimer / ACT2_GOAL) * 100).toFixed(2) + '%';
    ui.stageTag.textContent = `STAGE 2 · STAY ON TIP · SLOT ${state.slotNum.toLocaleString('en-US')}`;
  }

  let status;
  if (state.phase === 'act1') {
    if (state.yell < 0.15) status = 'the agents suck at performance — Agave is at 120 ms';
    else if (state.progress < 0.5) status = "they're typing faster... keep yelling";
    else if (state.progress < 0.85) status = 'ADD SIMDS. ADD SIMDS.';
    else status = 'almost faster than Rust...';
  } else if (state.phase === 'mid') {
    status = 'Rust beaten. next: keep the client on tip.';
  } else if (state.phase === 'act2') {
    if (prop) status = prop.def.kind === 'bad' ? 'BAD SIMD — LET GO TO VETO IT' : 'GOOD SIMD — KEEP YELLING TO SHIP';
    else if (state.statusNoteT > 0 && state.statusNote) status = state.statusNote;
    else if (spike) status = `SLOT SPIKE — KEEP YELLING ${Math.max(0, spike.dur - spike.t).toFixed(1)}s`;
    else if (state.flashTimer > 0) status = 'FELL OFF TIP — YELL HARDER';
    else if (state.lag <= 2) status = 'on tip. agents are cooking.';
    else if (state.lag >= 5) status = 'falling behind the tip — YELL';
    else status = 'closing the gap... keep yelling';
  } else {
    status = state.bugs > 0 ? `${state.bugs} critical bug${state.bugs === 1 ? '' : 's'} shipped` : 'on tip · no critical network bugs';
  }
  if (status !== lastStatus) {
    lastStatus = status;
    ui.status.textContent = status;
  }

  const level = Math.min(1, state.yell / 1.15);
  ui.yellLevel.style.width = (level * 100).toFixed(1) + '%';
  ui.yellBtn.classList.toggle('yelling', state.yell > 0.45);
  if (state.phase === 'act1' || state.phase === 'act2') {
    let label;
    if (prop) {
      label = prop.def.kind === 'good'
        ? 'KEEP YELLING — SHIP THE SIMD'
        : (state.yell > 0.45 ? 'LET GO TO VETO THE SIMD' : 'VETOED — HOLD TO YELL');
    } else {
      label = state.yell > 0.45 ? 'KEEP YELLING' : 'HOLD TO YELL — SPACE / TAP';
    }
    if (ui.yellLabel.textContent !== label) ui.yellLabel.textContent = label;
  }
}

function updateRattleGame(dt) {
  const playing = state.mode === 'rattle' && (state.phase === 'act1' || state.phase === 'act2');
  if (playing) {
    state.elapsed += dt;
    const rawMic = readMic();
    state.micLevel += (rawMic - state.micLevel) * Math.min(1, dt * 12);
    let target = state.yellHeld ? 1 : 0;
    if (state.micOn) target = Math.max(target, state.micLevel);
    const smoothing = target > state.yell ? 9 : 5;
    state.yell += (target - state.yell) * Math.min(1, dt * smoothing);
    if (state.yell < 0) state.yell = 0;
    if (state.yell > state.peakYell) state.peakYell = state.yell;

    if (state.phase === 'act1') {
      if (state.yell > 0.35) {
        state.progress += (dt * state.yell) / WIN_SECONDS_FULL_YELL;
        if (state.yell > 0.5) state.yellSeconds += dt;
      } else {
        state.progress -= dt * 0.018;
        if (state.progress < 0) state.progress = 0;
      }
      checkSimdUnlock();
      if (state.progress >= 1) {
        state.progress = 1;
        checkSimdUnlock();
        stage1Clear();
        updateAudio(0);
        return;
      }
    } else {
      if (state.yell > 0.5) state.yellSeconds += dt;
      if (state.statusNoteT > 0) state.statusNoteT = Math.max(0, state.statusNoteT - dt);

      if (!state.proposal && !state.spike && state.proposalIdx < PROPOSALS.length &&
          state.tipTimer >= PROPOSAL_AT[state.proposalIdx] &&
          state.tipTimer < ACT2_GOAL - PROPOSAL_DUR - 0.4 && state.flashTimer <= 0) {
        startProposal();
      }
      if (state.proposal) {
        state.proposal.t += dt;
        const p = state.proposal;
        if (p.def.kind === 'bad' && p.t > 0.3 && state.yell < 0.45) resolveProposal();
        else if (p.t >= p.dur) resolveProposal();
      } else {
        if (!state.spike) {
          state.nextSpikeIn -= dt;
          if (state.nextSpikeIn <= 0 && state.tipTimer > 1.2 && state.tipTimer < ACT2_GOAL - 3.6) {
            state.spike = { t: 0, dur: 2.6, fails: 0 };
            spawnFloat('SLOT SPIKE', false);
            buzzSound();
          }
        }
        if (state.spike) {
          state.spike.t += dt;
          if (state.spike.t >= state.spike.dur) {
            state.spikesTotal++;
            if (state.spike.fails === 0) {
              state.spikesHeld++;
              spawnFloat('SPIKE HELD', true);
              chime(7);
            } else {
              spawnFloat('SPIKE MISSED', false);
            }
            state.spike = null;
            state.nextSpikeIn = 4.4 + Math.random() * 1.4;
          }
        }
      }

      const ramp = Math.min(1, state.tipTimer / ACT2_GOAL);
      const slotDur = SLOT_INTERVAL * (1 - 0.26 * ramp);
      state.slotTimer -= dt * (state.spike ? 1.8 : 1);
      if (state.slotTimer <= 0) {
        state.slotTimer += slotDur;
        state.slotNum += state.slotStep;
        spawnTipBlock();
        tickSound();
        if (!state.proposal) {
          const need = state.spike ? 0.72 : 0.55;
          if (state.yell >= need) state.lag = Math.max(0, state.lag - 1);
          else {
            state.lag = Math.min(7, state.lag + 1);
            if (state.spike) state.spike.fails++;
          }
          if (state.lag >= 7) {
            state.lag = 2; state.tipTimer = 0; state.flashTimer = 1.7; buzzSound();
            if (state.spike) {
              state.spikesTotal++;
              state.spike = null;
              state.nextSpikeIn = 4.5;
            }
          }
        }
      }

      if (state.lag <= 2) state.tipTimer += dt;
      else state.tipTimer = Math.max(0, state.tipTimer - dt * 1.5);
      if (state.tipTimer >= ACT2_GOAL) {
        state.tipTimer = ACT2_GOAL;
        finalWin();
        updateAudio(0);
        return;
      }
    }
    if (state.flashTimer > 0) state.flashTimer -= dt;
    updateRattleHud();
  } else {
    state.yell += (0 - state.yell) * Math.min(1, dt * 6);
    state.micLevel += (0 - state.micLevel) * Math.min(1, dt * 6);
    if (state.flashTimer > 0) state.flashTimer -= dt;
  }
  updateAudio(playing ? Math.min(1.4, state.yell) : 0);
}

function spawnFloat(textOverride, blue = false) {
  if (ui.floats.children.length > 12) return;
  const r = robots[Math.floor(Math.random() * robots.length)];
  if (!r) return;
  r.anchor.getWorldPosition(WC.v);
  WC.v.project(camera);
  if (WC.v.z > 1) return;
  const x = (WC.v.x * 0.5 + 0.5) * window.innerWidth;
  const y = (-WC.v.y * 0.5 + 0.5) * window.innerHeight;
  const el = document.createElement('div');
  el.className = 'float' + (blue || Math.random() < 0.3 ? ' blue' : '');
  el.textContent = textOverride || FLOAT_WORDS[Math.floor(Math.random() * FLOAT_WORDS.length)];
  el.style.left = x + 'px';
  el.style.top = y + 'px';
  el.style.fontSize = (14 + Math.random() * 8).toFixed(0) + 'px';
  ui.floats.appendChild(el);
  el.addEventListener('animationend', () => el.remove());
}

// ---------------------------------------------------------------------------
// WORLD ANIMATION + CAMERA
// ---------------------------------------------------------------------------
function updateWorld(dt, t) {
  const rattle = state.mode === 'rattle';
  const playing = rattle && (state.phase === 'act1' || state.phase === 'act2');
  const celebrate = rattle && (state.phase === 'mid' || state.phase === 'done');
  const yell = celebrate ? 1 : state.yell;

  if (!rattle) {
    coreHalo.rotation.y += dt * 0.45;
    coreHalo2.rotation.y -= dt * 0.3;
    coreTower.material.emissiveIntensity = 1.35 + Math.sin(t * 2.1) * 0.35;
    coreTower.scale.y = 1 + Math.sin(t * 1.4) * 0.04;
    coreLight.intensity = 48 + Math.sin(t * 2.1) * 10;
    if (coreGlow) coreGlow.material.opacity = 0.42 + Math.sin(t * 2.1) * 0.08;
  }

  if (rattle) {
    const tall = 1.55 + state.simdCount * 0.42 + (state.phase === 'act2' || state.phase === 'done' ? 0.35 : state.progress * 0.3);
    rattleTower.scale.y = tall;
    const thick = 1 + state.simdCount * 0.03;
    rattleTower.scale.x = thick;
    rattleTower.scale.z = thick;
    const col = WC.cRed.clone().lerp(WC.cGold, state.simdCount / 8);
    if (state.spike) col.lerp(WC.cGold, 0.5 + 0.5 * Math.abs(Math.sin(t * 12)));
    if (state.proposal) {
      const bad = state.proposal.def.kind === 'bad';
      const pulse = 0.5 + 0.5 * Math.abs(Math.sin(t * (bad ? 16 : 8)));
      if (bad) col.lerp(WC.cRed, 0.7 + 0.3 * pulse);
      else col.lerp(WC.cGold, 0.55 + 0.35 * pulse);
    }
    rattleTower.material.emissive.copy(col);
    rattleTower.material.emissiveIntensity = 0.45 + state.simdCount * 0.11 + yell * 2.2 + (celebrate ? 0.9 : 0);
    rattleHalo.position.y = 0.22 + tall * 0.82;
    rattleHalo.rotation.y += dt * (0.8 + yell * 1.6);
    rattleHalo2.position.y = 0.22 + tall * 0.45;
    rattleHalo2.rotation.y -= dt * (0.5 + yell * 1.2);
    rattleLight.position.y = 0.22 + tall * 0.7;
    rattleLight.intensity = celebrate ? 90 : 12 + yell * 70;
    if (rattleGlow) {
      rattleGlow.position.y = 0.22 + tall * 0.62;
      const gs = 3.4 + state.simdCount * 0.3 + yell * 1.5 + (celebrate ? 1.6 : 0);
      rattleGlow.scale.set(gs, gs, 1);
      rattleGlow.material.opacity = Math.min(1, 0.34 + state.simdCount * 0.05 + yell * 0.32 + (celebrate ? 0.22 : 0));
    }

    for (const r of robots) {
      const spd = celebrate ? 3.2 : 0.3 + yell * 2.6;
      r.group.position.y = Math.abs(Math.sin(t * spd * 3 + r.phase)) * 0.028 * (celebrate ? 1 : yell);
      if (celebrate) {
        r.group.rotation.z = Math.sin(t * 6.5 + r.phase) * 0.14;
        r.group.position.y = Math.abs(Math.sin(t * 6.5 + r.phase)) * 0.26;
      } else {
        r.group.rotation.z = Math.sin(t * 38 + r.phase) * 0.02 * yell;
      }
      r.head.rotation.x = -0.05 + Math.sin(t * spd * 2 + r.phase) * 0.02 - yell * 0.1;
      r.head.rotation.y = Math.sin(t * 0.7 + r.phase) * 0.08;
      r.handL.position.y = r.handL.userData.baseY + Math.abs(Math.sin(t * spd * 8.5 + r.phase)) * 0.04;
      r.handR.position.y = r.handR.userData.baseY + Math.abs(Math.sin(t * spd * 8.5 + r.phase + Math.PI)) * 0.04;
      r.handL.position.x = -0.14 + Math.sin(t * spd * 5 + r.phase) * 0.02;
      r.handR.position.x = 0.14 + Math.sin(t * spd * 5 + r.phase + Math.PI) * 0.02;
      r.eyeMat.emissiveIntensity = 0.9 + yell * 3.2 + (celebrate ? Math.abs(Math.sin(t * 9 + r.phase)) * 1.4 : 0);
      if (celebrate) r.eyeMat.emissive.copy(WC.eyeHot).lerp(WC.eyeGold, 0.5 + 0.5 * Math.sin(t * 6 + r.phase));
      else r.eyeMat.emissive.copy(r.eyeBase).lerp(WC.eyeHot, Math.min(1, yell));
      r.antennaMat.emissiveIntensity = 0.5 + yell * 2.6;
      r.bellyMat.emissiveIntensity = 0.7 + yell * 2.4;
    }
  }

  // floating labels
  if (playing && state.yell > 0.32) {
    state.floatTimer -= dt;
    if (state.floatTimer <= 0) {
      spawnFloat();
      state.floatTimer = Math.max(0.09, 0.3 - state.yell * 0.12);
    }
  }

  // tip blocks
  for (let i = rattleBlocks.length - 1; i >= 0; i--) {
    const b = rattleBlocks[i];
    const dx = b.userData.tx - b.position.x;
    const dy = b.userData.ty - b.position.y;
    const dz = b.userData.tz - b.position.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const step = 11 * dt;
    if (dist <= step + 0.35) {
      blocksGroup.remove(b);
      rattleBlocks.splice(i, 1);
    } else {
      b.position.x += (dx / dist) * step;
      b.position.y += (dy / dist) * step;
      b.position.z += (dz / dist) * step;
      b.rotation.x += dt * 2.2;
      b.rotation.y += dt * 1.6;
    }
  }

  // confetti
  for (const m of confetti) {
    if (!m.visible) continue;
    m.userData.vel.y -= dt * 7.2;
    m.position.addScaledVector(m.userData.vel, dt);
    m.rotation.x += m.userData.rot.x * dt;
    m.rotation.y += m.userData.rot.y * dt;
    m.rotation.z += m.userData.rot.z * dt;
    if (m.position.y < -1.6) m.visible = false;
  }

  if (dust) dust.rotation.y += dt * 0.02;
}

function updateCamera(dt, t) {
  const rattle = state.mode === 'rattle';
  if (!rattle && !drag.active && !live.reducedMotion) state.cam.tAz += dt * 0.05;
  if (rattle) state.cam.tAz = live.reducedMotion ? 0.12 : Math.sin(t * 0.22) * 0.16;
  const kAz = 1 - Math.exp(-dt * 1.8);
  const diff = ((state.cam.tAz - state.cam.az + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  state.cam.az += diff * kAz;
  const k = 1 - Math.exp(-dt * 2.4);
  state.cam.pol += (state.cam.tPol - state.cam.pol) * k;
  state.cam.dist += (state.cam.tDist - state.cam.dist) * k;
  state.cam.lookY += (state.cam.tLookY - state.cam.lookY) * k;

  const aspect = window.innerWidth / window.innerHeight;
  const fit = clamp(1.05 / aspect, 1, 2.45);
  const dist = state.cam.dist * (rattle ? Math.max(1, Math.min(1.9, fit * 0.86)) : fit);
  const playing = rattle && (state.phase === 'act1' || state.phase === 'act2');
  const shake = playing && !live.reducedMotion ? state.yell * 0.055 : 0;
  const pol = state.cam.pol, az = state.cam.az;
  camera.position.set(
    dist * Math.sin(pol) * Math.sin(az) + (Math.random() - 0.5) * shake,
    dist * Math.cos(pol) + (Math.random() - 0.5) * shake * 0.6,
    dist * Math.sin(pol) * Math.cos(az) + (Math.random() - 0.5) * shake * 0.5
  );
  camera.lookAt(0, state.cam.lookY, 0);
}

// ---------------------------------------------------------------------------
// SHARE
// ---------------------------------------------------------------------------
function resultText(withUrl) {
  const total = (state.act1Time + state.act2Time).toFixed(1);
  const k = bench.results[8];
  const kTxt = k && typeof k.speedup === 'number' ? ` · kernel ${k.speedup.toFixed(2)}× vs scalar (measured ${k.ms.toFixed(2)} ms on my device)` : '';
  const sim = simulate(state.pulse, state.sim);
  const bugs = state.bugs || 0;
  const base =
    `I dropped an AI-built Solana client into a live 3D map of the real validator network, then yelled at its agents to add SIMDs until it beat Rust and stayed on tip — ${ui.winRating.textContent.toLowerCase()}, ${total}s, ${bugs} critical bug${bugs === 1 ? '' : 's'}${kTxt}. ` +
    `At ${sim.params.ai}% Rattle stake the model shows ${sim.effectiveSlotMs.toFixed(1)} ms slots and ${fmt(sim.projectedTps)} TPS.`;
  return withUrl ? `${base} Try it: ${location.href}` : base;
}

// ---------------------------------------------------------------------------
// INPUT + BINDINGS
// ---------------------------------------------------------------------------
function onPointerDown(e) {
  const t = e.target;
  if (t && t.closest && t.closest('button, a, input, .panel, .modal, .overlay, #topbar, #mobBanner, #mobLegend')) return;
  if (state.mode === 'rattle') {
    if (state.phase === 'act1' || state.phase === 'act2') {
      state.yellHeld = true;
      if (e.cancelable) e.preventDefault();
    }
    return;
  }
  if (state.mode === 'map') {
    if (e.pointerType === 'touch') touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size >= 2) {
      const pts = Array.from(touches.values());
      pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      drag.active = false;
      setHover(null);
      return;
    }
    drag.active = true;
    drag.moved = 0;
    drag.x = e.clientX;
    drag.y = e.clientY;
  }
}

function onPointerMove(e) {
  if (state.mode !== 'map') return;
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size >= 2 && e.pointerType === 'touch') {
    const pts = Array.from(touches.values());
    const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    if (pinchDist > 0 && d > 0) {
      state.cam.tDist = clamp(state.cam.tDist * (pinchDist / d), 13, 30);
      pinchDist = d;
    }
    drag.active = false;
    return;
  }
  if (drag.active) {
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    state.cam.tAz -= dx * 0.0052;
    state.cam.az = state.cam.tAz;
    state.cam.tPol = clamp(state.cam.tPol - dy * 0.0036, 0.35, 1.32);
    state.cam.pol = state.cam.tPol;
    setHover(null);
    return;
  }
  if (e.pointerType === 'touch') return;
  const t = e.target;
  if (t && t.closest && t.closest('button, a, input, .panel, .modal, .overlay, #topbar, #rattleHud')) {
    setHover(null);
    return;
  }
  const entry = pickTower(e.clientX, e.clientY);
  setHover(entry);
}

function onPointerUp(e) {
  if (e.pointerType === 'touch') {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinchDist = 0;
  }
  if (drag.active) {
    const wasClick = drag.moved < 6;
    drag.active = false;
    if (wasClick && state.mode === 'map') {
      const entry = pickTower(e.clientX, e.clientY);
      state.selected = entry;
      setHover(entry);
      if (!entry) renderInspector(null);
    }
  }
  state.yellHeld = false;
}

function bindEvents() {
  ui.livePill.addEventListener('click', () => fetchPulse());
  ui.muteBtn.addEventListener('click', () => {
    audio.muted = !audio.muted;
    ui.muteBtn.textContent = audio.muted ? '🔇' : '🔊';
    ui.muteBtn.classList.toggle('off', audio.muted);
    if (audio.master && audio.ctx) audio.master.gain.setTargetAtTime(audio.muted ? 0 : 0.9, audio.ctx.currentTime, 0.02);
  });

  ui.insertBtn.addEventListener('click', openRattleIntro);
  ui.startRattleBtn.addEventListener('click', startRattleSim);
  ui.cancelRattleBtn.addEventListener('click', () => ui.rattleIntro.classList.add('hidden'));
  ui.nextStageBtn.addEventListener('click', startStage2);
  ui.backToMapBtn.addEventListener('click', exitRattle);
  ui.liveMapBtn.addEventListener('click', exitRattle);
  ui.micBtn.addEventListener('click', toggleMic);

  if (ui.inspClose) ui.inspClose.addEventListener('click', () => {
    state.selected = null;
    state.hovered = null;
    hoverRing.visible = false;
    renderInspector(null);
  });
  if (ui.impactToggle) ui.impactToggle.addEventListener('click', () => ui.impactPanel.classList.toggle('open'));
  if (ui.impactClose) ui.impactClose.addEventListener('click', () => ui.impactPanel.classList.remove('open'));

  let bannerDismissed = false;
  try { bannerDismissed = localStorage.getItem('ontip-mobile-banner-dismissed') === '1'; } catch (err) {}
  if (ui.mobBanner && !bannerDismissed) ui.mobBanner.classList.add('show');
  if (ui.mobBannerClose) ui.mobBannerClose.addEventListener('click', () => {
    ui.mobBanner.classList.remove('show');
    try { localStorage.setItem('ontip-mobile-banner-dismissed', '1'); } catch (err) {}
    layoutMobTop();
  });
  requestAnimationFrame(layoutMobTop);
  setTimeout(layoutMobTop, 150);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layoutMobTop).catch(() => {});

  ui.againBtn.addEventListener('click', () => {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    ui.finalReport.classList.add('hidden');
    ui.midModal.classList.add('hidden');
    initAudio(); resumeAudio();
    state.phase = 'act1';
    resetRattleRound();
    ui.yellWrap.classList.remove('hidden');
    updateRattleHud();
  });

  ui.copyBtn.addEventListener('click', async () => {
    const text = resultText(true);
    try {
      await navigator.clipboard.writeText(text);
      ui.copyBtn.textContent = 'COPIED!';
      setTimeout(() => (ui.copyBtn.textContent = 'COPY RESULT'), 1600);
    } catch (err) {
      window.prompt('Copy this:', text);
    }
  });

  ui.aiRange.addEventListener('input', (e) => {
    state.sim.ai = Number(e.target.value);
    renderImpact();
  });
  ui.sysRange.addEventListener('input', (e) => {
    state.sim.systems = Number(e.target.value);
    renderImpact();
  });
  ui.proofSeg.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-proof]');
    if (!btn) return;
    state.sim.proofs = btn.dataset.proof;
    renderImpact();
  });

  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space') return;
    e.preventDefault();
    if (!ui.rattleIntro.classList.contains('hidden')) {
      startRattleSim();
      return;
    }
    if (state.mode === 'rattle' && (state.phase === 'act1' || state.phase === 'act2')) state.yellHeld = true;
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') state.yellHeld = false;
  });
  window.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', (e) => {
    if (e.pointerType === 'touch') { touches.delete(e.pointerId); if (touches.size < 2) pinchDist = 0; }
    drag.active = false;
    state.yellHeld = false;
  });
  window.addEventListener('contextmenu', (e) => e.preventDefault());

  // stop all live polling + in-flight requests when the page is not being looked at; resume on return
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') live.focused = true;
    handleViewChange();
  });
  window.addEventListener('focus', () => { live.focused = true; handleViewChange(); });
  window.addEventListener('blur', () => { live.focused = false; handleViewChange(); });
  window.addEventListener('pagehide', () => { live.focused = false; handleViewChange(); });
  window.addEventListener('pageshow', () => { live.focused = true; handleViewChange(); });
  window.addEventListener(
    'wheel',
    (e) => {
      if (state.mode !== 'map') return;
      state.cam.tDist = clamp(state.cam.tDist + e.deltaY * 0.01, 13, 30);
    },
    { passive: true }
  );
}

// ---------------------------------------------------------------------------
// BOOT
// ---------------------------------------------------------------------------
let glOk = true;
try {
  initScene();
} catch (err) {
  console.error('ON TIP WebGL init failed', err);
  glOk = false;
}
if (glOk) {
  initKernelBench();
  bindEvents();
  if (new URLSearchParams(location.search).has('rattle')) startRattleSim();
  renderImpact();
  renderLivePill();
  fetchPulse();
  setInterval(renderLivePill, 1000);
} else {
  showGlFail();
}

const clock = new THREE.Clock();
let elapsedT = 0;
const perf = { frames: 0, acc: 0, cooldown: 2.2 };

function tunePerformance(raw) {
  if (raw <= 0 || raw > 0.25) return;
  perf.cooldown -= raw;
  if (perf.cooldown > 0) return;
  perf.frames++;
  perf.acc += raw;
  if (perf.acc < 2) return;
  const fps = perf.frames / perf.acc;
  perf.frames = 0; perf.acc = 0;
  if (fps < 38) {
    dropQuality();
    perf.cooldown = 2.5;
  }
}

function animate() {
  requestAnimationFrame(animate);
  const raw = clock.getDelta();
  const dt = Math.min(0.05, raw);
  if (!isViewing() || glDead) return;
  tunePerformance(raw);
  elapsedT += dt;
  updateRattleGame(dt);
  updateWorld(dt, elapsedT);
  updateCamera(dt, elapsedT);
  if (composer) composer.render();
  else renderer.render(scene, camera);
}
animate();
