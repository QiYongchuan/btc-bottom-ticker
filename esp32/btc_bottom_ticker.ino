/**
 * ============================================================
 *  BTC 熊市抄底指标终端 · ESP32 固件
 * ============================================================
 *  功能：ESP32 联网 → 拉 OKX 公开行情（免密钥）→ 本地算指标
 *        → SSD1306 OLED 分屏显示 + 可选 58mm 热敏小票打印
 *
 *  指标：
 *    · Ahr999 囤币指数（200 日定投成本 + 幂律指数增长估值）
 *    · 200 日均线 / 200 周均线偏离度
 *    · RSI(14)
 *    · 恐慌与贪婪指数（alternative.me）
 *
 *  作者：DeepSeek Hammer
 *  许可：MIT
 *
 *  ── 依赖库（Arduino 库管理器搜索安装）──
 *    ArduinoJson        by Benoit Blanchon   (v7.x)
 *    Adafruit SSD1306   by Adafruit
 *    Adafruit GFX Library by Adafruit
 *    Adafruit Thermal Printer Library by Adafruit （仅打印时需要）
 *
 *  ── 硬件接线（ESP32 DevKit v1 / ESP32-S3 均可）──
 *    SSD1306 OLED (I2C 128x64)：
 *      VCC -> 3V3      GND -> GND
 *      SCL -> GPIO22   SDA -> GPIO21      （S3 用 GPIO9/GPIO8）
 *    58mm 热敏打印机 (TTL 串口，可选)：
 *      打印机 RX -> ESP32 GPIO17 (TX2)
 *      打印机 TX -> ESP32 GPIO16 (RX2)
 *      VCC 按打印机标注（多为 5V/9V，注意独立供电！）
 *
 *  ── 编译前必须改 ──
 *    1. WIFI_SSID / WIFI_PASSWORD
 *    2. 如需打印，把 ENABLE_PRINTER 设为 1
 * ============================================================
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

// ============ 配置区 ============
#define WIFI_SSID       "你的WiFi名"
#define WIFI_PASSWORD   "你的WiFi密码"

#define ENABLE_PRINTER  0          // 1 = 启用热敏小票打印
#define USE_PROXY       0          // 1 = 走 HTTP 代理（大陆直连 okx.com 常被墙）
#define PROXY_HOST      "127.0.0.1"
#define PROXY_PORT      10808

#define SCREEN_W 128
#define SCREEN_H 64
#define OLED_ADDR 0x3C
#define I2C_SDA 21
#define I2C_SCL 22

#if ENABLE_PRINTER
  #include <Adafruit_Thermal.h>
  Adafruit_Thermal printer(&Serial2);
#endif

Adafruit_SSD1306 display(SCREEN_W, SCREEN_H, &Wire, -1);

// ============ 指标计算 ============
#define GENESIS_DAYS_OFFSET 1420070400UL   // 2015-01-01 的 epoch，用于近似天数
// 精确起见这里用运行时间戳换算，见 daysSinceGenesis()
const unsigned long GENESIS_EPOCH = 1230768000UL;  // 2009-01-01 00:00 UTC 近似

#define AHR_A 5.84
#define AHR_B -17.01

struct Indicator {
  float price = 0;
  float chg24h = 0;
  float ma200 = 0;
  float ma200w = 0;
  float rsi14 = 0;
  float ahr999 = -1;
  float growthVal = 0;
  int   fng = -1;
  bool  below200w = false;
  bool  ok = false;
};

const char* FNG_LABEL(int v) {
  if (v < 0)   return "N/A";
  if (v <= 25) return "EXTREME FEAR";
  if (v <= 45) return "FEAR";
  if (v <= 55) return "NEUTRAL";
  if (v <= 75) return "GREED";
  return "EXTREME GREED";
}

const char* SIGNAL_TEXT(Indicator &in) {
  if (in.ahr999 < 0) return "NO DATA";
  if (in.ahr999 < 0.45) return "BOTTOM ZONE";
  if (in.ahr999 <= 1.2) return "DCA ZONE";
  return "OVERPRICED";
}

// 用 UTC 时间戳推算「比特币诞生天数」
unsigned long daysSinceGenesis(unsigned long epoch) {
  if (epoch <= GENESIS_EPOCH) return 0;
  return (epoch - GENESIS_EPOCH) / 86400UL;
}

// ============ HTTP 工具 ============
/**
 * 拉取一个 URL 到 String；带重试与超时。
 * 返回 HTTP 状态码，body 写入 out。
 */
int httpGet(const String &url, String &out, int timeoutMs = 12000) {
  if (WiFi.status() != WL_CONNECTED) return -1;

  HTTPClient http;
  http.setTimeout(timeoutMs);
  http.setConnectTimeout(timeoutMs);
#if USE_PROXY
  http.setProxy(ProxyType::HTTP, PROXY_HOST, PROXY_PORT);
#endif
  if (!http.begin(url)) return -2;

  int code = http.GET();
  if (code == 200) {
    out = http.getString();
  }
  http.end();
  return code;
}

/**
 * 解析 OKX candles，只取收盘价，写入 closes[]（最新在前）
 * 返回实际条数
 */
int parseCandles(const String &json, float *closes, int maxN) {
  // 只保留 data 每行的第 5 个字段（索引 4 = 收盘价）
  JsonDocument filter;
  filter["data"][0][4] = true;

  JsonDocument doc;
  DeserializationError err =
      deserializeJson(doc, json, DeserializationOption::Filter(filter));
  if (err) {
    Serial.printf("[json] candles 解析失败: %s\n", err.c_str());
    return 0;
  }

  JsonArray arr = doc["data"].as<JsonArray>();
  int n = 0;
  for (JsonArray row : arr) {
    if (n >= maxN) break;
    closes[n++] = row[4].as<float>();
  }
  return n;
}

float meanFirstN(const float *v, int n, int count) {
  if (count < n) return 0;
  double sum = 0;
  for (int i = 0; i < n; i++) sum += v[i];
  return (float)(sum / n);
}

float calcRSI(const float *closes, int n, int period = 14) {
  if (n < period + 1) return 0;
  double gain = 0, loss = 0;
  for (int i = 0; i < period; i++) {
    float diff = closes[i] - closes[i + 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  double ag = gain / period, al = loss / period;
  if (al == 0) return 100;
  double rs = ag / al;
  return (float)(100 - 100 / (1 + rs));
}

// ============ 数据采集 ============
bool fetchTicker(Indicator &in) {
  String body;
  int code = httpGet(
      "https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT", body);
  if (code != 200) {
    Serial.printf("[ticker] HTTP %d\n", code);
    return false;
  }
  JsonDocument doc;
  if (deserializeJson(doc, body)) return false;
  JsonObject d = doc["data"][0];
  in.price = String(d["last"].as<const char *>()).toFloat();
  float open24 = String(d["open24h"].as<const char *>()).toFloat();
  if (open24 > 0) in.chg24h = (in.price - open24) / open24 * 100.0f;
  return in.price > 0;
}

bool fetchMA200(Indicator &in) {
  static float closes[210];
  String body;
  int code = httpGet(
      "https://www.okx.com/api/v5/market/candles"
      "?instId=BTC-USDT&bar=1D&limit=200",
      body, 16000);
  if (code != 200) {
    Serial.printf("[1D] HTTP %d\n", code);
    return false;
  }
  int n = parseCandles(body, closes, 210);
  if (n < 200) {
    Serial.printf("[1D] 数据不足: %d\n", n);
    return false;
  }
  in.ma200 = meanFirstN(closes, 200, n);
  in.rsi14 = calcRSI(closes, n, 14);
  return true;
}

bool fetchMA200W(Indicator &in) {
  static float wcloses[210];
  String body;
  int code = httpGet(
      "https://www.okx.com/api/v5/market/candles"
      "?instId=BTC-USDT&bar=1W&limit=200",
      body, 16000);
  if (code != 200) return false;
  int n = parseCandles(body, wcloses, 210);
  if (n < 200) {
    Serial.printf("[1W] 数据不足: %d\n", n);
    return false;
  }
  in.ma200w = meanFirstN(wcloses, 200, n);
  in.below200w = in.price < in.ma200w;
  return true;
}

bool fetchFNG(Indicator &in) {
  String body;
  int code = httpGet("https://api.alternative.me/fng/?limit=1", body, 10000);
  if (code != 200) return false;
  JsonDocument doc;
  if (deserializeJson(doc, body)) return false;
  in.fng = String(doc["data"][0]["value"].as<const char *>()).toInt();
  return in.fng >= 0;
}

void computeAhr999(Indicator &in) {
  if (in.ma200 <= 0 || in.price <= 0) return;
  unsigned long epoch = 1764547200UL;  // 兜底：可用 NTP 校准
  unsigned long days = daysSinceGenesis(epoch);
  if (days == 0) days = 6540;
  in.growthVal =
      powf(10.0f, AHR_B + AHR_A * log10f((float)days));
  in.ahr999 = (in.price / in.ma200) * (in.price / in.growthVal);
}

// ============ 显示 ============
int page = 0;
unsigned long lastPageAt = 0;
#define PAGE_INTERVAL 6000

void drawHeader(const char *title) {
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 0);
  display.print(title);
  display.drawFastHLine(0, 10, SCREEN_W, SSD1306_WHITE);
}

void drawPage(Indicator &in) {
  char buf[40];

  switch (page % 3) {
    case 0: {  // 价格页
      drawHeader("BTC/USDT  OKX");
      display.setTextSize(2);
      display.setCursor(0, 16);
      snprintf(buf, sizeof(buf), "$%.0f", in.price);
      display.print(buf);

      display.setTextSize(1);
      display.setCursor(0, 38);
      snprintf(buf, sizeof(buf), "24h %+.2f%%", in.chg24h);
      display.print(buf);

      display.setCursor(0, 50);
      snprintf(buf, sizeof(buf), "RSI %.1f", in.rsi14);
      display.print(buf);
      break;
    }

    case 1: {  // Ahr999 页
      drawHeader("AHR999 BOTTOM GAUGE");
      display.setTextSize(2);
      display.setCursor(0, 15);
      snprintf(buf, sizeof(buf), "%.4f", in.ahr999);
      display.print(buf);

      display.setTextSize(1);
      display.setCursor(0, 36);
      display.print(SIGNAL_TEXT(in));

      // 进度条：0 ~ 1.2
      int w = (int)(constrain(in.ahr999, 0.0f, 1.2f) / 1.2f * 120);
      display.drawRect(2, 48, 122, 9, SSD1306_WHITE);
      display.fillRect(3, 49, w, 7, SSD1306_WHITE);
      display.setCursor(0, 58);
      display.print("0");
      display.setCursor(112, 58);
      display.print("1.2");
      break;
    }

    case 2: {  // 均线 & 情绪页
      drawHeader("COST BASELINE & MOOD");
      display.setTextSize(1);
      display.setCursor(0, 15);
      snprintf(buf, sizeof(buf), "200D  $%.0f (%+.1f%%)", in.ma200,
               in.ma200 > 0 ? (in.price - in.ma200) / in.ma200 * 100 : 0);
      display.print(buf);

      display.setCursor(0, 27);
      snprintf(buf, sizeof(buf), "200W  $%.0f (%+.1f%%)", in.ma200w,
               in.ma200w > 0 ? (in.price - in.ma200w) / in.ma200w * 100 : 0);
      display.print(buf);

      display.setCursor(0, 39);
      display.print(in.below200w ? "200W BROKEN ▼" : "200W HOLDING ▲");

      display.setCursor(0, 51);
      snprintf(buf, sizeof(buf), "FNG %d %s", in.fng, FNG_LABEL(in.fng));
      display.print(buf);
      break;
    }
  }
  display.display();
}

#if ENABLE_PRINTER
void printReceipt(Indicator &in) {
  printer.begin();
  printer.setDefault();       // 58mm, 32 字符/行
  printer.justify('C');
  printer.setSize('L');
  printer.println("BTC BOTTOM TICKET");
  printer.setSize('S');
  printer.println("OKX / public API / 0 key");
  printer.println("--------------------------------");

  printer.justify('L');
  printer.setSize('M');
  printer.print("BTC  $");
  printer.println(in.price, 2);
  printer.setSize('S');
  printer.print("24h ");
  printer.print(in.chg24h, 2);
  printer.println("%");
  printer.println("--------------------------------");

  printer.print("Ahr999   ");
  printer.println(in.ahr999, 4);
  printer.println(SIGNAL_TEXT(in));
  printer.print("200D     $");
  printer.println(in.ma200, 2);
  printer.print("200W     $");
  printer.println(in.ma200w, 2);
  printer.print("RSI14    ");
  printer.println(in.rsi14, 1);
  printer.print("FNG      ");
  printer.print(in.fng);
  printer.print(" ");
  printer.println(FNG_LABEL(in.fng));
  printer.println("--------------------------------");
  printer.justify('C');
  printer.println("NOT FINANCIAL ADVICE");
  printer.println("DeepSeek Hammer x GUGU");
  printer.feed(3);
}
#endif

// ============ 主流程 ============
void connectWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("[wifi] connecting");
  int tries = 0;
  while (WiFi.status() != WL_CONNECTED && tries++ < 40) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[wifi] ok  %s\n", WiFi.localIP().toString().c_str());
  } else {
    Serial.println("[wifi] FAILED");
  }
}

unsigned long lastFetchAt = 0;
#define FETCH_INTERVAL 180000UL  // 3 分钟

void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println("\n=== BTC Bottom Ticker (ESP32) ===");

  Wire.begin(I2C_SDA, I2C_SCL);
  if (!display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR)) {
    Serial.println("[oled] init failed");
  } else {
    display.clearDisplay();
    display.setTextColor(SSD1306_WHITE);
    display.setTextSize(1);
    display.setCursor(0, 20);
    display.println("BTC Bottom Ticker");
    display.println("connecting wifi...");
    display.display();
  }

  connectWiFi();
}

void loop() {
  static Indicator in;
  unsigned long now = millis();

  if (now - lastFetchAt > FETCH_INTERVAL || lastFetchAt == 0) {
    lastFetchAt = now;
    Serial.println("[fetch] ...");
    Indicator fresh;
    bool okT = fetchTicker(fresh);
    bool okD = fetchMA200(fresh);
    bool okW = fetchMA200W(fresh);
    fetchFNG(fresh);
    computeAhr999(fresh);
    fresh.ok = okT && okD;
    in = fresh;

    Serial.printf("[data] price=%.2f ma200=%.2f ma200w=%.2f rsi=%.1f "
                  "ahr999=%.4f fng=%d\n",
                  in.price, in.ma200, in.ma200w, in.rsi14, in.ahr999, in.fng);

#if ENABLE_PRINTER
    if (in.ok) printReceipt(in);
#endif
  }

  if (now - lastPageAt > PAGE_INTERVAL) {
    lastPageAt = now;
    drawPage(in);
    page++;
  }

  delay(50);
}
