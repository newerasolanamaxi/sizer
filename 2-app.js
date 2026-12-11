import { buildPlan, round } from './engine.js';

const TOKENS = [
  { id: 'solana', sym: 'SOL', name: 'Solana' },
  { id: 'jupiter-exchange-solana', sym: 'JUP', name: 'Jupiter' },
  { id: 'jito-governance-token', sym: 'JTO', name: 'Jito' },
  { id: 'pyth-network', sym: 'PYTH', name: 'Pyth Network' },
  { id: 'raydium', sym: 'RAY', name: 'Raydium' },
  { id: 'bonk', sym: 'BONK', name: 'Bonk' },
  { id: 'dogwifcoin', sym: 'WIF', name: 'dogwifcoin' },
  { id: 'jito-staked-sol', sym: 'JitoSOL', name: 'Jito Staked SOL' }
];

const API = 'https://api.coingecko.com/api/v3';
const state = {
  markets: {},
  candles: {},
  candleSource: {},
  marketsSource: 'none',
  sampleAt: null,
  liveAt: null,
  lastError: null
};

const $ = (sel) => document.querySelector(sel);
const fmtUsd = (n) => {
  const v = Number(n);
  const digits = Math.abs(v) >= 1 ? 2 : 6;
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
};
const fmtNum = (n, d = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d });

async function getJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
  return res.json();
}

async function loadSample() {
  const res = await fetch('./sample.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('sample.json missing');
  const s = await res.json();
  state.sample = s;
  state.sampleAt = s.fetched_at;
  if (!Object.keys(state.markets).length) {
    state.markets = Object.fromEntries(s.markets.map((m) => [m.id, m]));
    state.marketsSource = 'cached';
  }
}

async function loadLiveMarkets() {
  const ids = TOKENS.map((t) => t.id).join(',');
  const markets = await getJson(`${API}/coins/markets?vs_currency=usd&ids=${ids}&price_change_percentage=24h`);
  state.markets = Object.fromEntries(markets.map((m) => [m.id, m]));
  state.marketsSource = 'live';
  state.liveAt = new Date().toISOString();
}

async function candlesFor(id) {
  if (state.candles[id]) return state.candles[id];
  try {
    const live = await getJson(`${API}/coins/${id}/ohlc?vs_currency=usd&days=14`);
    state.candles[id] = live;
    state.candleSource[id] = 'live';
    return live;
  } catch (err) {
    state.lastError = String(err.message || err);
    const sample = state.sample?.ohlc?.[id];
    if (sample && sample.length > 15) {
      state.candles[id] = sample;
      state.candleSource[id] = 'cached';
      return sample;
    }
    return null;
  }
}

const clamp = (v, lo, hi, fallback) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
};

function readInputs() {
  return {
    equity: clamp($('#equity').value, 1, 1e9, 10000),
    riskPct: clamp($('#risk').value, 0.1, 20, 1),
    leverage: clamp($('#leverage').value, 1, 50, 1),
    atrMultiple: clamp($('#atrMult').value, 0.5, 6, 2),
    maxParticipationPct: clamp($('#participation').value, 0.01, 5, 0.05),
    side: document.querySelector('input[name="side"]:checked').value,
    tokenId: $('#token').value
  };
}

function renderSource() {
  const el = $('#source');
  const live = state.marketsSource === 'live';
  const when = new Date(live ? state.liveAt : state.sampleAt).toLocaleString();
  if (live) {
    el.className = 'source live';
    el.textContent = 'live CoinGecko public API - fetched ' + when;
  } else {
    el.className = 'source cached';
    el.textContent = 'cached sample (live API refused or rate-limited) - snapshot ' + when;
  }
}

function card(k, v, s) {
  return `<div class="card"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s || ''}</div></div>`;
}

function renderReceipts(rows) {
  $('#receipts').innerHTML = rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('');
}

async function compute() {
  const inp = readInputs();
  const m = state.markets[inp.tokenId];
  if (!m) {
    $('#verdicts').innerHTML = '<div class="verdict bad">No market data for this token yet.</div>';
    $('#cards').innerHTML = '';
    return;
  }
  const candles = await candlesFor(inp.tokenId);
  const price = m.current_price;
  const volume = m.total_volume;

  if (!candles) {
    $('#verdicts').innerHTML = `<div class="verdict bad">No candle series for this token right now (CoinGecko rate limit${state.lastError ? ': ' + state.lastError : ''}). The bundled sample covers SOL and JUP; other tokens load live when the public API allows.</div>`;
    $('#cards').innerHTML = '';
    renderReceipts([['Price', fmtUsd(price), `${API}/coins/markets (current_price)`]]);
    return;
  }

  const plan = buildPlan({
    equity: inp.equity,
    side: inp.side,
    riskPct: inp.riskPct,
    leverage: inp.leverage,
    price,
    candles,
    volume24hUsd: volume,
    atrMultiple: inp.atrMultiple,
    maxParticipationPct: inp.maxParticipationPct
  });

  if (!plan.ok) {
    $('#verdicts').innerHTML = `<div class="verdict bad">${plan.reason}</div>`;
    $('#cards').innerHTML = '';
    return;
  }

  const verdicts = [];
  if (!plan.liquidation) {
    verdicts.push(['ok', 'Spot position: no liquidation price applies, so the stop is the only exit.']);
  } else if (plan.liquidationInsideStop) {
    verdicts.push(['bad', `Liquidation sits inside the stop (${fmtUsd(plan.liquidation.liqPrice)} vs stop ${fmtUsd(plan.stop)}). The stop cannot fire before the position is liquidated: lower leverage or widen the stop.`]);
  } else {
    verdicts.push(['ok', `Liquidation at ${fmtUsd(plan.liquidation.liqPrice)} is ${plan.liquidation.distancePct}% away, beyond the ${round(plan.size.stopDistancePct, 2)}% stop.`]);
  }
  if (plan.cappedByLiquidity) {
    verdicts.push(['warn', `The risk budget asked for ${fmtUsd(plan.size.sizeUsd)}, but ${inp.maxParticipationPct}% of 24h volume caps this order at ${fmtUsd(plan.liquidityCap)}.`]);
  }
  if (plan.size.cappedByLeverage) {
    verdicts.push(['warn', `The risk budget asked for ${fmtUsd(plan.size.sizeUsdWanted)}, but ${inp.leverage}x on ${fmtUsd(inp.equity)} caps notional at ${fmtUsd(plan.size.sizeUsd)}.`]);
  }
  if (plan.slippage && plan.slippage.slippageBps > 50) {
    verdicts.push(['warn', `Estimated slippage ${plan.slippage.slippageBps} bps (${fmtUsd(plan.slippage.slippageUsd)}) is over 0.5% of the order. Split it or use a deeper venue.`]);
  }
  if (!verdicts.some((v) => v[0] !== 'ok')) {
    verdicts.push(['ok', 'No rule fired: the stop, the size and the estimated impact are consistent.']);
  }

  $('#verdicts').innerHTML = verdicts.map(([cls, text]) => `<div class="verdict ${cls}">${text}</div>`).join('');

  const chg = m.price_change_percentage_24h;
  const sym = TOKENS.find((t) => t.id === inp.tokenId).sym;
  $('#cards').innerHTML = [
    card('Price', fmtUsd(price), `${chg >= 0 ? '+' : ''}${round(chg, 2)}% in 24h`),
    card('ATR(14)', fmtUsd(plan.atr), `${inp.atrMultiple}x = ${round(plan.size.stopDistancePct, 2)}% stop`),
    card('Stop', fmtUsd(plan.stop), `${plan.size.stopDistancePct}% from entry`),
    card('Size', fmtUsd(plan.finalSizeUsd), `${fmtNum(plan.finalSizeTokens, 6)} ${sym}`),
    card('Risk at stop', fmtUsd(plan.size.riskAmount), `${inp.riskPct}% of ${fmtUsd(inp.equity)}`),
    card('Liquidation', plan.liquidation ? fmtUsd(plan.liquidation.liqPrice) : 'n/a', plan.liquidation ? `${plan.liquidation.distancePct}% away at ${inp.leverage}x` : 'spot has no liquidation'),
    card('Slippage est.', plan.slippage.slippageBps + ' bps', `${fmtUsd(plan.slippage.slippageUsd)} on the order`),
    card('24h volume', '$' + (volume / 1e6).toFixed(1) + 'm', `${plan.slippage.participationPct}% participation`)
  ].join('');

  const ohlcUrl = `${API}/coins/${inp.tokenId}/ohlc?vs_currency=usd&days=14`;
  const candleNote = state.candleSource[inp.tokenId] === 'cached' ? ' (cached sample)' : '';
  renderReceipts([
    ['Price', fmtUsd(price), `${API}/coins/markets (current_price)`],
    ['24h volume', '$' + (volume / 1e6).toFixed(1) + 'm', `${API}/coins/markets (total_volume)`],
    ['ATR(14)', fmtUsd(plan.atr), `${ohlcUrl} - ${candles.length} candles${candleNote}`],
    ['Stop', fmtUsd(plan.stop), `price ${inp.side === 'long' ? '-' : '+'} ${inp.atrMultiple} x ATR`],
    ['Stop distance', plan.size.stopDistancePct + '%', '|entry - stop| / entry'],
    ['Size', fmtUsd(plan.finalSizeUsd), `equity x ${inp.riskPct}% / ${plan.size.stopDistancePct}%`],
    ['Risk at stop', fmtUsd(plan.size.riskAmount), `equity x ${inp.riskPct}%`],
    ['Liquidation', plan.liquidation ? fmtUsd(plan.liquidation.liqPrice) : 'n/a', plan.liquidation ? `${inp.side === 'long' ? 'entry x (1 - 1/lev + mmr)' : 'entry x (1 + 1/lev - mmr)'}, mmr 0.5%` : 'spot position, no liquidation'],
    ['Slippage', plan.slippage.slippageBps + ' bps', '0.35 x sqrt(order / 24h volume)'],
    ['Liquidity cap', fmtUsd(plan.liquidityCap), `${inp.maxParticipationPct}% of 24h volume`]
  ]);
}

function fillTokens() {
  $('#token').innerHTML = TOKENS.map((t) => `<option value="${t.id}">${t.sym} - ${t.name}</option>`).join('');
}

function applyQuery() {
  const q = new URLSearchParams(location.search);
  const map = { token: '#token', equity: '#equity', risk: '#risk', lev: '#leverage', atr: '#atrMult', part: '#participation' };
  for (const [key, sel] of Object.entries(map)) {
    const v = q.get(key);
    if (v) $(sel).value = v;
  }
  const side = q.get('side');
  if (side === 'long' || side === 'short') {
    const el = document.querySelector(`input[name="side"][value="${side}"]`);
    if (el) el.checked = true;
  }
}

async function boot() {
  fillTokens();
  applyQuery();
  try {
    await loadLiveMarkets();
  } catch (err) {
    state.lastError = String(err.message || err);
  }
  if (state.marketsSource !== 'live') {
    try { await loadSample(); } catch (err) { state.lastError = String(err.message || err); }
  } else {
    loadSample().catch(() => {});
  }
  renderSource();
  await compute();

  $('#token').addEventListener('change', compute);
  $('#recalc').addEventListener('click', compute);
  for (const id of ['#equity', '#risk', '#leverage', '#atrMult', '#participation']) {
    $(id).addEventListener('change', compute);
  }
  for (const el of document.querySelectorAll('input[name="side"]')) {
    el.addEventListener('change', compute);
  }
}

boot();
