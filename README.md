# Sizer

Position sizing and liquidation-risk console for Solana tokens, computed from live CoinGecko data in the browser.

**Live app:** https://newerasolanamaxi.github.io/sizer/ (static, no wallet connection, no order placement)

**Demo video (30s, recorded from the running app):** https://github.com/newerasolanamaxi/sizer/blob/main/demo.mp4

Built for the Superteam Earn x CoinGecko **Long Tail** hackathon, **Trading & Financial Markets** track.

## The problem it solves

A trader who wants to risk 1% of a 10,000 USD account on SOL does not need another price chart. They need four numbers that agree with each other:

1. how far the stop sits, from something that is not a guess,
2. how big the position can be at that stop,
3. whether the position would be liquidated before the stop fires,
4. what the order costs in slippage at its size.

Sizer computes all four from the same inputs and shows the arithmetic behind each one. When the numbers disagree, it says so instead of printing a size: for example a 30x long whose liquidation price sits *above* its stop, so the stop can never fire.

## How the numbers are made

| Number | Rule | Source |
| --- | --- | --- |
| Price, 24h volume, 24h change | `current_price`, `total_volume`, `price_change_percentage_24h` | `GET /api/v3/coins/markets?vs_currency=usd&ids=...` |
| ATR(14) | average true range over the last 14 of 84 four-hour candles | `GET /api/v3/coins/{id}/ohlc?vs_currency=usd&days=14` |
| Stop | `price -/+ atrMultiple x ATR` (default 2x) | derived |
| Size | `equity x riskPct / stopDistancePct`, capped at `equity x leverage` | derived |
| Risk at stop | `equity x riskPct` | derived |
| Liquidation | long `entry x (1 - 1/leverage + mmr)`, short `entry x (1 + 1/leverage - mmr)`, `mmr = 0.5%`; spot positions show none | derived |
| Slippage | `0.35 x sqrt(order / 24h volume)` in basis points | model, see limits |
| Liquidity cap | `maxParticipationPct x 24h volume` (default 0.05%) | derived |

Every number in the results panel is repeated in a receipts table with the endpoint that produced it, and the full state is reproducible from the URL: `?token=solana&equity=10000&risk=1&lev=30&atr=2&part=0.05&side=long`.

## What would make this wrong

- **The stop is a model, not a promise.** A gap through 2 x ATR fills worse than the stop.
- **Slippage is a shape, not a calibration.** CoinGecko publishes no order book, so the estimate cannot see depth, spread or routing. It is documented as a square-root shape with a constant, not as a measured curve.
- **24h volume is not your venue's liquidity.** It aggregates every market CoinGecko tracks for the token, most of it off Solana.
- **Liquidation is an isolated-margin approximation** with a fixed 0.5% maintenance margin. Venue margin tiers, funding and fees move it.
- **Public API, no key.** Unauthenticated CoinGecko calls are rate-limited. When a call fails the app falls back to the bundled `sample.json` snapshot and labels the page "cached sample" with its timestamp, rather than showing a stale number as live.

## What is new

This repository is new work written on 11 December 2026 for this hackathon, after the 1 December start. It does not reuse code from the author's earlier Long Tail entry (SolWatch, the AI Agents track): different product, different engine, different UI. The shared habit, showing the rule and the endpoint behind every number, is a writing style, not shared code. The `engine.js` file, its 16 tests and the static app in the repo root were written here.

## Run it

```bash
npm test                 # 16 unit tests over the sizing, ATR, liquidation, slippage and cap math
python3 -m http.server 8080   # then open http://localhost:8080/
```

No build step, no dependencies, no API key. The repo root is the whole app: `index.html`, `app.js`, `engine.js`, `styles.css`, `sample.json`.

## Layout

```
engine.js             pure math: ATR, position size, liquidation, slippage, liquidity cap
app.js                the UI: reads CoinGecko, calls the engine, renders cards and receipts
tests/engine.test.js  16 node:test cases with fixed vectors
index.html, styles.css, sample.json, demo.mp4   the static app served by GitHub Pages from the repo root
scripts/              sample-data refresh, static server
.github/workflows/    CI: run the tests on every push
```
