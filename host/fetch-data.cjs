/**
 * 抓取行情数据（零依赖，走系统 curl）
 * 数据源全部免密钥：OKX 公开 API + alternative.me 恐慌贪婪指数
 *
 * 用法：
 *   node host/fetch-data.cjs                  # 直连
 *   PROXY=http://127.0.0.1:10808 node host/fetch-data.cjs   # 走代理（大陆直连 okx.com 常被墙）
 */
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const DATA = path.join(__dirname, "..", "data");
fs.mkdirSync(DATA, { recursive: true });

const PROXY = process.env.PROXY || "";

const TARGETS = [
  {
    file: "ticker.json",
    url: "https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT",
    required: true,
  },
  {
    file: "candles1D.json",
    url: "https://www.okx.com/api/v5/market/candles?instId=BTC-USDT&bar=1D&limit=300",
    required: true,
  },
  {
    file: "candles1W.json",
    url: "https://www.okx.com/api/v5/market/candles?instId=BTC-USDT&bar=1W&limit=300",
    required: true,
  },
  {
    file: "funding.json",
    url: "https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP",
    required: false,
  },
  {
    file: "fng.json",
    url: "https://api.alternative.me/fng/?limit=30",
    required: true,
  },
];

function curl(url, useProxy) {
  const args = ["-s", "-m", "30"];
  if (useProxy && PROXY) args.push("-x", PROXY);
  args.push(url);
  return execFileSync("curl", args, { encoding: "utf8" });
}

function tryFetch(url) {
  // 先用配置的通道，失败则回退到另一条
  const attempts = PROXY ? [true, false] : [false];
  for (const useProxy of attempts) {
    try {
      const body = curl(url, useProxy);
      if (!body || body.trim().length < 10) continue;
      JSON.parse(body); // 校验是合法 JSON
      return body;
    } catch (e) {
      /* 继续尝试下一种 */
    }
  }
  return null;
}

let failed = 0;
for (const t of TARGETS) {
  const body = tryFetch(t.url);
  if (!body) {
    console.log(`✗ ${t.file}  抓取失败${t.required ? "" : "（可选，忽略）"}`);
    if (t.required) failed++;
    continue;
  }
  fs.writeFileSync(path.join(DATA, t.file), body, "utf8");
  console.log(`✓ ${t.file}  ${body.length} bytes`);
}

if (failed) {
  console.error(
    `\n${failed} 个必需数据源失败。若在中国大陆，请设置 PROXY 环境变量重试。`
  );
  process.exit(1);
}
console.log("\n数据就绪，下一步：node host/compute.cjs");
