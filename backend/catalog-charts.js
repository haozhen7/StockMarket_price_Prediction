import { createServer } from 'node:http';
import { readStockCatalog } from './stock-catalog.js';
import { tossInvestorFlows } from './home-market.js';
import { sessionDate } from './session-dates.js';
import { createVolumeLeaders } from './volume-leaders.js';
import { parseWatchlistStocks } from './watchlist-quotes.js';
import { createWatchlistStream, maxLiveStocks } from './watchlist-stream.js';

const minuteIntervals = new Set(['5m', '30m']);
const supported = new Set(['5m', '30m', '1d', '1w', '1mo']);
const port = Number(process.env.COLLECTOR_PORT || 8770);

function send(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

export async function createChartService(client, buildCandles) {
  const cache = new Map();
  const loading = new Map();
  const volumeLeaders = createVolumeLeaders(client);
  const watchlist = createWatchlistStream(client.authenticate);
  let investorFlows;

  function currentInvestorFlows() {
    const now = Date.now();
    const date = sessionDate(now, 'KRX');
    if (investorFlows?.date !== date || investorFlows.expiresAt <= now) {
      const snapshot = { date, expiresAt: Infinity, request: null };
      snapshot.request = tossInvestorFlows(client, date).finally(() => { snapshot.expiresAt = Date.now() + 60_000; });
      investorFlows = snapshot;
    }
    return investorFlows.request;
  }

  async function charts(stock, group) {
    const key = `${stock.exchange}:${stock.symbol}:${group}`;
    const saved = cache.get(key);
    if (saved && saved.expiresAt > Date.now()) return saved.series;
    if (loading.has(key)) return loading.get(key);
    if (loading.size >= 6) throw Object.assign(new Error('차트 요청이 많습니다. 잠시 뒤 다시 시도하세요.'), { status: 503 });

    const load = (async () => {
      const intraday = group === 'intraday';
      const forecast = group === 'forecast';
      const bars = await client.candles(stock, intraday ? '1m' : '1d', intraday ? 2000 : forecast ? 120 : 720,
        { adjusted: forecast });
      const series = forecast ? bars.map(({ start, open, high, low, close }) => ({
        date: sessionDate(start, stock.exchange), open, high, low, close,
      })) : buildCandles(stock.exchange, intraday ? bars : [], intraday ? [] : bars);
      cache.delete(key);
      cache.set(key, { series, expiresAt: Date.now() + (intraday ? 60_000 : 300_000) });
      if (cache.size > 32) cache.delete(cache.keys().next().value);
      return series;
    })().finally(() => loading.delete(key));
    loading.set(key, load);
    return load;
  }

  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (request.method === 'GET' && url.pathname === '/investor-flows') {
        return send(response, 200, await currentInvestorFlows());
      }
      if (request.method === 'GET' && url.pathname === '/stock-prices/live') {
        const stocks = parseWatchlistStocks(url.searchParams.get('stocks'), maxLiveStocks);
        return watchlist.serve(response, stocks);
      }
      if (request.method === 'GET' && url.pathname === '/stock-prices') {
        const symbols = url.searchParams.get('symbols')?.split(',') ?? [];
        if (!symbols.length || symbols.length > 200 || !symbols.every((symbol) => /^[a-z0-9.-]{1,32}$/i.test(symbol))) {
          return send(response, 400, {});
        }
        return send(response, 200, { prices: await client.stockPrices(symbols) });
      }
      if (request.method === 'GET' && url.pathname === '/us-stock-details') {
        const symbols = url.searchParams.get('symbols')?.split(',') ?? [];
        if (!symbols.length || symbols.length > 200 || !symbols.every((symbol) => /^[a-z0-9._-]{1,32}$/i.test(symbol))) {
          return send(response, 400, {});
        }
        const stocks = await client.stockDetails(symbols);
        return send(response, 200, { stocks });
      }
      if (request.method === 'GET' && url.pathname === '/volume-leaders') {
        const country = url.searchParams.get('country');
        if (!['KR', 'US'].includes(country)) return send(response, 400, {});
        const market = await volumeLeaders(country);
        return send(response, 200, market);
      }
      const forecastRoute = /^\/forecast-bars\/([a-z0-9_-]{1,16})\/([a-z0-9._-]{1,32})$/i.exec(url.pathname);
      if (request.method === 'GET' && forecastRoute) {
        const [, exchange, symbol] = forecastRoute.map((part) => part.toUpperCase());
        const catalog = await readStockCatalog();
        const stock = catalog?.byKey.get(`${exchange}:${symbol}`);
        if (!stock) return send(response, 404, {});
        return send(response, 200, { bars: await charts(stock, 'forecast') });
      }
      const interval = url.searchParams.get('interval');
      const route = /^\/candles\/([a-z0-9_-]{1,16})\/([a-z0-9._-]{1,32})$/i.exec(url.pathname);
      if (request.method !== 'GET' || !route || !supported.has(interval)) return send(response, 404, {});
      const catalog = await readStockCatalog();
      const stock = catalog?.byKey.get(`${route[1].toUpperCase()}:${route[2].toUpperCase()}`);
      if (!stock) return send(response, 404, {});
      const series = await charts(stock, minuteIntervals.has(interval) ? 'intraday' : 'daily');
      return send(response, 200, { bars: series[interval] });
    } catch (error) {
      console.error('검색 종목 차트 수집 실패', error.code || error.status || error.name);
      return send(response, [400, 404].includes(error.status) ? error.status : 503, {});
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, process.env.COLLECTOR_HOST || '127.0.0.1', resolve);
  });
  return () => {
    watchlist.close();
    return new Promise((resolve) => server.close(resolve));
  };
}

export async function catalogForecastBars(exchange, symbol) {
  const service = process.env.COLLECTOR_URL || `http://127.0.0.1:${port}`;
  const url = new URL(`/forecast-bars/${encodeURIComponent(exchange)}/${encodeURIComponent(symbol)}`, service);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
    if (!response.ok) throw new Error('collector unavailable');
    const { bars } = await response.json();
    return bars;
  } catch {
    throw Object.assign(new Error('확정 수정주가 일봉을 불러오지 못했습니다. 잠시 뒤 다시 조회하세요.'), { status: 503 });
  }
}

export async function catalogCandles(exchange, symbol, interval) {
  const service = process.env.COLLECTOR_URL || `http://127.0.0.1:${port}`;
  const url = new URL(`/candles/${encodeURIComponent(exchange)}/${encodeURIComponent(symbol)}`, service);
  url.searchParams.set('interval', interval);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
    if (response.status === 404) return [];
    if (!response.ok) throw new Error('collector unavailable');
    const { bars } = await response.json();
    return bars.map(([open, close, openPrice, high, low, price, volume]) => ({
      open_time_utc: open, close_time_utc: close, open_price: openPrice, high_price: high, low_price: low, close_price: price, volume,
    }));
  } catch {
    throw Object.assign(new Error('토스증권 차트를 가져오지 못했습니다. 잠시 뒤 다시 조회하세요.'), { status: 503 });
  }
}
