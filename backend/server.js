import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createDatabase } from './db.js';
import { catalogCandles, catalogForecastBars } from './catalog-charts.js';
import { getCollectorStatus } from './collector-status.js';
import { dailyForecastHistory } from './daily-forecast-store.js';
import { homeInvestorFlows, homeMarketVolumes } from './home-market.js';
import { calculateIndicators } from './indicators.js';
import { getForecast } from './forecast.js';
import { evaluationSummary, historicalEvaluation, listPredictions, nextDayEvaluation } from './forecast-evaluation.js';
import { recordForecast } from './forecast-predictions.js';
import { getMarketNews, newsArchive, newsPollSeconds } from './news-feeds.js';
import { cryptoMarketQuotes, homeMacroQuotes, marketIndicatorHistory, usdKrwQuote } from './macro-quotes.js';
import { investorPortfolio } from './investor-portfolios.js';
import { dailyBarReadyAt, sessionDate } from './session-dates.js';
import { readStockCatalog, searchStockCatalog } from './stock-catalog.js';
import { parseWatchlistStocks, watchlistQuotes } from './watchlist-quotes.js';
import { closeWatchlistProxies, maxLiveStocks, proxyWatchlistStream } from './watchlist-stream.js';

const port = Number(process.env.APP_PORT || 8765);
const host = process.env.APP_HOST || '127.0.0.1';
const pool = createDatabase();

const intervals = new Set(['5m', '30m', '1d', '1w', '1mo']);
const assets = new Map([
  ['/', ['intro.html', 'text/html; charset=utf-8']],
  ['/home', ['home.html', 'text/html; charset=utf-8']],
  ['/home/', ['home.html', 'text/html; charset=utf-8']],
  ['/intro.js', ['intro.js', 'text/javascript; charset=utf-8']],
  ['/intro.css', ['intro.css', 'text/css; charset=utf-8']],
  ['/goo-morph.js', ['goo-morph.js', 'text/javascript; charset=utf-8']],
  ['/images/intro/buffett.webp', ['images/intro/buffett.webp', 'image/webp']],
  ['/images/intro/huang.jpg', ['images/intro/huang.jpg', 'image/jpeg']],
  ['/images/intro/musk.webp', ['images/intro/musk.webp', 'image/webp']],
  ['/news', ['news.html', 'text/html; charset=utf-8']],
  ['/news/', ['news.html', 'text/html; charset=utf-8']],
  ['/watchlist', ['watchlist.html', 'text/html; charset=utf-8']],
  ['/watchlist/', ['watchlist.html', 'text/html; charset=utf-8']],
  ['/crypto', ['crypto.html', 'text/html; charset=utf-8']],
  ['/crypto/', ['crypto.html', 'text/html; charset=utf-8']],
  ['/investors', ['investors.html', 'text/html; charset=utf-8']],
  ['/investors/', ['investors.html', 'text/html; charset=utf-8']],
  ['/investors.js', ['investors.js', 'text/javascript; charset=utf-8']],
  ['/investors.css', ['investors.css', 'text/css; charset=utf-8']],
  ...['ackman', 'wood', 'dalio', 'bogle'].map(id => [`/images/investors/${id}.jpg`, [`images/investors/${id}.jpg`, 'image/jpeg']]),
  ['/chart', ['index.html', 'text/html; charset=utf-8']],
  ['/chart/', ['index.html', 'text/html; charset=utf-8']],
  ['/home.js', ['home.js', 'text/javascript; charset=utf-8']],
  ['/market-history.js', ['market-history.js', 'text/javascript; charset=utf-8']],
  ['/chart-drawing.js', ['chart-drawing.js', 'text/javascript; charset=utf-8']],
  ['/home-watchlist.js', ['home-watchlist.js', 'text/javascript; charset=utf-8']],
  ['/market-news.js', ['market-news.js', 'text/javascript; charset=utf-8']],
  ['/news-archive.js', ['news-archive.js', 'text/javascript; charset=utf-8']],
  ['/home.css', ['home.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/evaluation.js', ['evaluation.js', 'text/javascript; charset=utf-8']],
  ['/daily-forecasts.js', ['daily-forecasts.js', 'text/javascript; charset=utf-8']],
  ['/stock-search.js', ['stock-search.js', 'text/javascript; charset=utf-8']],
  ['/stock-logo.js', ['stock-logo.js', 'text/javascript; charset=utf-8']],
  ['/stock-currency.js', ['stock-currency.js', 'text/javascript; charset=utf-8']],
  ['/theme.js', ['theme.js', 'text/javascript; charset=utf-8']],
  ['/site-shell.js', ['site-shell.js', 'text/javascript; charset=utf-8']],
  ['/section-help.js', ['section-help.js', 'text/javascript; charset=utf-8']],
  ['/favorites.js', ['favorites.js', 'text/javascript; charset=utf-8']],
  ['/watchlist.js', ['watchlist.js', 'text/javascript; charset=utf-8']],
  ['/crypto.js', ['crypto.js', 'text/javascript; charset=utf-8']],
  ['/chart-viewport.js', ['chart-viewport.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);

function send(response, status, contentType, body) {
  response.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function json(response, status, body) {
  send(response, status, 'application/json; charset=utf-8', JSON.stringify(body));
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

async function sendStockLogo(response, symbol) {
  try {
    const url = new URL(`symbol/${encodeURIComponent(symbol)}.png`, 'https://images.financialmodelingprep.com/');
    const image = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(4_000) });
    if (image.status === 404) {
      await image.body?.cancel();
      response.writeHead(404, { 'Cache-Control': 'public, max-age=600' });
      return response.end();
    }
    const limit = 512 * 1024;
    if (!image.ok || image.headers.get('content-type')?.split(';')[0] !== 'image/png' ||
        Number(image.headers.get('content-length')) > limit) {
      await image.body?.cancel();
      throw new Error('invalid image response');
    }
    const bytes = Buffer.from(await image.arrayBuffer());
    if (bytes.length > limit || !bytes.subarray(0, pngSignature.length).equals(pngSignature)) {
      throw new Error('invalid PNG');
    }
    response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': bytes.length,
      'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    response.end(bytes);
  } catch {
    response.writeHead(503, { 'Cache-Control': 'no-store' });
    response.end();
  }
}

async function listStocks(response) {
  const [rows] = await pool.execute(`
    SELECT s.exchange, s.symbol, s.name, latest.close_price, latest.close_time_utc,
      (SELECT previous.close_price FROM candles AS previous
       WHERE previous.stock_id = s.id AND previous.candle_interval = '1d'
         AND previous.open_time_utc < latest.open_time_utc
       ORDER BY previous.open_time_utc DESC LIMIT 1) AS previous_close
    FROM stocks AS s
    LEFT JOIN candles AS latest ON latest.stock_id = s.id AND latest.candle_interval = '1d'
      AND latest.open_time_utc = (
        SELECT MAX(c.open_time_utc) FROM candles AS c
        WHERE c.stock_id = s.id AND c.candle_interval = '1d'
      )
    ORDER BY s.exchange, s.symbol
  `);

  const stocks = rows.map((row) => {
    const price = row.close_price === null ? null : Number(row.close_price);
    const previousClose = Number(row.previous_close);
    return {
      symbol: row.symbol,
      name: row.name,
      exchange: row.exchange,
      price,
      change: price !== null && previousClose > 0 ? (price / previousClose - 1) * 100 : null,
      closeTime: row.close_time_utc === null ? null : utc(row.close_time_utc),
    };
  });
  json(response, 200, { stocks });
}

const utc = (datetime) => `${datetime.replace(' ', 'T')}Z`;

async function resolveStock(exchange, symbol) {
  const [[stock]] = await pool.execute('SELECT id, exchange, symbol, name FROM stocks WHERE exchange = ? AND symbol = ?', [exchange, symbol]);
  if (stock) return stock;
  return (await readStockCatalog())?.byKey.get(`${exchange.toUpperCase()}:${symbol.toUpperCase()}`);
}

async function forecastPrices({ id, exchange }, anchorDate) {
  const [daily] = await pool.execute(`SELECT open_time_utc, close_price FROM candles
    WHERE stock_id = ? AND candle_interval = '1d' AND close_time_utc <= UTC_TIMESTAMP()
      AND open_time_utc < DATE_ADD(?, INTERVAL 1 DAY)
    ORDER BY open_time_utc DESC LIMIT 30`, [id, anchorDate]);
  const history = daily.reverse().map((row) => ({
    date: sessionDate(Date.parse(utc(row.open_time_utc)), exchange), price: Number(row.close_price),
  })).filter(({ date }) => date <= anchorDate);
  const anchor = history.at(-1);
  if (anchor?.date !== anchorDate || !Number.isFinite(anchor.price) || anchor.price <= 0) return { history, latest: null };
  return { history: history.slice(0, -1), latest: { ...anchor, interval: '1d' } };
}

async function listCandles(response, url, exchange, symbol) {
  const interval = url.searchParams.get('interval') ?? '1d';
  const limit = Number(url.searchParams.get('limit') ?? '132');
  const includeIndicators = url.searchParams.get('indicators') === '1';
  if (!intervals.has(interval) || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    return json(response, 400, { error: '지원하는 봉 종류와 1~1000 사이의 개수를 사용하세요.' });
  }

  const [[stock]] = await pool.execute('SELECT id FROM stocks WHERE exchange = ? AND symbol = ?', [exchange, symbol]);
  let rows;
  if (stock) {
    [rows] = await pool.execute(`
      SELECT open_time_utc, close_time_utc, open_price, high_price, low_price, close_price, volume
      FROM candles
      WHERE stock_id = ? AND candle_interval = ?
      ORDER BY open_time_utc DESC ${includeIndicators ? '' : 'LIMIT ?'}
    `, includeIndicators ? [stock.id, interval] : [stock.id, interval, limit]);
    rows.reverse();
  } else {
    const catalog = await readStockCatalog();
    if (!catalog?.byKey.has(`${exchange.toUpperCase()}:${symbol.toUpperCase()}`)) {
      return json(response, 404, { error: '종목을 찾을 수 없습니다.' });
    }
    rows = await catalogCandles(exchange, symbol, interval);
  }
  const indicators = includeIndicators ? calculateIndicators(rows.map((row) => Number(row.close_price)), { includeSma: true }) : null;
  const start = Math.max(0, rows.length - limit);
  const candles = rows.slice(start).map((row, index) => ({
    date: utc(row.open_time_utc),
    closeTime: utc(row.close_time_utc),
    open: Number(row.open_price),
    high: Number(row.high_price),
    low: Number(row.low_price),
    close: Number(row.close_price),
    volume: Number(row.volume),
    ...(indicators ? { indicators: indicators[start + index] } : {}),
  }));
  json(response, 200, { candles });
}

async function forecastStock(request, response, url, [, exchange, symbol]) {
  const record = request.method === 'POST';
  const date = url.searchParams.get('date');
  if (record && (request.headers['x-chartreview-action'] !== 'record-forecast' || date === null)) {
    return json(response, 400, { error: '예측을 저장하려면 목표 날짜와 기록 요청 헤더가 필요합니다.' });
  }

  const stock = await resolveStock(exchange, symbol);
  if (!stock) return json(response, 404, { error: '등록된 종목을 찾을 수 없습니다.' });
  const suppliedBars = await catalogForecastBars(stock.exchange, stock.symbol).catch((error) => {
    if (!stock.id) throw error;
    return null;
  });
  const issuedAt = Date.now();
  const today = sessionDate(issuedAt, stock.exchange);
  const marketData = suppliedBars && (suppliedBars.length || !stock.id) ? {
    bars: suppliedBars, isFinal: (session) => session.date <= today && dailyBarReadyAt(session, stock.exchange) <= issuedAt,
  } : null;
  const result = await getForecast(stock, date, url.searchParams.get('method') ?? 'selected', issuedAt, marketData);
  if (date !== null) {
    let chart = stock.id ? await forecastPrices(stock, result.anchorDate) : { history: [], latest: null };
    if (!chart.latest && suppliedBars) {
      const history = suppliedBars.filter((bar) => bar.date <= result.anchorDate).slice(-30)
        .map(({ date, close }) => ({ date, price: close }));
      if (history.at(-1)?.date === result.anchorDate) {
        const latest = { ...history.pop(), interval: '1d' };
        chart = { history, latest, adjusted: true };
      }
    }
    result.chart = { ...chart, projected: [], candles: [] };
    if (chart.latest) {
      const priceCandle = ({ date, returns }) => ({ date, ...Object.fromEntries(
        Object.entries(returns).map(([field, change]) => [field, chart.latest.price * (1 + change)]),
      ) });
      if (result.nextDay) {
        const candle = priceCandle({ date, returns: result.nextDay.returns });
        result.chart.candle = candle;
        result.chart.candles = [candle];
      } else {
        result.chart.candles = result.projection.map(priceCandle);
        result.chart.projected = result.chart.candles.map(({ date, close }) => ({ date, price: close }));
      }
    } else if (result.nextDay) {
      return json(response, 503, { error: '예상 일봉을 표시할 기준일의 실제 종가가 아직 준비되지 않았습니다.' });
    }
    const scenarioBasis = chart.latest?.price ?? result.anchorClose;
    result.scenarioPrices = Object.fromEntries(Object.entries(result.scenarioReturns).map(([direction, change]) =>
      [direction, Number.isFinite(change) ? scenarioBasis * (1 + change) : null]));
  }
  if (record && stock.id) {
    try {
      result.predictionId = await recordForecast(pool, stock.id, issuedAt, result);
    } catch (error) {
      console.error('예측 기록 저장 실패', error.code || error.name);
      return json(response, 503, { error: '예측을 MySQL에 저장하지 못했습니다. 예측 테이블과 계정 권한을 확인하세요.' });
    }
  }
  return json(response, result.predictionId ? 201 : 200, result);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', 'http://127.0.0.1');
  const forecastRoute = /^\/api\/stocks\/([a-z0-9_-]{1,16})\/([a-z0-9._-]{1,32})\/forecast$/i.exec(url.pathname);
  if (request.method !== 'GET' && !(forecastRoute && request.method === 'POST')) {
    response.setHeader('Allow', forecastRoute ? 'GET, POST' : 'GET');
    return json(response, 405, { error: '이 경로에서 지원하지 않는 요청 방식입니다.' });
  }
  try {
    if (url.pathname === '/help' || url.pathname === '/help/') {
      const [page, wireframe] = await Promise.all([
        readFile(new URL('../frontend/help.html', import.meta.url), 'utf8'),
        readFile(new URL('../docs/study/chartreview-first-visit.html', import.meta.url), 'utf8'),
      ]);
      return send(response, 200, 'text/html; charset=utf-8', page.replace('<!-- first-visit-wireframe -->', () => wireframe));
    }
    const investor = /^\/api\/investors\/([a-z]+)$/.exec(url.pathname);
    if (investor) {
      const portfolio = await investorPortfolio(investor[1]);
      return portfolio ? json(response, 200, portfolio) : json(response, 404, { error: '등록되지 않은 투자자입니다.' });
    }
    const asset = assets.get(url.pathname);
    if (asset) {
      const [file, contentType] = asset;
      return send(response, 200, contentType, await readFile(new URL(`../frontend/${file}`, import.meta.url)));
    }
    const logoRoute = /^\/stock-logos\/([a-z0-9][a-z0-9.-]{0,35})\.png$/i.exec(url.pathname);
    if (logoRoute) return await sendStockLogo(response, logoRoute[1].toUpperCase());
    if (url.pathname === '/api/health') {
      if (!pool) return json(response, 503, { status: 'unavailable', database: 'not-configured' });
      try {
        await pool.query(`SELECT (SELECT id FROM stocks LIMIT 1),
          (SELECT stock_id FROM candles LIMIT 1), (SELECT id FROM forecast_predictions LIMIT 1)`);
        return json(response, 200, { status: 'ok', database: 'ready' });
      } catch (error) {
        return json(response, 503, { status: 'unavailable', database: error.code || 'unavailable' });
      }
    }
    const candleRoute = /^\/api\/stocks\/([a-z0-9_-]{1,16})\/([a-z0-9._-]{1,32})\/candles$/i.exec(url.pathname);
    if (url.pathname === '/api/forecast-backtest') return json(response, 200, { report: await historicalEvaluation() });
    if (url.pathname === '/api/forecast-next-day-evaluation') return json(response, 200, { reports: await nextDayEvaluation() });
    if (url.pathname === '/api/home/news') return json(response, 200, await getMarketNews());
    if (url.pathname === '/api/news') {
      const category = url.searchParams.get('category') ?? 'all';
      const page = Number(url.searchParams.get('page') ?? 1);
      return json(response, 200, await newsArchive(category, page));
    }
    if (url.pathname === '/api/home/volume') return json(response, 200, { markets: await homeMarketVolumes() });
    if (url.pathname === '/api/home/watchlist') {
      const stocks = parseWatchlistStocks(url.searchParams.get('stocks'));
      return json(response, 200, { quotes: await watchlistQuotes(stocks) });
    }
    if (url.pathname === '/api/home/watchlist/live') {
      const stocks = parseWatchlistStocks(url.searchParams.get('stocks'), maxLiveStocks);
      if (!stocks.length) return json(response, 400, { error: '실시간 시세를 구독할 종목이 필요합니다.' });
      return await proxyWatchlistStream(response, stocks);
    }
    if (url.pathname === '/api/home/macro') return json(response, 200, await homeMacroQuotes());
    const indicatorRoute = /^\/api\/market-indicators\/([a-z0-9-]+)\/history$/.exec(url.pathname);
    if (indicatorRoute) return json(response, 200, await marketIndicatorHistory(indicatorRoute[1]));
    if (url.pathname === '/api/crypto') return json(response, 200, await cryptoMarketQuotes());
    if (url.pathname === '/api/usd-krw') return json(response, 200, { quote: await usdKrwQuote() });
    if (url.pathname === '/api/home/investor-flows') return json(response, 200, await homeInvestorFlows());
    const predictionsRoute = url.pathname === '/api/forecast-predictions';
    const evaluationRoute = url.pathname === '/api/forecast-evaluation';
    const collectorRoute = url.pathname === '/api/collector/status';
    const searchRoute = url.pathname === '/api/stocks/search';
    const dailyForecastRoute = /^\/api\/stocks\/([a-z0-9_-]{1,16})\/([a-z0-9._-]{1,32})\/daily-forecasts$/i.exec(url.pathname);
    if (url.pathname === '/api/stocks' || searchRoute || candleRoute || forecastRoute || dailyForecastRoute || predictionsRoute || evaluationRoute || collectorRoute) {
      if (!pool) return json(response, 503, { error: '서버의 MySQL 연결 설정을 확인하세요.' });
      if (searchRoute) {
        const query = url.searchParams.get('q')?.trim() ?? '';
        if (query.length > 80) return json(response, 400, { error: '검색어는 80자까지 입력할 수 있습니다.' });
        return json(response, 200, await searchStockCatalog(pool, query));
      }
      if (collectorRoute) return json(response, 200, await getCollectorStatus(pool));
      if (predictionsRoute) return json(response, 200, await listPredictions(pool, url.searchParams.get('before')));
      if (evaluationRoute) return json(response, 200, { summary: await evaluationSummary(pool) });
      if (dailyForecastRoute) {
        const stock = await resolveStock(dailyForecastRoute[1], dailyForecastRoute[2]);
        if (!stock) return json(response, 404, { error: '종목을 찾을 수 없습니다.' });
        return json(response, 200, dailyForecastHistory(stock, url.searchParams.get('before')));
      }
      if (forecastRoute) return await forecastStock(request, response, url, forecastRoute);
      if (candleRoute) return await listCandles(response, url, candleRoute[1], candleRoute[2]);
      return await listStocks(response);
    }
    if (url.pathname === '/favicon.ico') return send(response, 204, 'image/x-icon');
    return json(response, 404, { error: '요청한 경로를 찾을 수 없습니다.' });
  } catch (error) {
    if (Number.isInteger(error.status)) return json(response, error.status, { error: error.message });
    const isApi = url.pathname.startsWith('/api/');
    console.error(isApi ? 'MySQL 요청 실패' : '웹 요청 실패', error.code || error.name);
    return json(response, isApi ? 503 : 500, { error: isApi ? 'MySQL에서 데이터를 불러오지 못했습니다.' : '화면을 불러오지 못했습니다.' });
  }
});

server.listen(port, host, () => {
  console.log(`ChartReview: http://${host}:${port}/`);
  if (!pool) console.log('MySQL 연결에는 DB_PASSWORD 설정이 필요합니다.');
  const pollNews = () => getMarketNews().catch((error) => console.error('뉴스 수집 실패', error.code || error.name));
  pollNews();
  setInterval(pollNews, newsPollSeconds * 1000).unref();
});

function shutdown() {
  closeWatchlistProxies();
  server.close(async () => {
    try { await pool?.end(); }
    catch (error) { console.error('MySQL 연결 종료 실패', error.code || error.name); }
  });
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
