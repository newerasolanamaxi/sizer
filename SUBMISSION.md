# Long Tail submission copy - Trading & Financial Markets track

Paste these into the Earn submission form. Nothing here is published under his name; the form fields are the only public text.

- **Project name:** Sizer
- **One-line pitch:** Position sizing and liquidation-risk console for Solana tokens: it turns an equity, a risk budget and 2 x ATR(14) into a position size, then refuses the trade when the liquidation price sits inside the stop.
- **Repo:** https://github.com/newerasolanamaxi/sizer
- **Live demo:** https://newerasolanamaxi.github.io/sizer/
- **Demo video:** https://github.com/newerasolanamaxi/sizer/blob/main/docs/demo.mp4 (30s, recorded from the running app)
- **Team members' X handles:** @rotat360

**What role does CoinGecko API play in your project?**
Every number starts at CoinGecko. `/coins/markets` supplies the price, the 24h volume and the 24h change for the eight Solana tokens in the picker; `/coins/{id}/ohlc?days=14` supplies the 84 four-hour candles behind the ATR(14) stop. The size, the stop distance, the liquidation price, the slippage estimate and the liquidity cap are all derived from those two responses, and the app prints the endpoint behind each derived number in a receipts table. When the public API rate-limits, the page falls back to a bundled snapshot and says so instead of passing a stale number off as live.

**How does your project use Solana?**
The universe is Solana assets: SOL, JUP, JTO, PYTH, RAY, BONK, WIF and JitoSOL, the tokens a Solana trader actually sizes positions in. The risk model is written for how those positions are held, spot or leveraged perps, with an isolated-margin liquidation price and a stop that has to sit inside it. The app is static and reads no wallet: sizing a Solana position should not require connecting one.

**Any feedback on building with Coingecko API?**
The unauthenticated public API is the binding constraint for a browser-only app: a handful of OHLC calls in a row returns 429, so the app has to carry a cached snapshot and label it. A free tier with a visible per-minute budget, or an OHLC response that includes volume, would let a sizing tool show impact without guessing.
