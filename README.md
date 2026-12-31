# ON TIP

**Live:** https://on-tip.vercel.app

A live 3D map of Solana's validator network plus an AI-built client simulator you yell at.

Every tower is a real validator on mainnet. Height is staked SOL. Color is the client software the node reports. Hover or tap a tower to inspect its client, stake, commission, version and tip lag - how many slots behind the chain tip its last vote is.

Hit **INSERT RATTLE CLIENT ->** and drop an AI-built client into the live network. Yell at its four AI agents - hold Space, tap, or turn on the mic and yell for real - and they add SIMDs. The client model goes from 420 ms to 112 ms, under Rust's 120 ms, and each SIMD unlock benchmarks a real kernel on your device. Then keep the client on tip while blocks speed up, slot spikes hit and SIMD proposals drop: ship the good ones, veto the bad ones. The final report tracks the run.

The **NETWORK IMPACT** panel shows what AI stake share, proving systems and verification mode do to slot time, TPS and client exposure. Inputs are live; Rattle numbers are a disclosed model.

Built by [@EssoVance](https://x.com/EssoVance). Desktop-first, works on mobile.

## How to play

- Drag to orbit, scroll or pinch to zoom, hover or tap a tower to inspect.
- Insert a client, then hold Space, tap, or use the mic to yell.
- Green proposal: keep yelling. Red proposal: let go. Amber slot spike: keep yelling. Keep lag low to stay on tip.
- Drag the sliders on the right and watch the network numbers move.

## What's real

- Validators, stake, client shares and live tip lag come from mainnet. `clientId` and `version` are self-reported by node operators.
- The kernel benchmark runs in a Web Worker on your device; the speedup is measured, not simulated.
- Agave baseline slot time, TPS and top-client share used by the impact panel are live.
- Rattle latency, risk and impact projections are a disclosed model. No Rust or sBPF is compiled.

## Run locally

```powershell
python -m http.server 8081
# http://localhost:8081/?rattle=1
```

Any static server works. On Vercel it runs as a static site plus one serverless route with a cached RPC proxy and public fallbacks. Optional `SOLANA_RPC_URL` env var adds a private endpoint. Polling pauses when the tab is hidden or unfocused.

## Stack

three.js, vanilla ES modules, no build step. Web Worker for the kernel bench, Web Audio for the yell synth and optional mic. Works on desktop and mobile.

## Notes

- Unofficial project. Not affiliated with Solana Labs, Anthropic, Helius or any validator operator.
- Snapshots reflect mainnet at fetch time. Not financial or operational advice.
- MIT license.
