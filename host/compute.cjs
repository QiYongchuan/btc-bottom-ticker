/**
 * BTC 熊市抄底指标引擎（零依赖）
 * 指标：Ahr999 囤币指数 / 200 日均线（定投成本）/ 200 周均线 / RSI(14) / 恐慌贪婪指数
 * 数据源：OKX 公开行情 API + alternative.me FNG，全部免密钥
 *
 * 用法：node compute.cjs
 * 输出：JSON（供小票渲染与 ESP32 复用）
 */
const fs = require("fs");
const path = require("path");

const DATA = path.join(__dirname, "..", "data");
const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));

// ---------- 公式常量（Ahr999 / 九神指数）----------
// 指数增长估值 = 10^(B + A * log10(比特币诞生天数))
// 这是比特币长期幂律拟合（Santostasi power law）在 ahr999 里的用法
const A = 5.84;
const B = -17.01;
const GENESIS = Date.UTC(2009, 0, 3); // 2009-01-03 创世块

const daysSinceGenesis = (ms) =>
  Math.floor((ms - GENESIS) / 86400000);

function sma(values, n) {
  if (values.length < n) return null;
  const slice = values.slice(0, n); // 数据是最新在前
  return slice.reduce((a, b) => a + b, 0) / n;
}

function rsi(closes, period = 14) {
  // closes: 最新在前
  if (closes.length < period + 1) return null;
  let gain = 0,
    loss = 0;
  for (let i = 0; i < period; i++) {
    const diff = closes[i] - closes[i + 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  const avgGain = gain / period;
  const avgLoss = loss / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

// ---------- 读数据 ----------
const ticker = read("ticker.json").data[0];
const d1 = read("candles1D.json").data; // [ts,o,h,l,c,...]
const w1 = read("candles1W.json").data;
const fng = read("fng.json").data;
let funding = null;
try {
  funding = read("funding.json").data[0];
} catch (e) {}

const price = Number(ticker.last);
const d1Closes = d1.map((r) => Number(r[4]));
const w1Closes = w1.map((r) => Number(r[4]));
const now = Number(ticker.ts);

const ma200 = sma(d1Closes, 200);
const ma200w = sma(w1Closes, 200);
const rsi14 = rsi(d1Closes, 14);

const days = daysSinceGenesis(now);
const growthValuation = Math.pow(10, B + A * Math.log10(days));
const ahr999 = ma200 ? (price / ma200) * (price / growthValuation) : null;

// 24h 涨跌
const open24h = Number(ticker.open24h);
const chg24h = ((price - open24h) / open24h) * 100;

// ---------- 信号判定（Ahr999 经典三档）----------
function judgeAhr999(v) {
  if (v < 0.45)
    return { level: "BUY", label: "抄底区", desc: "历史统计上的深度低估区间" };
  if (v <= 1.2)
    return { level: "DCA", label: "定投区", desc: "适合按计划分批定投" };
  return { level: "WAIT", label: "高估区", desc: "定投性价比偏低，暂缓加仓" };
}

function judgeFng(v) {
  if (v <= 25) return { level: "BUY", label: "极度恐惧" };
  if (v <= 45) return { level: "DCA", label: "恐惧" };
  if (v <= 55) return { level: "DCA", label: "中性" };
  if (v <= 75) return { level: "WAIT", label: "贪婪" };
  return { level: "WAIT", label: "极度贪婪" };
}

const sigA = ahr999 ? judgeAhr999(ahr999) : null;
const todayFng = fng[0];
const sigF = judgeFng(Number(todayFng.value));

// 买盘比（ticker 的 bidSz / askSz 只是盘口一档，意义有限，改用 24h 量能）
const obey = {
  // 200 周均线是否失守
  below200w: ma200w ? price < ma200w : null,
  // 距 200 周均线百分比
  dist200w: ma200w ? ((price - ma200w) / ma200w) * 100 : null,
  // 距 200 日均线百分比
  dist200d: ma200 ? ((price - ma200) / ma200) * 100 : null,
};

const out = {
  generatedAt: new Date(now).toISOString(),
  price,
  chg24h: Number(chg24h.toFixed(2)),
  high24h: Number(ticker.high24h),
  low24h: Number(ticker.low24h),
  vol24hBtc: Number(Number(ticker.vol24h).toFixed(2)),
  ma200: ma200 ? Number(ma200.toFixed(2)) : null,
  ma200w: ma200w ? Number(ma200w.toFixed(2)) : null,
  rsi14: rsi14 ? Number(rsi14.toFixed(1)) : null,
  daysSinceGenesis: days,
  growthValuation: Number(growthValuation.toFixed(2)),
  ahr999: ahr999 ? Number(ahr999.toFixed(4)) : null,
  ahr999Signal: sigA,
  fng: Number(todayFng.value),
  fngLabel: todayFng.value_classification,
  fngSignal: sigF,
  fngHistory7: fng.slice(0, 7).map((x) => Number(x.value)),
  fundingRate: funding ? Number(funding.fundingRate) : null,
  ...obey,
  // 综合建议：两个都在抄底区才算强信号
  verdict:
    sigA && sigA.level === "BUY" && sigF.level === "BUY"
      ? "STRONG_BUY"
      : sigA && sigA.level === "BUY"
      ? "BUY"
      : sigA && sigA.level === "DCA"
      ? "DCA"
      : "WAIT",
  dataPoints: { d1: d1.length, w1: w1.length },
};

console.log(JSON.stringify(out, null, 2));
fs.writeFileSync(path.join(__dirname, "..", "data", "signal.json"), JSON.stringify(out, null, 2));
