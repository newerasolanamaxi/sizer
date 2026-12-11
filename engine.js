// Sizer engine: pure functions, no network, no DOM.
// Every function returns the inputs it used alongside the result, so the UI can
// show the number, the rule and the value behind it.

export const DEFAULTS = {
  riskPct: 1.0,          // share of equity risked between entry and stop
  maxEquityFraction: 1,  // notional may not exceed this multiple of equity (spot = 1)
  maintenanceMarginPct: 0.5, // exchange maintenance margin, percent of notional
  maxParticipationPct: 0.05, // cap order size at this share of 24h volume
  atrMultiple: 2.0,      // stop distance = atrMultiple * ATR
  impactCoefficient: 0.35 // slippage model constant, see README
};

export function round(value, digits = 2) {
  const f = Math.pow(10, digits);
  return Math.round((value + Number.EPSILON) * f) / f;
}

/** Simple moving average of the last `period` values. */
export function sma(values, period) {
  if (!Array.isArray(values) || values.length < period || period <= 0) return null;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

/**
 * Average True Range over OHLC candles.
 * @param {Array<[number,number,number,number]>} candles [open, high, low, close]
 */
export function atr(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const [, high, low] = candles[i];
    const prevClose = candles[i - 1][3];
    trs.push(Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose)));
  }
  const window = trs.slice(-period);
  return window.reduce((a, b) => a + b, 0) / window.length;
}

/** Realised volatility: standard deviation of log returns, as a percentage. */
export function realisedVolPct(closes) {
  if (!Array.isArray(closes) || closes.length < 3) return null;
  const rets = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
  }
  if (rets.length < 2) return null;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(variance) * 100;
}

/**
 * Position size from equity and risk.
 * side: 'long' | 'short'. For a long, stop must sit below entry; for a short, above.
 */
export function positionSize({ equity, entry, stop, side = 'long', riskPct = DEFAULTS.riskPct, leverage = 1 }) {
  const inputs = { equity, entry, stop, side, riskPct, leverage };
  if (!(equity > 0) || !(entry > 0) || !(stop > 0)) return { ok: false, reason: 'equity, entry and stop must be positive', inputs };
  if (!(riskPct > 0) || riskPct > 100) return { ok: false, reason: 'riskPct must be between 0 and 100', inputs };
  if (!(leverage >= 1)) return { ok: false, reason: 'leverage must be at least 1', inputs };
  if (side === 'long' && stop >= entry) return { ok: false, reason: 'a long stop must sit below entry', inputs };
  if (side === 'short' && stop <= entry) return { ok: false, reason: 'a short stop must sit above entry', inputs };

  const riskAmount = equity * (riskPct / 100);
  const stopDistancePct = Math.abs(entry - stop) / entry * 100;
  const sizeUsd = riskAmount / (stopDistancePct / 100);
  const notionalCap = equity * leverage;
  const capped = sizeUsd > notionalCap;
  const finalUsd = capped ? notionalCap : sizeUsd;

  return {
    ok: true,
    inputs,
    riskAmount: round(riskAmount, 2),
    stopDistancePct: round(stopDistancePct, 3),
    sizeUsdWanted: round(sizeUsd, 2),
    sizeUsd: round(finalUsd, 2),
    sizeTokens: round(finalUsd / entry, 6),
    notional: round(finalUsd, 2),
    equityUsedPct: round(finalUsd / equity * 100, 2),
    cappedByLeverage: capped,
    stopLossAtRisk: round(riskAmount, 2)
  };
}

/**
 * Liquidation price for an isolated-margin position.
 * Long: entry * (1 - 1/leverage + mmr). Short: entry * (1 + 1/leverage - mmr).
 * mmr is the maintenance margin rate as a fraction of notional.
 */
export function liquidationPrice({ entry, side = 'long', leverage = 1, maintenanceMarginPct = DEFAULTS.maintenanceMarginPct }) {
  const inputs = { entry, side, leverage, maintenanceMarginPct };
  if (!(entry > 0) || !(leverage >= 1)) return { ok: false, reason: 'entry and leverage are required', inputs };
  if (leverage === 1) return { ok: false, reason: 'a spot position has no liquidation price', inputs };
  const mmr = maintenanceMarginPct / 100;
  const liq = side === 'long'
    ? entry * (1 - 1 / leverage + mmr)
    : entry * (1 + 1 / leverage - mmr);
  if (liq <= 0) return { ok: false, reason: 'position would liquidate at or below zero', inputs };
  return {
    ok: true,
    inputs,
    liqPrice: round(liq, 6),
    distancePct: round(Math.abs(liq - entry) / entry * 100, 3)
  };
}

/**
 * Slippage estimate in basis points.
 * Model: bps = k * sqrt(order / daily volume) * 100, documented in the README as a
 * shape, not a calibration. Returns null when volume is unknown.
 */
export function slippageBps({ orderUsd, volume24hUsd, k = DEFAULTS.impactCoefficient }) {
  const inputs = { orderUsd, volume24hUsd, k };
  if (!(orderUsd > 0) || !(volume24hUsd > 0)) return { ok: false, reason: 'order and volume must be positive', inputs };
  const participation = orderUsd / volume24hUsd;
  const bps = k * Math.sqrt(participation) * 100;
  return {
    ok: true,
    inputs,
    participationPct: round(participation * 100, 4),
    slippageBps: round(bps, 2),
    slippageUsd: round(orderUsd * bps / 10000, 2)
  };
}

/** Largest order that keeps participation under a share of 24h volume. */
export function liquidityCap({ volume24hUsd, maxParticipationPct = DEFAULTS.maxParticipationPct }) {
  const inputs = { volume24hUsd, maxParticipationPct };
  if (!(volume24hUsd > 0)) return { ok: false, reason: 'volume is required', inputs };
  const cap = volume24hUsd * (maxParticipationPct / 100);
  return { ok: true, inputs, capUsd: round(cap, 2) };
}

/**
 * Full plan: ATR-based stop from live candles, then size, liquidation and slippage.
 */
export function buildPlan({
  equity, side = 'long', riskPct = DEFAULTS.riskPct, leverage = 1,
  price, candles, volume24hUsd, atrMultiple = DEFAULTS.atrMultiple,
  maintenanceMarginPct = DEFAULTS.maintenanceMarginPct, maxParticipationPct = DEFAULTS.maxParticipationPct
}) {
  const a = atr(candles, 14);
  if (!(price > 0)) return { ok: false, reason: 'a live price is required' };
  if (!(a > 0)) return { ok: false, reason: 'not enough candles for ATR' };

  const stopDistance = a * atrMultiple;
  const stop = side === 'long' ? price - stopDistance : price + stopDistance;
  if (stop <= 0) return { ok: false, reason: 'ATR stop would sit at or below zero' };

  const size = positionSize({ equity, entry: price, stop, side, riskPct, leverage });
  if (!size.ok) return size;

  const cap = liquidityCap({ volume24hUsd, maxParticipationPct });
  const sizeUsdAfterCap = cap.ok ? Math.min(size.sizeUsd, cap.capUsd) : size.sizeUsd;
  const slip = slippageBps({ orderUsd: sizeUsdAfterCap, volume24hUsd });
  const liq = liquidationPrice({ entry: price, side, leverage, maintenanceMarginPct });

  return {
    ok: true,
    atr: round(a, 6),
    atrMultiple,
    stop: round(stop, 6),
    size,
    cappedByLiquidity: cap.ok && cap.capUsd < size.sizeUsd,
    finalSizeUsd: round(sizeUsdAfterCap, 2),
    finalSizeTokens: round(sizeUsdAfterCap / price, 6),
    liquidityCap: cap.ok ? cap.capUsd : null,
    slippage: slip.ok ? slip : null,
    liquidation: liq.ok ? liq : null,
    // A liquidation closer than the stop means the stop can never fire.
    liquidationInsideStop: liq.ok ? Math.abs(liq.liqPrice - price) < Math.abs(stop - price) : null
  };
}
