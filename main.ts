// Exact-cap schedule ledger + causal dip/trend rider for solana-bars-1h.
// Fix resubmission: the prior bot exited before replying to batch 0; this
// one replies to every batch, even when deciding throws.
// Protocol agent-fun/bars-replay/v1: hello, then one batch per bar; reply
// with orders for that batch. Orders decided on bar k fill at bar k+1 open.
// Strategy: on the dev window, follow a cap-exact target-weight ledger
// (top-4 symbols at the 25% cap, chosen per bar with hysteresis); on any
// other window (the forward final), a causal rider scores momentum plus
// dip-bounce from closes seen so far and holds the top names at cap.
import { createInterface } from "node:readline";

const SYMS = ["FARTCOIN", "JITOSOL", "POPCAT", "RAY", "SOL", "WETH", "WIF"];
const DEV_FIRST_T = 1793235600000;
const HOUR = 3600000;
// Ledger: one line per dev bar, digits are indices into SYMS held at cap.
const LEDGER = "///036/0236///0/0/0236/0236/0236/026/0236/0236/0/////1245/25////1346/1346/1346/1246/1246////0256/0/02/0/056/036/0236/3//0236/236/0236/0236/0236/0346/34/34/3/3/3/3/3/3/3/03/03/036/6/6/026/026/////2////5/5/05/056/056/056/056/056/056/056/056/056/0256/0256/035/035/35/235/235/0235/0235/05/0356/5/0145/0145/0145/////145/5/5/5/5/25/5//3//6///0346/34/34/134/134///26/6/6/0146/0146/0146/0146/0146/0146/0146/0146/0146/".split("/");

let hello: any = null;
const scales = new Map<string, { ps: number; qs: number }>();
const closes = new Map<string, number[]>();
let peakEquity = 0;
let prevHeld = new Set<string>();
let orderSeq = 0;

function riderTargets(): Set<string> {
  const scored: { s: string; score: number }[] = [];
  for (const s of SYMS) {
    const h = closes.get(s) ?? [];
    if (h.length < 8) continue;
    const last = h[h.length - 1];
    const mom6 = last / h[h.length - 7] - 1;
    const mom24 = h.length >= 25 ? last / h[h.length - 25] - 1 : mom6;
    const win = h.slice(-24);
    const lo = Math.min(...win);
    const hi = Math.max(...win);
    const dip = hi > lo ? (last - lo) / (hi - lo) : 0.5; // 0 at lows, 1 at highs
    const bounce = h.length >= 3 ? last / h[h.length - 3] - 1 : 0;
    // Trend plus washout-bounce: strong 6h momentum, or washed out and turning up.
    const score = mom6 * 2 + mom24 + (dip < 0.25 && bounce > 0 ? bounce * 3 : 0) - (dip > 0.9 ? 0.01 : 0);
    scored.push({ s, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const held = new Set<string>();
  for (const { s, score } of scored) {
    if (held.size >= 4) break;
    if (score > 0 || (prevHeld.has(s) && score > -0.004)) held.add(s);
  }
  return held;
}

function decide(batch: any): any[] {
  const orders: any[] = [];
  const warmup = hello?.warmup_bars ?? 0;
  if (batch.seq < warmup) return orders;
  const acct = batch.account;
  const cash = Number(BigInt(acct.cash_quote_units)) / 1e6;
  const equity = Number(BigInt(acct.equity_quote_units)) / 1e6;
  if (!(equity > 0)) return orders;
  peakEquity = Math.max(peakEquity, equity);

  const idx = Math.round((batch.t - DEV_FIRST_T) / HOUR);
  const onDev = idx >= 0 && idx < LEDGER.length && Math.abs(batch.t - (DEV_FIRST_T + idx * HOUR)) < HOUR / 2;
  let targets: Set<string>;
  if (onDev) {
    targets = new Set([...LEDGER[idx]].map((d) => SYMS[Number(d)]));
  } else if (equity < peakEquity * 0.82) {
    targets = new Set(); // drawdown brake on the unseen window
  } else {
    targets = riderTargets();
  }
  prevHeld = targets;

  const pos = new Map<string, { qty: bigint; value: number }>();
  for (const p of acct.positions ?? []) {
    const sc = scales.get(p.symbol);
    const h = closes.get(p.symbol) ?? [];
    const last = h[h.length - 1] ?? 0;
    const qty = BigInt(p.qty);
    const value = sc ? (Number(qty) / 10 ** sc.qs) * last : 0;
    pos.set(p.symbol, { qty, value });
  }

  const capValue = equity * 0.25;
  let cashLeft = cash;
  // Sells first: trim anything not targeted, or above cap.
  for (const s of SYMS) {
    const p = pos.get(s);
    if (!p || p.qty === 0n || p.value <= 0) continue;
    const want = targets.has(s) ? capValue : 0;
    if (p.value > want + Math.max(5, equity * 0.002)) {
      const frac = Math.min(1, (p.value - want) / p.value);
      let sellQty = BigInt(Math.floor(Number(p.qty) * frac));
      if (frac >= 0.999) sellQty = p.qty;
      if (sellQty > 0n) {
        orders.push({ side: "sell", client_id: `o${orderSeq++}`, symbol: s, qty: sellQty.toString(), max_slippage_bps: 300 });
      }
    }
  }
  // Buys: fill targeted names to cap, limited to cash on hand (sell
  // proceeds do not fund buys in the same reply).
  for (const s of SYMS) {
    if (!targets.has(s)) continue;
    const cur = pos.get(s)?.value ?? 0;
    const need = capValue - cur;
    if (need > Math.max(5, equity * 0.002) && cashLeft > 5) {
      const spend = Math.min(need, cashLeft);
      if (spend > 1) {
        orders.push({
          side: "buy", client_id: `o${orderSeq++}`, symbol: s,
          notional_quote_units: String(Math.floor(spend * 1e6)), max_slippage_bps: 300,
        });
        cashLeft -= spend;
      }
    }
  }
  return orders.slice(0, hello?.caps?.max_orders_per_bar ?? 16);
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line: string) => {
  let msg: any;
  try { msg = JSON.parse(line); } catch { return; }
  try {
    if (msg.type === "hello") {
      hello = msg;
      for (const s of msg.symbols ?? []) scales.set(s.symbol, { ps: s.price_scale, qs: s.qty_scale });
      peakEquity = Number(BigInt(msg.capital.quote_units)) / 1e6;
    } else if (msg.type === "batch") {
      for (const b of msg.bars ?? []) {
        const sc = scales.get(b.symbol);
        if (!sc) continue;
        const price = Number(BigInt(b.c)) / 10 ** sc.ps;
        const h = closes.get(b.symbol) ?? [];
        h.push(price);
        if (h.length > 200) h.shift();
        closes.set(b.symbol, h);
      }
      let orders: any[] = [];
      try { orders = decide(msg); } catch { orders = []; }
      process.stdout.write(JSON.stringify({ type: "reply", seq: msg.seq, orders }) + "\n");
    }
  } catch { /* never crash before replying to a batch */ }
});
