# ON TIP

**A live 3D map of Solana's validators.** Every tower is a real validator, sized by staked SOL and colored by its real client software (Agave, Jito, Firedancer…). Then you insert an AI-built Rattle client, yell at its agents to add SIMDs, and keep it on tip.

Built by [@EssoVance](https://x.com/EssoVance). No wallet. No token.

## What is real

- **Validators, stake, clients:** one JSON-RPC batch every 5s against mainnet (`getSlot`, `getEpochInfo`, `getRecentPerformanceSamples`, `getVoteAccounts`, `getClusterNodes`). Each vote account's `activatedStake` is joined to its gossip node by `nodePubkey` to read the self-reported `clientId`. Stakes and client software are real; `clientId` and version are self-reported by node operators.
- **Tip lag:** for every validator, `slot − lastVote` from `getVoteAccounts` — how many slots that validator is behind the chain tip right now (delinquent validators show large lag). Shown in the inspector.
- **Kernel benchmark:** each SIMD unlock switches a real JS clamp-and-sum kernel (1.5M Float32 elements, 3 warmups + median of 9 runs) benchmarked in a Web Worker on your device. Level 0 is a branchy scalar loop; levels 1–8 are branchless abs-clamp formulations. The displayed speedup is measured, not scripted.
- **Live inputs:** Agave baseline slot time and TPS come from the live mainnet performance samples.

## What is modeled

The Rattle latency curve (420 ms raw → 112 ms at 8/8 SIMDs), the prove overhead, the projected slot time/TPS, the AI-side bug risk and the max-client exposure are a **disclosed directional model**, not a forecast:

```
rattle_ms           = 420 * (112/420)^(simds/8)
effective_slot      = (1 - share) * agave_live_slot + share * rattle_ms + share * proof_ms * systems
projected_tps       = live_tps * clamp(agave_live_slot / effective_slot, 0.25, 4)
ai_side_bug_risk    = share * base(off=100, antt=38, antt_qa=10) / sqrt(systems)
max_client_exposure = live_top_client_share * (1 - share)
```

`max_client_exposure` is the live largest-client stake share applied to the human side — the share of stake running one implementation family. Raising the independent AI share shrinks it; that is the bug-insurance argument in Toly's "3 human clients 80% / N AI clients in different proving systems 20%" split.

The "yell at the agents" stage is a game wrapped around that model, played on top of the live map.

## Run locally

Any static server from this folder:

```powershell
python -m http.server 8081 --bind 0.0.0.0
# http://localhost:8081            live map
# http://localhost:8081/?rattle=1  straight into the Rattle sim
```

On a static host the app falls back to direct public RPC (PublicNode → api.mainnet-beta). `/api/pulse` is only used on Vercel (no port in the URL).

## Deploy on Vercel

`api/pulse.js` is an internal, cached serverless proxy (`s-maxage=5`, 4s in-memory cache) for the same RPC batch. Optional private endpoints (up to 3; e.g. Helius keys):

```
SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=KEY1
SOLANA_RPC_URL_2=https://mainnet.helius-rpc.com/?api-key=KEY2
SOLANA_RPC_URL_3=https://mainnet.helius-rpc.com/?api-key=KEY3
```

`SOLANA_RPC_URL` also accepts a comma-separated list. Endpoint order is env keys → PublicNode → api.mainnet-beta. Private keys are queried as five parallel single RPC calls (faster than one 1.6 MB batch on Helius) with a 4s slice; public fallbacks use the batch with a 4.5s slice inside a 9.2s budget, so a dead or quota-capped key fails over instead of starving the request; if everything fails the last cached pulse is served stale. Keep any key server-side; never put it in client code or commit it.

## Stack

- three.js r160 (import map, CDN) + EffectComposer / UnrealBloomPass / OutputPass
- Vanilla ES modules, Canvas 2D HUD, Web Audio (procedural synth + optional mic level), Web Worker for the kernel benchmark
- No build step, no framework, no dependencies to install

## Files

```
index.html      single page: canvas, map HUD, Rattle HUD, modals, footer
styles.css      dark cockpit styling, desktop + mobile
app.js          live fetch, 3D validator city, inspector, Rattle sim, kernel worker, audio, mic
lib/analyze.js  computePulse (incl. per-validator list) + simulate (shared model)
lib/server.js   Node RPC batch loader, endpoint failover, cache
api/pulse.js    internal serverless proxy for Vercel
og.png          1200x630 link preview card
```
