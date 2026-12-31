# ON TIP

**Live:** https://on-tip.vercel.app · straight into the sim: https://on-tip.vercel.app/?rattle=1

A live 3D map of Solana's validator network plus an AI-built client simulator you yell at.

Every tower is a real validator on mainnet. Height is staked SOL. Color is the client software the node reports in gossip. Hover or tap a tower to inspect its client, stake, share of the network, commission, version and tip lag (how many slots behind the chain tip its last vote is). The map polls one JSON-RPC batch every 5 seconds.

Then hit **INSERT RATTLE CLIENT →** and drop an AI-built client into the live network. Yell at its four AI agents (hold Space, tap anywhere, or enable the mic and yell for real) and they add SIMDs. The client model drops from 420 ms toward 112 ms, under Rust's 120 ms. Each SIMD unlock switches a real clamp-and-sum kernel benchmarked in a Web Worker on your device, so the speedup shown is measured on your machine.

Stage 2 is keeping the client on tip for 18 seconds. Blocks arrive faster as the run goes on, short slot spikes hit the client, and the yell has to stay up or lag builds until it falls off tip. SIMD proposals drop mid-run: keep yelling to ship a good one, let go to veto a bad one before it ships a critical bug. Shipping a bad one adds a critical network bug to your report and the run reads BUG SHIPPER. Clean runs get 0 critical bugs, a 3/3 proposal row, a personal best and a rating (RAGE PROMPT ENGINEER / AGENT WHISPERER / PATIENT YELLER).

The **NETWORK IMPACT** panel shows what changing the AI stake share, the number of proving systems, and the verification mode does to effective slot time, projected TPS, AI-side bug risk and max client exposure. The inputs are live mainnet averages; the model is disclosed below.

Built by [@EssoVance](https://x.com/EssoVance). Desktop-first, works on mobile.

## How to play

- **Map:** drag to orbit, wheel or pinch to zoom, hover/tap a tower to inspect it, click to lock the inspector.
- **Stage 1 — beat Rust:** hold Space (or tap and hold, or mic) until the agents add all 8 SIMDs and the client model hits 112 ms.
- **Stage 2 — stay on tip:** keep yelling to keep lag low. Green SIMD proposal = keep yelling to ship. Red SIMD proposal = let go and go quiet to veto. Amber slot spike = keep yelling through it. Lag 7 falls off tip and resets the stage. Hold lag low for 18s to finish.
- **Final report:** Beat Rust, Stayed on tip, Kernel bench (measured), Stake split (3 human clients 80% / N AI provers 20%), Critical network bugs, Slot spikes held, SIMD proposals handled, personal best, rating. Copy result / run it again / back to live map.
- **Impact panel:** AI client stake share 0-50%, proving systems 1-5, verification Off / AnTT / AnTT + QA.

## What's real

- **Validators, stake, clients.** One JSON-RPC batch every 5s against mainnet: `getSlot`, `getEpochInfo`, `getRecentPerformanceSamples(45)`, `getVoteAccounts`, `getClusterNodes`. Vote-account `activatedStake` is joined to the gossip node by `nodePubkey` to read `clientId` (AgaveBam, JitoLabs, HarmonicAgave, HarmonicFiredancer, Firedancer, FireBAM, Agave, ...). `clientId` and `version` are self-reported by node operators.
- **Tip lag.** For each validator `lag = slot - lastVote`, straight from `getVoteAccounts`. Active validators sit around 0-8 slots behind; delinquent ones sit thousands behind. The inspector shows it per tower.
- **Kernel benchmark.** Every SIMD unlock switches a real clamp-and-sum kernel over 1.5M Float32 elements, run in a Web Worker on the viewer's device. Level 0 is a branchy scalar loop; levels 1-8 are branchless abs-clamp versions with different unroll and accumulator counts. Each level is timed interleaved against the scalar baseline (11 rounds, alternating order, median) so the printed speedup is measured on that machine, not hardcoded. Typical speedup at 8/8 is around 2x.
- **Live inputs.** The Agave baseline slot time and TPS used by the impact panel come from the live performance samples.
- **Run state.** Personal best for 0-bug runs is stored locally in your browser.

## What's a model

The Rattle latency curve, proof overhead, projected slot time and TPS, AI-side risk and max-client exposure are a disclosed directional model, not a forecast and not a run of a real validator client. ON TIP does not compile Rattle, sBPF or any Rust code. "Rattle" here refers to the proposed AI-built client split (3 human clients 80% / N AI clients in different proving systems 20%, auto-added SIMDs, stay on tip); it is not Anthropic's Rattle language or toolchain.

```
rattle_ms           = 420 * (112/420)^(simds/8)
effective_slot      = (1 - share) * agave_live_slot + share * rattle_ms + share * proof_ms * systems
projected_tps       = live_tps * clamp(agave_live_slot / effective_slot, 0.25, 4)
ai_side_bug_risk    = share * base(off=100, antt=38, antt_qa=10) / sqrt(systems)
max_client_exposure = live_top_client_share * (1 - share)
```

`max_client_exposure` applies the live top-client stake share to the human side, i.e. how much of the network runs one implementation family. Raising the independent AI share shrinks it; the AI-side risk row is the modeled cost of doing that without or with proofs and adversarial QA. Live top client is around 38-39%, so exposure goes from that at 0% AI share down to about 19% at 50%.

## RPC usage

The app is careful about quota because it may run on free-tier keys:

- Polls once every 5 seconds and only while the tab is visible **and** focused. Switching tabs, minimizing, alt-tabbing, opening another app or unfocusing the window aborts the request in flight and stops polling. Coming back resumes immediately. The pill reads `PAUSED` while stopped.
- Rendering and audio also stop while not visible or not focused.
- On Vercel, `/api/pulse` is a cached proxy for the same batch (edge `s-maxage=5`, 4s in-memory cache). The direct browser fallback uses PublicNode then api.mainnet-beta.
- Optional env vars (server-side only, never shipped to the browser):

```
SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=KEY1
SOLANA_RPC_URL_2=https://mainnet.helius-rpc.com/?api-key=KEY2
SOLANA_RPC_URL_3=https://mainnet.helius-rpc.com/?api-key=KEY3
```

Order is env keys, then PublicNode, then mainnet-beta. Private keys are queried as five parallel single calls with a 4s slice; public fallbacks use the batch with a 4.5s slice inside a 9.2s budget; if everything fails the last cached pulse is served stale. `SOLANA_RPC_URL` also accepts a comma-separated list.

## Run locally

```powershell
python -m http.server 8081 --bind 0.0.0.0
# http://localhost:8081
# http://localhost:8081/?rattle=1   jump straight into the sim
```

Any static server works. On a static host `/api/pulse` is skipped and the browser talks to public RPC directly.

## Deploy

Vercel, static + `api/pulse.js`, no build step. Root `./`, preset Other, no build command. The env vars above are optional. `og.png` and the meta tags assume the production domain `https://on-tip.vercel.app`.

## Stack and files

- three.js r160 via import map (jsDelivr) + EffectComposer / UnrealBloomPass / OutputPass
- vanilla ES modules, no bundler, no dependencies to install
- Web Audio for the yell synth, optional mic input via AnalyserNode
- Web Worker for the kernel benchmark
- mobile path: reduced pixel ratio, glow sprites instead of bloom, touch controls, bottom-sheet panel, pinch zoom

```
index.html      single page: canvas, map HUD, Rattle HUD, modals, footer
styles.css      layout, responsive breakpoints (320px phones to TV), panels
app.js          live fetch + pause logic, 3D validator city, inspector, Rattle sim, kernel worker, audio, mic
lib/analyze.js  computePulse (per-validator list, tip lag, client join) + simulate (shared model)
lib/server.js   Node RPC loader, multi-endpoint failover, cache
api/pulse.js    internal serverless proxy on Vercel
og.png          1200x630 preview image
```

Tested in Chrome from 320x568 up to 1920x1080, including mobile and landscape viewports, with live mainnet data. Needs WebGL.

## Planned after launch

Not in this release. Next on the list:

- Historical client-share and tip-lag trends per epoch, so you can watch client diversity move over time instead of a single 5s snapshot.
- Per-client district drilldown: click a district to list its validators, versions, delinquent counts and stake spread.
- Shareable scenario links (e.g. `?ai=40&systems=5&proof=off`) and saved runs.
- Optional watchlist for validator delinquency and client-version changes.
- Real sBPF / Rattle harness: swap the JS kernel stand-in for compiled sBPF programs once the tooling is practical to run in-browser.
- Streaming updates (WebSocket / Geyser) instead of 5s polling, behind the same cache.
- Deeper failure model: correlated failures across client families and proving systems, with the live client concentrations as the starting point.

## Notes

- Unofficial project. Not affiliated with Solana Labs, Anthropic, Helius or any validator operator.
- Snapshots reflect mainnet at fetch time and are not financial or operational advice.
- The Rattle numbers are a model of an idea, not a validator client. The kernel benchmark and the mainnet data are real.
- MIT license.
