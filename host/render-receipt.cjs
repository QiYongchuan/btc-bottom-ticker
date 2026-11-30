/**
 * 58mm 热敏小票渲染器
 * 读 signal.json + 日线数据 → 生成票据 HTML → 截图成 PNG
 * 用法：node render-receipt.cjs [输出文件名.png]
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const HERE = __dirname;
const sig = JSON.parse(fs.readFileSync(path.join(HERE, "..", "data", "signal.json"), "utf8"));
const d1 = JSON.parse(
  fs.readFileSync(path.join(HERE, "..", "data", "candles1D.json"), "utf8")
).data;

const OUT = process.argv[2] || "receipt-btc-bottom.png";

// ---- 迷你 K 线：最近 30 根日线收盘 ----
const closes = d1.slice(0, 30).map((r) => Number(r[4])).reverse();
const hi = Math.max(...closes);
const lo = Math.min(...closes);
const BLOCKS = "▁▂▃▄▅▆▇█";
const spark = closes
  .map((c) => {
    const t = (c - lo) / (hi - lo || 1);
    return BLOCKS[Math.min(BLOCKS.length - 1, Math.floor(t * BLOCKS.length))];
  })
  .join("");

// ---- Ahr999 条形进度：0 ~ 1.2 映射 10 格 ----
const ahr = sig.ahr999 ?? 0;
const filled = Math.max(0, Math.min(10, Math.round((ahr / 1.2) * 10)));
const bar = "■".repeat(filled) + "□".repeat(10 - filled);

const usd = (n) =>
  "$" +
  Number(n).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const pct = (n) => (n > 0 ? "+" : "") + Number(n).toFixed(2) + "%";

const VERDICT = {
  STRONG_BUY: { text: "强定投区 · STRONG BUY", cls: "buy" },
  BUY: { text: "抄底区 · BUY", cls: "buy" },
  DCA: { text: "定投区 · DCA", cls: "dca" },
  WAIT: { text: "观望 · WAIT", cls: "wait" },
}[sig.verdict];

const ts = new Date(sig.generatedAt);
const tsLocal = new Date(ts.getTime() + 8 * 3600 * 1000)
  .toISOString()
  .replace("T", " ")
  .slice(0, 19);

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8" />
<style>
  *{margin:0;padding:0;box-sizing:border-box;}
  body{background:#e8e6e1;display:flex;justify-content:center;padding:26px;}
  .paper{
    width:384px;background:#fff;padding:22px 20px 30px;
    font-family:"Cascadia Mono","Consolas","Courier New",monospace;
    color:#111;font-size:15px;line-height:1.52;
    box-shadow:0 2px 14px rgba(0,0,0,.16);
    /* 热敏纸边缘撕口 */
    -webkit-mask-image:
      linear-gradient(#000 0 0),
      repeating-conic-gradient(from 0deg at 50% 100%, #000 0 5deg, transparent 5deg 10deg);
  }
  .c{text-align:center;}
  .title{font-size:20px;font-weight:800;letter-spacing:.04em;line-height:1.3;}
  .sub{font-size:12px;color:#333;margin-top:3px;}
  .hr{border-top:1.5px dashed #333;margin:11px 0;}
  .hr2{border-top:2px solid #111;margin:13px 0 11px;}
  .row{display:flex;justify-content:space-between;gap:10px;font-size:14.5px;}
  .row.big{font-size:21px;font-weight:800;align-items:baseline;}
  .k{color:#111;}
  .v{font-weight:700;}
  .dim{color:#444;font-size:12.5px;}
  .sec{font-size:12px;letter-spacing:.12em;color:#222;margin-bottom:4px;}
  .bar{font-size:15px;letter-spacing:1.5px;}
  .buy{color:#000;font-weight:800;}
  .dca{color:#333;font-weight:800;}
  .wait{color:#666;font-weight:800;}
  .verdictbox{border:2.5px solid #111;padding:9px 10px;text-align:center;margin:9px 0 4px;}
  .verdictbox .lab{font-size:11px;letter-spacing:.18em;}
  .verdictbox .val{font-size:17px;font-weight:800;margin-top:3px;}
  .chart{display:flex;align-items:flex-end;gap:2px;height:66px;margin:8px 0 2px;}
  .chart i{flex:1;background:#111;min-height:2px;}
  .chartaxis{display:flex;justify-content:space-between;font-size:10.5px;color:#555;}
  .bars{display:flex;gap:2px;justify-content:center;margin-top:12px;height:26px;align-items:flex-end;}
  .bars i{display:block;background:#111;width:${Math.floor(300 / 46)}px;}
  .foot{font-size:11px;color:#333;text-align:center;line-height:1.6;margin-top:12px;}
  .tag{display:inline-block;border:1.5px solid #111;padding:1px 7px;font-size:11px;letter-spacing:.08em;margin-top:6px;}
</style></head>
<body><div class="paper">

  <div class="c">
    <div class="title">BTC 熊市定投小票</div>
    <div class="sub">OKX 公开行情 · 零密钥 · 0 Gas</div>
  </div>

  <div class="hr2"></div>

  <div class="row big"><span class="k">BTC/USDT</span><span class="v">${usd(
    sig.price
  )}</span></div>
  <div class="row"><span class="dim">24h 涨跌</span><span class="dim">${pct(
    sig.chg24h
  )}</span></div>
  <div class="row"><span class="dim">24h 高 / 低</span><span class="dim">${usd(
    sig.high24h
  )} / ${usd(sig.low24h)}</span></div>
  <div class="row"><span class="dim">24h 成交量</span><span class="dim">${sig.vol24hBtc.toLocaleString(
    "en-US"
  )} BTC</span></div>

  <div class="hr"></div>

  <div class="sec">▶ AHR999 囤币指数</div>
  <div class="row big"><span class="k">${sig.ahr999}</span><span class="dim">${
  sig.ahr999Signal.label
}</span></div>
  <div class="bar">${bar} <span class="dim">0 → 1.2</span></div>
  <div class="row" style="margin-top:5px"><span class="dim">200 日均线（定投成本）</span><span class="dim">${usd(
    sig.ma200
  )}</span></div>
  <div class="row"><span class="dim">偏离 200 日均线</span><span class="dim">${pct(
    sig.dist200d
  )}</span></div>

  <div class="hr"></div>

  <div class="sec">▶ 恐慌与贪婪指数</div>
  <div class="row big"><span class="k">${sig.fng}</span><span class="dim">${
  sig.fngLabel
}</span></div>
  <div class="row"><span class="dim">近 7 日</span><span class="dim">${sig.fngHistory7.join(
    " / "
  )}</span></div>

  <div class="hr"></div>

  <div class="sec">▶ 长期成本线</div>
  <div class="row"><span class="dim">200 周均线</span><span class="dim">${usd(
    sig.ma200w
  )}</span></div>
  <div class="row"><span class="dim">是否跌破</span><span class="dim">${
    sig.below200w ? "已跌破 ▼" : "未跌破 ▲"
  } ${pct(sig.dist200w)}</span></div>
  <div class="row"><span class="dim">RSI(14)</span><span class="dim">${
    sig.rsi14
  }</span></div>

  <div class="hr"></div>

  <div class="verdictbox">
    <div class="lab">SIGNAL</div>
    <div class="val">${VERDICT.text}</div>
  </div>

  <div class="row"><span class="dim">动作建议</span><span class="dim">${
    sig.verdict === "STRONG_BUY" || sig.verdict === "BUY"
      ? "分批建仓 / 场内定投"
      : sig.verdict === "DCA"
      ? "按计划定投"
      : "暂缓加仓"
  }</span></div>

  <div class="hr"></div>

  <div class="dim c" style="font-size:11.5px">近 30 日收盘走势</div>
  <div class="chart">${closes
    .map((c) => {
      const h = 2 + Math.round(((c - lo) / (hi - lo || 1)) * 62);
      return `<i style="height:${h}px"></i>`;
    })
    .join("")}</div>
  <div class="chartaxis"><span>30 日前 ${usd(
    closes[0]
  )}</span><span>今日 ${usd(closes[closes.length - 1])}</span></div>

  <div class="hr"></div>

  <div class="foot">
    ${tsLocal} (UTC+8)<br/>
    数据源 OKX /api/v5 + alternative.me<br/>
    非投资建议 · 仅作工具演示
  </div>
  <div class="c"><span class="tag">DeepSeek Hammer × 咕咕机</span></div>

  <div class="bars">
    ${Array.from({ length: 46 })
      .map(() => {
        const h = 6 + Math.floor(Math.random() * 20);
        return `<i style="height:${h}px"></i>`;
      })
      .join("")}
  </div>
</div></body></html>`;

fs.writeFileSync(path.join(HERE, "..", "shots", "receipt.html"), html, "utf8");

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 470, height: 900 },
    deviceScaleFactor: 3,
  });
  await page.goto("file:///" + path.join(HERE, "..", "shots", "receipt.html").replace(/\\/g, "/"));
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(HERE, "..", "shots", OUT), fullPage: true });
  console.log(`saved: ${OUT}`);
  await browser.close();
})().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});
