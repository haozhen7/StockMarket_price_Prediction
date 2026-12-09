const dayMs = 86_400_000;
const refreshMs = 5_000;
const indexRefreshMs = 15_000;
const coinbase = 'https://api.exchange.coinbase.com/products';
const cnnFearGreed = 'https://production.dataviz.cnn.io/index/fearandgreed/graphdata';
const cnnHeaders = { Accept: 'application/json, text/html', 'User-Agent': 'ChartReview/0.1' };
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

async function yahooChart(symbol, range, interval) {
  const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
  url.search = new URLSearchParams({ range, interval });
  const { chart } = await quoteJson(url);
  const result = chart?.result?.[0];
  const returnedSymbol = result?.meta?.symbol;
  const usdKrwAlias = symbol === 'KRW=X' && returnedSymbol === 'USDKRW=X';
  if (returnedSymbol !== symbol && !usdKrwAlias) throw new Error('시세 종목이 일치하지 않습니다.');
  return result;
}

async function yahooQuote(symbol) {
  // The intraday response includes the comparison close for the latest quote.
  // chartPreviousClose is the close before the entire requested range.
  const { meta } = await yahooChart(symbol, '5d', '5m');
  const { regularMarketPrice, previousClose, regularMarketTime } = meta;
  if (previousClose === 0) throw new Error('유효한 전일 기준값이 없습니다.');
  return { ...normalizeQuote(regularMarketPrice, previousClose, regularMarketTime * 1000), source: 'Yahoo Finance' };
}

async function fearGreedQuote() {
  const { fear_and_greed: reading } = await quoteJson(cnnFearGreed, cnnHeaders);
  const { score, previous_close: previousClose, timestamp, rating } = reading ?? {};
  if (![score, previousClose].every((value) => Number.isFinite(value) && value >= 0 && value <= 100)) {
    throw new Error('공포·탐욕 지수의 최근 점수 또는 전일 점수가 없습니다.');
  }
  return { ...normalizeQuote(score, previousClose, Date.parse(timestamp)), rating, source: 'CNN Business' };
}

function cryptoCandles(symbol, start, end) {
  const candleUrl = new URL(`${coinbase}/${symbol}-USD/candles`);
  candleUrl.search = new URLSearchParams({ granularity: '86400',
    start: new Date(start).toISOString(), end: new Date(end).toISOString() });
  return quoteJson(candleUrl);
}

async function cryptoPreviousClose(symbol, previousDay) {
  const baseline = cryptoBaselines.get(symbol);
  if (baseline?.day === previousDay) return baseline.close;
  const candles = await cryptoCandles(symbol, previousDay, previousDay + dayMs);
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
const indexSymbols = { nasdaq: '^IXIC', 'nasdaq-futures': 'NQ=F', sp500: '^GSPC', kospi: '^KS11', kosdaq: '^KQ11' };
const yahooSymbols = { treasury: '^TNX', dollar: 'DX-Y.NYB', 'usd-krw': 'KRW=X', ...indexSymbols };
const feeds = {
  'fear-greed': fearGreedQuote,
  ...Object.fromEntries(Object.entries(yahooSymbols).map(([id, symbol]) => [id, () => yahooQuote(symbol)])),
  ...Object.fromEntries(Object.entries(cryptoAssets).map(([id, { symbol }]) => [id, () => cryptoQuote(symbol)])),
};
const data = new Map();

function rateLimitReset(retryAfter, now) {
  const retryAt = /^\d+$/.test(retryAfter ?? '') ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter);
  return Math.max(now + 60_000, Number.isFinite(retryAt) ? retryAt : 0);
}

async function cachedQuote(id, now, interval = refreshMs) {
  if (!data.has(id)) data.set(id, { quote: { id, stale: true }, nextCheck: 0, request: null });
  const entry = data.get(id);
  if (now >= entry.nextCheck && !entry.request) {
    entry.nextCheck = (Math.floor(now / interval) + 1) * interval;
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
  const [quotes, indices] = await Promise.all([
    Promise.all(macroIds.map((id) => cachedQuote(id, now))),
    Promise.all(Object.keys(indexSymbols).map((id) => cachedQuote(id, now, indexRefreshMs))),
  ]);
  return { quotes, indices, checkedAt: new Date(now).toISOString() };
}

export async function cryptoMarketQuotes(now = Date.now()) {
  const quotes = await Promise.all(Object.entries(cryptoAssets).map(async ([id, asset]) => ({ ...asset, ...await cachedQuote(id, now) })));
  return { quotes };
}

const historyCache = new Map();
const historySpan = 366 * dayMs;

function dailyHistory(values, source, timeZone = 'UTC') {
  const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const byDate = new Map();
  for (const [timestamp, value] of values) {
    if (Number.isFinite(timestamp) && timestamp > 0 && Number.isFinite(value)) byDate.set(dateFormat.format(timestamp), value);
  }
  const points = [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => ({ date, value }));
  if (!points.length) throw new Error('일별 데이터가 없습니다.');
  return { points, source, stale: false };
}

async function loadHistory(id, now) {
  if (id === 'fear-greed') {
    const { fear_and_greed_historical: history } = await quoteJson(cnnFearGreed, cnnHeaders);
    const points = (history?.data ?? []).filter(({ x, y }) => x >= now - historySpan && y >= 0 && y <= 100);
    return dailyHistory(points.map(({ x, y }) => [x, y]), 'CNN Business');
  }
  if (id === 'bitcoin') {
    const start = Math.floor((now - historySpan) / dayMs) * dayMs;
    const midpoint = start + historySpan / 2;
    const symbol = cryptoAssets.bitcoin.symbol;
    // Coinbase returns at most 300 candles per request.
    const batches = await Promise.all([cryptoCandles(symbol, start, midpoint), cryptoCandles(symbol, midpoint, now)]);
    const points = batches.flat().map(([timestamp, , , , close]) => [timestamp * 1000, close])
      .filter(([timestamp]) => timestamp >= start && timestamp <= now);
    return dailyHistory(points, 'Coinbase');
  }
  const result = await yahooChart(yahooSymbols[id], '1y', '1d');
  const closes = result.indicators?.quote?.[0]?.close ?? [];
  const points = (result.timestamp ?? []).map((timestamp, index) => [timestamp * 1000, closes[index]]);
  return dailyHistory(points, 'Yahoo Finance', result.meta.exchangeTimezoneName);
}

export async function marketIndicatorHistory(id, now = Date.now()) {
  if (!macroIds.includes(id) && !Object.hasOwn(indexSymbols, id)) {
    throw Object.assign(new Error('해당 시장 지표를 찾을 수 없습니다.'), { status: 404 });
  }
  if (!historyCache.has(id)) historyCache.set(id, { nextCheck: 0, request: null, chart: null });
  const entry = historyCache.get(id);
  if (now >= entry.nextCheck && !entry.request) {
    entry.nextCheck = now + 60_000;
    entry.request = loadHistory(id, now).then((chart) => { entry.chart = chart; }).catch((error) => {
      if (entry.chart) entry.chart = { ...entry.chart, stale: true };
      entry.nextCheck = error.status === 429 ? rateLimitReset(error.retryAfter, now) : now + 5000;
    }).finally(() => { entry.request = null; });
  }
  await entry.request;
  if (!entry.chart) throw Object.assign(new Error('일별 시세를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'), { status: 503 });
  return entry.chart;
}
