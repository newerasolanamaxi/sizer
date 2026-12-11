import test from 'node:test';
import assert from 'node:assert/strict';
import {
  positionSize, liquidationPrice, atr, slippageBps, liquidityCap,
  realisedVolPct, buildPlan, sma
} from '../engine.js';

test('position size: 1% of 10k with a 5% stop is a 2k position', () => {
  const r = positionSize({ equity: 10000, entry: 100, stop: 95, side: 'long', riskPct: 1, leverage: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.riskAmount, 100);
  assert.equal(r.stopDistancePct, 5);
  assert.equal(r.sizeUsd, 2000);
  assert.equal(r.sizeTokens, 20);
  assert.equal(r.equityUsedPct, 20);
  assert.equal(r.cappedByLeverage, false);
});

test('position size is capped by leverage', () => {
  const r = positionSize({ equity: 1000, entry: 100, stop: 99.9, side: 'long', riskPct: 1, leverage: 1 });
  assert.equal(r.sizeUsdWanted, 10000);
  assert.equal(r.sizeUsd, 1000);
  assert.equal(r.cappedByLeverage, true);
});

test('position size rejects a long stop above entry and a short stop below it', () => {
  assert.equal(positionSize({ equity: 1000, entry: 100, stop: 105, side: 'long' }).ok, false);
  assert.equal(positionSize({ equity: 1000, entry: 100, stop: 95, side: 'short' }).ok, false);
});

test('short side sizes the same risk the other way', () => {
  const r = positionSize({ equity: 10000, entry: 100, stop: 110, side: 'short', riskPct: 2, leverage: 3 });
  assert.equal(r.ok, true);
  assert.equal(r.riskAmount, 200);
  assert.equal(r.stopDistancePct, 10);
  assert.equal(r.sizeUsd, 2000);
});

test('liquidation price: 10x long at 100 with 0.5% maintenance is 90.5', () => {
  const r = liquidationPrice({ entry: 100, side: 'long', leverage: 10, maintenanceMarginPct: 0.5 });
  assert.equal(r.liqPrice, 90.5);
  assert.equal(r.distancePct, 9.5);
});

test('a spot position has no liquidation price', () => {
  const r = liquidationPrice({ entry: 100, side: 'long', leverage: 1, maintenanceMarginPct: 0.5 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /spot/);
});

test('liquidation price: 10x short at 100 with 0.5% maintenance is 109.5', () => {
  const r = liquidationPrice({ entry: 100, side: 'short', leverage: 10, maintenanceMarginPct: 0.5 });
  assert.equal(r.liqPrice, 109.5);
});

test('ATR over a known series', () => {
  // true ranges: 2, 3, 2, 4 -> ATR(4) = 2.75
  const candles = [
    [10, 11, 9, 10],
    [10, 12, 10, 11],
    [11, 13, 10, 12],
    [12, 14, 12, 13],
    [13, 15, 11, 14]
  ];
  const a = atr(candles, 4);
  assert.equal(a, 2.75);
});

test('ATR needs one more candle than its period', () => {
  assert.equal(atr([[1, 2, 0.5, 1]], 1), null);
});

test('slippage: 1k order into 1m daily volume is about 1.11 bps', () => {
  const r = slippageBps({ orderUsd: 1000, volume24hUsd: 1000000 });
  assert.equal(r.participationPct, 0.1);
  assert.equal(r.slippageBps, 1.11);
  assert.equal(r.slippageUsd, 0.11);
});

test('slippage grows with the square root of size', () => {
  const small = slippageBps({ orderUsd: 1000, volume24hUsd: 1000000 });
  const big = slippageBps({ orderUsd: 4000, volume24hUsd: 1000000 });
  assert.ok(Math.abs(big.slippageBps - small.slippageBps * 2) < 0.02);
});

test('liquidity cap at 5% of 1m volume is 50k', () => {
  const r = liquidityCap({ volume24hUsd: 1000000, maxParticipationPct: 5 });
  assert.equal(r.capUsd, 50000);
});

test('realised volatility of a flat series is zero', () => {
  assert.equal(realisedVolPct([100, 100, 100, 100]), 0);
});

test('sma and its guard', () => {
  assert.equal(sma([1, 2, 3, 4], 2), 3.5);
  assert.equal(sma([1], 2), null);
});

test('build plan: stop from ATR, size capped by liquidity, liquidation inside the stop flagged', () => {
  const candles = [];
  for (let i = 0; i < 30; i++) candles.push([100, 102, 98, 100]);
  const plan = buildPlan({
    equity: 10000, side: 'long', riskPct: 1, leverage: 5,
    price: 100, candles, volume24hUsd: 50000, atrMultiple: 2,
    maintenanceMarginPct: 0.5, maxParticipationPct: 5
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.atr, 4);
  assert.equal(plan.stop, 92);
  assert.equal(plan.size.stopDistancePct, 8);
  assert.equal(plan.size.sizeUsdWanted, 1250);
  // 5% of 50k volume is 2.5k, above the 1.25k the risk budget asked for, so no liquidity cap
  assert.equal(plan.cappedByLiquidity, false);
  assert.equal(plan.finalSizeUsd, 1250);
  // 5x long liquidates at 80.5, further away than the 92 stop
  assert.equal(plan.liquidation.liqPrice, 80.5);
  assert.equal(plan.liquidationInsideStop, false);
});

test('build plan flags a liquidation that sits inside the stop', () => {
  const candles = [];
  for (let i = 0; i < 30; i++) candles.push([100, 101, 99, 100]);
  const plan = buildPlan({
    equity: 10000, side: 'long', riskPct: 1, leverage: 50,
    price: 100, candles, volume24hUsd: 10000000, atrMultiple: 1
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.stop, 98);
  assert.equal(plan.liquidation.liqPrice, 98.5);
  assert.equal(plan.liquidationInsideStop, true);
});
