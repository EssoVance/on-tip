# ON TIP

Live 3D map of Solana's validator network, plus a playable Rattle client sim on top of it.

**Live:** https://on-tip.vercel.app

Every tower is a real validator from mainnet. Height is staked SOL. Color is the client software the node reports in gossip. Tap or hover a tower to see its client, stake, commission, version and how many slots behind the chain tip its last vote is.

Then hit `INSERT RATTLE CLIENT`: hold Space (or tap, or yell into the mic) and the agents add 8 SIMDs. The client latency model drops from 420 ms to 112 ms, under Rust's 120 ms. Keep it on tip for 18 seconds to finish the run; blocks arrive faster over time and short slot spikes hit the client, so the yell has to stay up. SIMD proposals drop mid-run: keep yelling to ship the good ones, let go to veto the bad ones before they ship a critical bug (top rating requires zero bugs). The panel on the right models what the different AI stake shares, proving systems and verification modes do to slot time, TPS, single-client exposure and risk.

Built by [@EssoVance](https://x.com/EssoVance).

## What's real

- **Validators, stake, clients.** One JSON-RPC batch every 5s against mainnet: `getSlot`, `getEpochInfo`, `getRecentPerformanceSamples(45)`, `getVoteAccounts`, `getClusterNodes`. Vote-account `activatedStake` is joined to the gossip node by `nodePubkey` to read `clientId` (AgaveBam, JitoLabs, HarmonicAgave, Firedancer, FireBAM, ...). `clientId` and `version` are self-reported by node operators.
- **Tip lag.** For each validator `lag = slot - lastVote`, straight from `getVoteAccounts`. Active validators sit at 0-8 slots behind; delinquent ones sit thousands behind. The inspector shows it per tower.
- **Kernel benchmark.** Every SIMD unlock switches a real clamp-and-sum kernel over 1.5M Float32 elements, run in a Web Worker on the viewer's device. Level 0 is a branchy scalar loop; levels 1-8 are branchless abs-clamp versions with different unroll / accumulator counts. Each level is timed interleaved against the scalar baseline (11 rounds, alternating order, median) so the printed speedup is measured on that machine, not hardcoded. Typical speedup at 8/8 is around 2x.
- **Live inputs.** Agave baseline slot time and TPS for the impact panel come from the live performance samples.

## What's a model

The Rattle latency curve, prove overhead, projected slot time / TPS, AI-side risk and max-client exposure are a disclosed directional model, not a forecast and not a run of a real validator client. ON TIP does not compile Rattle, sBPF or any Rust code. "Rattle" here refers to the proposed AI-built client split (3 human clients 80% / N AI clients in different proving systems 20%, auto-added SIMDs, stay on tip); it is not Anthropic's Rattle language or toolchain.

```
rattle_ms           = 420 * (112/420)^(simds/8)
effective_slot      = (1 - share) * agave_live_slot + share * rattle_ms + share * proof_ms * systems
projected_tps       = live_tps * clamp(agave_live_slot / effective_slot, 0.25, 4)
ai_side_bug_risk    = share * base(off=100, antt=38, antt_qa=10) / sqrt(systems)
max_client_exposure = live_top_client_share * (1 - share)
```

`max_client_exposure` applies the live top-client stake share to the human side, i.e. how much of the network runs one implementation family. Raising the independent AI share shrinks it; the AI-side risk row is the modeled cost of doing that without / with proofs and adversarial QA.

## RPC usage

The app is careful about quota because it may run on free-tier keys:

- Polls once every 5 seconds and only while the tab is visible **and** focused. Switching tabs, minimizing, alt-tabbing, opening another app or unfocusing the window aborts the request in flight and stops polling. Coming back resumes immediately. The pill reads `PAUSED` while stopped.
- Rendering also stops while not visible/focused.
- On Vercel, `/api/pulse` is a cached proxy for the same batch (edge `s-maxage=5`, 4s in-memory cache). Direct browser fallback uses PublicNode then api.mainnet-beta.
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

Vercel, static + `api/pulse.js`, no build step. Root `./`, preset Other, no build command. Env vars above are optional. `og.png` and the meta tags assume the production domain `https://on-tip.vercel.app`.

## Stack and files

- three.js r160 via import map (jsDelivr) + EffectComposer / UnrealBloomPass / OutputPass
- vanilla ES modules, no bundler, no dependencies to install
- Web Audio for the yell synth, optional mic input via AnalyserNode
- Web Worker for the kernel benchmark

```
index.html      single page: canvas, map HUD, Rattle HUD, modals, footer
styles.css      layout, responsive breakpoints (320px phones to TV), panels
app.js          live fetch + pause logic, 3D validator city, inspector, Rattle sim, kernel worker, audio, mic
lib/analyze.js  computePulse (per-validator list, tip lag, client join) + simulate (shared model)
lib/server.js   Node RPC loader, multi-endpoint failover, cache
api/pulse.js    internal serverless proxy on Vercel
og.png          1200x630 preview image
```

Tested in Chrome at 320x568 up to 1920x1080 (and mobile / landscape viewports) with live mainnet data. Needs WebGL.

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
