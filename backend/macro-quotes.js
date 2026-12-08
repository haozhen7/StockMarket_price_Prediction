const dayMs = 86_400_000;
const refreshMs = 5_000;
const coinbase = 'https://api.exchange.coinbase.com/products';
const cnnFearGreed = 'https://production.dataviz.cnn.io/index/fearandgreed/graphdata';
const cryptoAssets = {
  bitcoin: { symbol: 'BTC', name: '비트코인' },
  ethereum: { symbol: 'ETH', name: '이더리움' },
  solana: { symbol: 'SOL', name: '솔라나' },
  xrp: { symbol: 'XRP', name: '엑스알피' },
};
const cryptoBaselines = new Map();

async function quoteJson(url, headers) {
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(4500) });
  if (!response.ok) {
    const retryAfter = response.status === 429 ? response.headers.get('retry-after') : null;
    throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status, retryAfter });
  }
  return response.json();
}

function normalizeQuote(value, previousClose, timestamp) {
  if (!Number.isFinite(value) || !Number.isFinite(previousClose) || !Number.isFinite(timestamp) || timestamp <= 0) {
    throw new Error('최근 시세 또는 전일 기준값이 없습니다.');
  }
  return { value, previousClose, timestamp: new Date(timestamp).toISOString(),
    change: value - previousClose, changeRate: previousClose === 0 ? null : (value - previousClose) / previousClose };
}

async function yahooQuote(symbol) {
  const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
  // The intraday response includes the comparison close for the latest quote.
  // chartPreviousClose is the close before the entire requested range.
  url.search = new URLSearchParams({ range: '5d', interval: '5m' });
  const { chart } = await quoteJson(url);
  const meta = chart?.result?.[0]?.meta;
  if (meta?.symbol !== symbol) throw new Error('시세 종목이 일치하지 않습니다.');
  const { regularMarketPrice, previousClose, regularMarketTime } = meta;
  if (previousClose === 0) throw new Error('유효한 전일 기준값이 없습니다.');
  return { ...normalizeQuote(regularMarketPrice, previousClose, regularMarketTime * 1000), source: 'Yahoo Finance' };
}

async function fearGreedQuote() {
  const { fear_and_greed: reading } = await quoteJson(cnnFearGreed, {
    Accept: 'application/json, text/html', 'User-Agent': 'ChartReview/0.1',
  });
  const { score, previous_close: previousClose, timestamp, rating } = reading ?? {};
  if (![score, previousClose].every((value) => Number.isFinite(value) && value >= 0 && value <= 100)) {
    throw new Error('공포·탐욕 지수의 최근 점수 또는 전일 점수가 없습니다.');
  }
  return { ...normalizeQuote(score, previousClose, Date.parse(timestamp)), rating, source: 'CNN Business' };
}

async function cryptoPreviousClose(symbol, previousDay) {
  const baseline = cryptoBaselines.get(symbol);
  if (baseline?.day === previousDay) return baseline.close;
  const candleUrl = new URL(`${coinbase}/${symbol}-USD/candles`);
  candleUrl.search = new URLSearchParams({ granularity: '86400',
    start: new Date(previousDay).toISOString(), end: new Date(previousDay + dayMs).toISOString() });
  const candles = await quoteJson(candleUrl);
  const close = candles.find(([start]) => start === previousDay / 1000)?.[4];
  if (!Number.isFinite(close) || close <= 0) throw new Error('가상화폐 전일 종가가 없습니다.');
  cryptoBaselines.set(symbol, { day: previousDay, close });
  return close;
}

async function cryptoQuote(symbol) {
  const ticker = await quoteJson(`${coinbase}/${symbol}-USD/ticker`);
  const timestamp = Date.parse(ticker.time);
  const price = ticker.price ? Number(ticker.price) : NaN;
  if (!Number.isFinite(timestamp) || !Number.isFinite(price) || price <= 0) throw new Error('가상화폐 최근 시세가 없습니다.');
  const previousDay = Math.floor(timestamp / dayMs) * dayMs - dayMs;
  const previousClose = await cryptoPreviousClose(symbol, previousDay);
  return { ...normalizeQuote(price, previousClose, timestamp), previousDate: new Date(previousDay).toISOString().slice(0, 10),
    source: 'Coinbase' };
}

const macroIds = ['treasury', 'dollar', 'fear-greed', 'bitcoin', 'usd-krw'];
const feeds = {
  treasury: () => yahooQuote('^TNX'),
  dollar: () => yahooQuote('DX-Y.NYB'),
  'fear-greed': fearGreedQuote,
  'usd-krw': () => yahooQuote('KRW=X'),
  ...Object.fromEntries(Object.entries(cryptoAssets).map(([id, { symbol }]) => [id, () => cryptoQuote(symbol)])),
};
const data = new Map();

function rateLimitReset(retryAfter, now) {
  const retryAt = /^\d+$/.test(retryAfter ?? '') ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter);
  return Math.max(now + 60_000, Number.isFinite(retryAt) ? retryAt : 0);
}

async function cachedQuote(id, now) {
  if (!data.has(id)) data.set(id, { quote: { id, stale: true }, nextCheck: 0, request: null });
  const entry = data.get(id);
  if (now >= entry.nextCheck && !entry.request) {
    entry.nextCheck = (Math.floor(now / refreshMs) + 1) * refreshMs;
    entry.request = feeds[id]().then((quote) => {
      entry.quote = { id, ...quote, stale: false };
    }).catch((error) => {
      entry.quote = { ...entry.quote, stale: true };
      if (error.status === 429) entry.nextCheck = rateLimitReset(error.retryAfter, now);
    }).finally(() => { entry.request = null; });
  }
  await entry.request;
  return entry.quote;
}

export function usdKrwQuote(now = Date.now()) {
  return cachedQuote('usd-krw', now);
}

export async function homeMacroQuotes(now = Date.now()) {
  return { quotes: await Promise.all(macroIds.map((id) => cachedQuote(id, now))),
    checkedAt: new Date(now).toISOString() };
}

export async function cryptoMarketQuotes(now = Date.now()) {
  const quotes = await Promise.all(Object.entries(cryptoAssets).map(async ([id, asset]) => ({ ...asset, ...await cachedQuote(id, now) })));
  return { quotes };
}
