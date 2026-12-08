import { quoteSessionDate, readTradingCalendar, sessionDate } from './session-dates.js';
import { readStockCatalog } from './stock-catalog.js';

const refreshMs = 5_000;
const quotes = new Map();
let retryTossAt = 0;
let retryYahooAt = 0;

export function parseWatchlistStocks(value, limit = 20) {
  if (!value) return [];
  const ids = value.toUpperCase().split(',');
  if (ids.length > limit || !ids.every((id) => /^[A-Z0-9_-]{1,16}:[A-Z0-9._-]{1,32}$/.test(id))) {
    throw Object.assign(new Error(`관심종목은 거래소:종목코드 형식으로 한 번에 ${limit}개까지 조회할 수 있습니다.`), { status: 400 });
  }
  return [...new Set(ids)].map((id) => {
    const [exchange, symbol] = id.split(':');
    return { id, exchange, symbol, currency: exchange === 'KRX' ? 'KRW' : 'USD' };
  });
}

async function tossPrices(stocks, now) {
  const prices = new Map();
  const symbols = [...new Set(stocks.map(({ symbol }) => symbol).filter((symbol) => !symbol.includes('_')))];
  if (!symbols.length || now < retryTossAt) return prices;
  try {
    const url = new URL('/stock-prices', process.env.COLLECTOR_URL || 'http://127.0.0.1:8770');
    url.searchParams.set('symbols', symbols.join(','));
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    for (const { symbol, lastPrice, timestamp, currency } of (await response.json()).prices) {
      const value = Number(lastPrice);
      const time = Date.parse(timestamp);
      if (Number.isFinite(value) && value > 0 && Number.isFinite(time) && time <= now + refreshMs) {
        prices.set(`${currency}:${symbol.toUpperCase()}`, { value, time, source: '토스증권' });
      }
    }
  } catch {
    retryTossAt = now + 15_000;
  }
  return prices;
}

function yahooSymbols(stock, catalog) {
  const { exchange, symbol, id } = stock;
  if (exchange !== 'KRX') return [symbol.replaceAll('.', '-')];
  const market = catalog?.byKey.get(id)?.market;
  if (market === 'KOSDAQ') return [`${symbol}.KQ`];
  if (market === 'KOSPI') return [`${symbol}.KS`];
  return [`${symbol}.KS`, `${symbol}.KQ`];
}

async function yahooSnapshot(stock, catalog, now) {
  if (now < retryYahooAt) return null;
  for (const symbol of yahooSymbols(stock, catalog)) {
    const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
    url.search = new URLSearchParams({ range: '5d', interval: '1d' });
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3_000) });
    if (response.status === 429) {
      const header = response.headers.get('retry-after');
      const retryAt = /^\d+$/.test(header ?? '') ? now + Number(header) * 1000 : Date.parse(header);
      retryYahooAt = Math.max(now + 60_000, Number.isFinite(retryAt) ? retryAt : 0);
      return null;
    }
    if (response.status === 404) continue;
    if (!response.ok) return null;
    const result = (await response.json()).chart?.result?.[0];
    const meta = result?.meta;
    if (meta?.symbol !== symbol || meta.currency !== stock.currency) continue;
    const value = meta.regularMarketPrice;
    const time = meta.regularMarketTime * 1000;
    const close = result.indicators?.quote?.[0]?.close ?? [];
    // The chart endpoint encodes the historical closes as single-precision floats.
    const daily = (result.timestamp ?? []).flatMap((stamp, i) => Number.isFinite(close[i]) && close[i] > 0
      ? [{ date: sessionDate(stamp * 1000, stock.exchange), value: Number(close[i].toPrecision(7)) }] : []);
    const regularEnd = meta.currentTradingPeriod?.regular?.end * 1000;
    const price = Number.isFinite(value) && value > 0 && Number.isFinite(time) && time > 0 && time <= now + refreshMs
      ? { value, time, source: 'Yahoo Finance' } : null;
    return { price, daily, regularEnd };
  }
  return null;
}

function quoteWithCloses(stock, price, snapshot, calendar, now, stale) {
  const { id, exchange, currency } = stock;
  const quote = { id, currency, stale };
  const today = sessionDate(now, exchange);
  const daily = snapshot?.daily ?? [];
  const regularEnd = snapshot?.regularEnd;
  const todayClose = Date.parse(calendar?.markets[exchange === 'KRX' ? 'KRX' : 'US']
    ?.find(({ date }) => date === today)?.close);
  const end = Number.isFinite(todayClose) ? todayClose : Number.isFinite(regularEnd) && sessionDate(regularEnd, exchange) === today
    ? regularEnd : Infinity;
  // A delayed daily candle can still be partial after the exchange has closed.
  quote.close = daily.findLast(({ date }) => date < today || (date === today && now >= end && snapshot?.price?.time >= end)) ?? null;
  if (price) {
    const quoteDate = quoteSessionDate(price.time, exchange);
    const baseline = daily.findLast(({ date }) => date < quoteDate && date <= quote.close?.date);
    quote.price = price.value;
    quote.timestamp = new Date(price.time).toISOString();
    quote.source = price.source;
    if (baseline) {
      quote.previousClose = baseline;
      quote.change = price.value - baseline.value;
      quote.changeRate = quote.change / baseline.value;
    }
  }
  return quote;
}

async function refresh(stocks, now) {
  const catalog = readStockCatalog().catch(() => null);
  const calendar = readTradingCalendar().catch(() => null);
  const toss = tossPrices(stocks, now);
  await Promise.all(stocks.map(async (stock) => {
    const entry = quotes.get(stock.id);
    const snapshot = await yahooSnapshot(stock, await catalog, now).catch(() => null);
    const yahoo = snapshot?.price;
    const primary = (await toss).get(`${stock.currency}:${stock.symbol}`);
    const latest = primary && (!yahoo || primary.time >= yahoo.time) ? primary : yahoo;
    if (latest && (!entry.price || latest.time >= entry.price.time)) entry.price = latest;
    if (snapshot) entry.snapshot = snapshot;
    entry.quote = quoteWithCloses(stock, entry.price, entry.snapshot, await calendar, now, entry.price !== latest || !latest);
  }));
}

export async function watchlistQuotes(stocks, now = Date.now()) {
  for (const [id, entry] of quotes) {
    if (quotes.size < 400) break;
    if (!entry.request && now >= entry.nextCheck) quotes.delete(id);
  }
  const entries = stocks.map(({ id, currency }) => {
    const entry = quotes.get(id) ?? { quote: { id, currency, stale: true }, nextCheck: 0, request: null };
    quotes.delete(id);
    quotes.set(id, entry);
    return entry;
  });
  const due = stocks.filter((_, i) => !entries[i].request && now >= entries[i].nextCheck);
  if (due.length) {
    const request = refresh(due, now).finally(() => {
      for (const { id } of due) quotes.get(id).request = null;
    });
    for (const { id } of due) {
      const entry = quotes.get(id);
      entry.nextCheck = now + refreshMs;
      entry.request = request;
    }
  }
  return Promise.all(entries.map(async (entry) => {
    await entry.request;
    return entry.quote;
  }));
}
