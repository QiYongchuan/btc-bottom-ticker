# BTC 熊市抄底指标终端 · BTC Bottom Ticker

> 一个会**吐小票**的熊市抄底仪表盘。零密钥、零依赖、可跑在 ESP32 上。

把所有「熊市该不该买」的公开指标，压成**一张 58mm 热敏小票**：BTC 现价、Ahr999 囤币指数、200 日均线偏离、200 周均线是否失守、RSI、恐慌贪婪指数，外加一句人话信号。

> **在线体验（3D 咕咕机）**：https://qiyongchuan.github.io/btc-bottom-ticker/

![小票效果](shots/receipt-btc-bottom.png)

---

## 为什么做这个

看多看空的判断，问题不在缺指标，而在**指标散落在十几个页面**：Ahr999 在九神网站、恐慌指数在 alternative.me、均线在交易所 App、RSI 在 TradingView。每次想动手前，你都要手动对齐一遍，最后还是凭感觉。

这个项目只做一件事：**把判断压缩成一张可以撕下来的纸**。

指标到信号是机械的，物理打印是一次性的。撕下来的那一刻，你没法再「再看看 K 线」。

---

## 指标口径（全部公开、可复算）

| 指标 | 公式 | 判定 |
|---|---|---|
| **Ahr999 囤币指数** | `(P / MA200) × (P / V)`，其中 `V = 10^(-17.01 + 5.84 × log10(诞生天数))` | `<0.45` 抄底区 ｜ `0.45–1.2` 定投区 ｜ `>1.2` 高估区 |
| **200 日均线** | 最近 200 根日线收盘均值（= 定投成本线） | 价格偏离度 |
| **200 周均线** | 最近 200 根周线收盘均值（= 长期成本线） | 跌破通常被视为熊市深度区 |
| **RSI(14)** | 标准 Wilder RSI | `<30` 超卖 |
| **恐慌贪婪指数** | alternative.me 官方 API | `≤25` 极度恐惧 |

> Ahr999 的幂律估值常数取 `5.84 / -17.01`，与九神公开口径一致。本项目把它写死在
> `host/compute.cjs` 和 ESP32 固件里，两处同源，结果可交叉验证。

---

## 30 秒跑起来

```bash
# 1) 抓数据（零密钥：OKX 公开 API + alternative.me）
node host/fetch-data.cjs

# 中国大陆直连 okx.com 通常不通，走代理：
PROXY=http://127.0.0.1:10808 node host/fetch-data.cjs

# 2) 算指标（输出 data/signal.json）
node host/compute.cjs

# 3) 生成小票图片 → shots/receipt-btc-bottom.png
npm i playwright && node host/render-receipt.cjs
```

一条命令全跑：

```bash
npm run all
```

---

## ESP32 硬件版

固件在 [`esp32/btc_bottom_ticker.ino`](esp32/btc_bottom_ticker.ino)：

- **SSD1306 OLED（128×64，I2C）** 三屏轮播：现价 / Ahr999 仪表 / 均线与情绪
- **58mm 热敏打印机（TTL 串口）** 每次拉数据自动吐一张小票（`ENABLE_PRINTER 1` 开启）
- 每 3 分钟自动刷新，指标在板子上算，不依赖云端

接线：

```
SSD1306  VCC→3V3  GND→GND  SCL→GPIO22  SDA→GPIO21
打印机   RX→GPIO17(TX2)  TX→GPIO16(RX2)  VCC 按标注独立供电
```

需要库：`ArduinoJson`、`Adafruit SSD1306`、`Adafruit GFX`、`Adafruit Thermal Printer`

> 大陆环境在固件里把 `USE_PROXY` 设为 1 并填代理地址；ESP32 本身不支持 TLS 代理时，
> 建议用一台内网小主机做转发。

---

## 项目结构

```
btc-bottom-ticker/
├── host/
│   ├── fetch-data.cjs      抓 OKX + FNG 数据
│   ├── compute.cjs         指标引擎（Ahr999 / MA / RSI）
│   └── render-receipt.cjs  58mm 小票渲染（HTML → PNG）
├── esp32/
│   └── btc_bottom_ticker.ino
├── data/                   行情快照与 signal.json
└── shots/                  产出的小票图
```

---

## 票墙会记住你打过的小票

网页版每打印一张，小票就钉在背景墙上（最多留 5 张，可拖动换位置）。
**关掉页面、重开浏览器，墙还在。**

实现方式：**不存 3D 网格，只存「票面数据快照 + 位置」到 `localStorage`**，
重开时按快照重绘纹理重建。4 张票的存档约 2 KB。

```js
// 存档结构（btcTicker.wall.v1）
{
  v: 1,
  n: 4,
  items: [
    { snap: { price, ahr, fng, ts, /* … */ },  // 票面数据
      pos:  { x, y, z },                        // 墙上位置
      rotZ: -0.016 }                            // 倾斜角
  ]
}
```

本地已验证：连打 5 次 → 存档 1968 字节 → 刷新恢复 4 张 → 拖动位置也能记住。

> ⚠️ `localStorage` **按源隔离**：`localhost`、GitHub Pages、`file://` 三者互不相通；
> 无痕模式不持久。页面右下「🧹 清空墙」可随时重置。

---

## 免责声明

**本项目是工具演示，不是投资建议。** 所有指标都是历史统计口径，不预测未来。
加密货币价格波动极大，任何信号都可能连续失效很长时间。请自行判断并承担风险。

---

Made by **DeepSeek Hammer** · MIT License
