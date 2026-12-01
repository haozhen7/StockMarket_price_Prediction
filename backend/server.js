import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createDatabase } from './db.js';
import { calculateIndicators } from './indicators.js';
import { getForecast } from './forecast.js';
import { evaluationSummary, historicalEvaluation, listPredictions } from './forecast-evaluation.js';
import { recordForecast } from './forecast-predictions.js';
import { sessionDate } from './session-dates.js';

const port = Number(process.env.APP_PORT || 8765);
const host = process.env.APP_HOST || '127.0.0.1';
const pool = createDatabase();

const intervals = new Set(['5m', '30m', '1d', '1w', '1mo']);
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/evaluation.js', ['evaluation.js', 'text/javascript; charset=utf-8']],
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

async function forecastPrices({ id, exchange }) {
  const [[daily], [[minute]]] = await Promise.all([
    pool.execute(`SELECT open_time_utc, close_price FROM candles
      WHERE stock_id = ? AND candle_interval = '1d' AND close_time_utc <= UTC_TIMESTAMP()
      ORDER BY open_time_utc DESC LIMIT 30`, [id]),
    pool.execute(`SELECT open_time_utc, close_time_utc, close_price FROM candles
      WHERE stock_id = ? AND candle_interval = '5m' AND close_time_utc <= UTC_TIMESTAMP()
      ORDER BY open_time_utc DESC LIMIT 1`, [id]),
  ]);
  const history = daily.reverse().map((row) => ({
    date: sessionDate(Date.parse(utc(row.open_time_utc)), exchange), price: Number(row.close_price),
  }));
  const intraday = minute ? {
    date: sessionDate(Date.parse(utc(minute.open_time_utc)), exchange),
    time: utc(minute.close_time_utc), price: Number(minute.close_price), interval: '5m',
  } : null;
  const latestDaily = history.at(-1);
  if (intraday && (!latestDaily || intraday.date >= latestDaily.date)) {
    return { history: history.filter(({ date }) => date < intraday.date), latest: intraday };
  }
  return { history: history.slice(0, -1), latest: latestDaily ? { ...latestDaily, interval: '1d' } : null };
}

async function listCandles(response, url, exchange, symbol) {
  const interval = url.searchParams.get('interval') ?? '1d';
  const limit = Number(url.searchParams.get('limit') ?? '132');
  const includeIndicators = url.searchParams.get('indicators') === '1';
  if (!intervals.has(interval) || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    return json(response, 400, { error: '지원하는 봉 종류와 1~1000 사이의 개수를 사용하세요.' });
  }

  const [[stock]] = await pool.execute('SELECT id FROM stocks WHERE exchange = ? AND symbol = ?', [exchange, symbol]);
  if (!stock) return json(response, 404, { error: '등록된 종목을 찾을 수 없습니다.' });

  const [rows] = await pool.execute(`
    SELECT open_time_utc, close_time_utc, open_price, high_price, low_price, close_price, volume
    FROM candles
    WHERE stock_id = ? AND candle_interval = ?
    ORDER BY open_time_utc DESC ${includeIndicators ? '' : 'LIMIT ?'}
  `, includeIndicators ? [stock.id, interval] : [stock.id, interval, limit]);
  rows.reverse();
  const indicators = includeIndicators ? calculateIndicators(rows.map((row) => Number(row.close_price))) : null;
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

  const [[stock]] = await pool.execute('SELECT id, exchange, symbol, name FROM stocks WHERE exchange = ? AND symbol = ?', [exchange, symbol]);
  if (!stock) return json(response, 404, { error: '등록된 종목을 찾을 수 없습니다.' });
  const issuedAt = Date.now();
  const result = await getForecast(stock, date, url.searchParams.get('method') ?? 'selected', issuedAt);
  if (date !== null) {
    const chart = await forecastPrices(stock);
    const projected = chart.latest ? result.projection.map(({ date, estimatedReturn }) => ({
      date, price: chart.latest.price * (1 + estimatedReturn),
    })) : [];
    result.chart = { ...chart, projected };
  }
  if (record) {
    try {
      result.predictionId = await recordForecast(pool, stock.id, issuedAt, result);
    } catch (error) {
      console.error('예측 기록 저장 실패', error.code || error.name);
      return json(response, 503, { error: '예측을 MySQL에 저장하지 못했습니다. 예측 테이블과 계정 권한을 확인하세요.' });
    }
  }
  return json(response, record ? 201 : 200, result);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', 'http://127.0.0.1');
  const forecastRoute = /^\/api\/stocks\/([a-z0-9_-]{1,16})\/([a-z0-9._-]{1,32})\/forecast$/i.exec(url.pathname);
  if (request.method !== 'GET' && !(forecastRoute && request.method === 'POST')) {
    response.setHeader('Allow', forecastRoute ? 'GET, POST' : 'GET');
    return json(response, 405, { error: '이 경로에서 지원하지 않는 요청 방식입니다.' });
  }
  try {
    const asset = assets.get(url.pathname);
    if (asset) {
      const [file, contentType] = asset;
      return send(response, 200, contentType, await readFile(new URL(`../frontend/${file}`, import.meta.url)));
    }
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
    const predictionsRoute = url.pathname === '/api/forecast-predictions';
    const evaluationRoute = url.pathname === '/api/forecast-evaluation';
    if (url.pathname === '/api/stocks' || candleRoute || forecastRoute || predictionsRoute || evaluationRoute) {
      if (!pool) return json(response, 503, { error: '서버의 MySQL 연결 설정을 확인하세요.' });
      if (predictionsRoute) return json(response, 200, await listPredictions(pool, url.searchParams.get('before')));
      if (evaluationRoute) return json(response, 200, { summary: await evaluationSummary(pool) });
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
});

function shutdown() {
  server.close(async () => {
    try { await pool?.end(); }
    catch (error) { console.error('MySQL 연결 종료 실패', error.code || error.name); }
  });
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
