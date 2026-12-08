import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createDatabase } from './db.js';
import { saveBars } from './candles-store.js';
import { collectorError, createCollectorStatus } from './collector-status.js';
import { createChartService } from './catalog-charts.js';
import { createForecastCache } from './forecast-cache.js';
import { settlePredictions } from './forecast-predictions.js';
import { refreshStockCatalog } from './stock-catalog.js';
import { runDailyForecasts } from './daily-forecasts.js';

const origin = 'https://openapi.tossinvest.com';
const minute = 60_000;
const day = 24 * 60 * minute;
const requestSpacingMs = 250;
const history = { minutes: 1600, days: 720 };
const recent = { minutes: 200, days: 65 };

function httpError(label, status) {
  const hint = status === 401 ? ' (API 키 또는 토큰 확인)' : status === 403 ? ' (허용 IP 및 API 권한 확인)' : '';
  return Object.assign(new Error(`토스증권 ${label} HTTP ${status}${hint}`), { status });
}

async function tossRequest(path, options) {
  try {
    return await fetch(new URL(path, origin), { ...options, redirect: 'error', signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new Error('토스증권 API에 연결하지 못했습니다.');
  }
}

async function readJson(response) {
  try { return await response.json(); }
  catch { throw new Error('토스증권 응답을 읽지 못했습니다.'); }
}

export function createTossClient(id, secret) {
  let token;
  let issuingToken;
  let expiresAt = 0;
  let nextRequestAt = 0;

  async function issueToken() {
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret });
    const response = await tossRequest('/oauth2/token', { method: 'POST', body });
    if (!response.ok) throw httpError('인증', response.status);
    const { access_token: accessToken, expires_in: expiresIn } = await readJson(response);
    if (typeof accessToken !== 'string' || !accessToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
      throw new Error('토스증권 인증 응답의 형식이 올바르지 않습니다.');
    }
    token = accessToken;
    expiresAt = Date.now() + Math.max(expiresIn - 30, 1) * 1000;
    return token;
  }

  async function authenticate() {
    if (token && Date.now() < expiresAt) return token;
    issuingToken ??= issueToken().finally(() => { issuingToken = undefined; });
    return issuingToken;
  }

  async function get(path, query, label) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const access = await authenticate();
      const startsAt = Math.max(Date.now(), nextRequestAt);
      nextRequestAt = startsAt + requestSpacingMs;
      if (startsAt > Date.now()) await delay(startsAt - Date.now());
      const response = await tossRequest(`${path}?${query}`, { headers: { Authorization: `Bearer ${access}` } });
      if (response.status === 401 && attempt === 0) {
        if (token === access) token = undefined;
        continue;
      }
      if ((response.status === 429 || response.status >= 500) && attempt < 2) {
        const seconds = Number(response.headers.get('Retry-After')) || 1;
        await delay(Math.min(Math.max(seconds, 1), 30) * 1000 * (attempt + 1));
        continue;
      }
      if (!response.ok) throw httpError(label, response.status);
      const { result } = await readJson(response);
      return result;
    }
  }

  async function candlePage(symbol, interval, before, adjusted, count) {
    const query = new URLSearchParams({ symbol, interval, count: String(count), adjusted: String(adjusted) });
    if (before) query.set('before', before);
    const result = await get('/api/v1/candles', query, '캔들 조회');
    if (!Array.isArray(result?.candles)) throw new Error('토스증권 캔들 응답의 형식이 올바르지 않습니다.');
    return result;
  }

  async function candles(stock, interval, limit, { before: initialCursor, adjusted = false, since = -Infinity } = {}) {
    const rows = new Map();
    let before = initialCursor;
    // before가 inclusive일 수 있으므로 경계 시각을 중복 제거합니다.
    for (let page = 0; page < Math.ceil(limit / 199) + 1 && rows.size < limit; page++) {
      const result = await candlePage(stock.symbol, interval, before, adjusted, Math.min(limit, 200));
      let reachedStart = false;
      for (const raw of result.candles) {
        const candle = parseCandle(raw, stock.exchange === 'KRX' ? 'KRW' : 'USD');
        if (candle.start <= since) reachedStart = true;
        else if (!rows.has(candle.start)) rows.set(candle.start, candle);
      }
      if (reachedStart || !result.candles.length || !result.nextBefore || result.nextBefore === before) break;
      before = result.nextBefore;
    }
    return [...rows.values()].sort((a, b) => a.start - b.start).slice(-limit);
  }

  async function listing(market) {
    const result = await get('/api/v1/stocks/all', new URLSearchParams({ market, status: 'ACTIVE' }), '전체 종목 조회');
    if (!Array.isArray(result)) throw new Error('토스증권 종목 목록의 응답 형식이 올바르지 않습니다.');
    return result;
  }

  async function stockDetails(symbols) {
    const result = await get('/api/v1/stocks', new URLSearchParams({ symbols: symbols.join(',') }), '종목 정보 조회');
    if (!Array.isArray(result)) throw new Error('토스증권 종목 정보의 응답 형식이 올바르지 않습니다.');
    return result;
  }

  async function stockPrices(symbols) {
    const result = await get('/api/v1/prices', new URLSearchParams({ symbols: symbols.join(',') }), '현재가 조회');
    if (!Array.isArray(result)) throw new Error('토스증권 현재가 응답의 형식이 올바르지 않습니다.');
    return result;
  }

  async function volumeCandidates(marketCountry, count, duration) {
    const query = new URLSearchParams({ marketCountry, type: 'MARKET_TRADING_VOLUME', duration, count: String(count) });
    const result = await get('/api/v1/rankings', query, '거래량 순위 조회');
    if (!Array.isArray(result?.rankings)) throw new Error('토스증권 순위 응답의 형식이 올바르지 않습니다.');
    return result.rankings;
  }

  function marketCalendar(country, date) {
    return get(`/api/v1/market-calendar/${country}`, new URLSearchParams({ date }), '정규장 일정 조회');
  }

  async function investorTrading(market, date) {
    const query = new URLSearchParams({ interval: '1d', count: '1', until: date });
    const result = await get(`/api/v1/market-indicators/${market}/investor-trading`, query, '투자자별 매매대금 조회');
    if (!Array.isArray(result?.records)) throw new Error('토스증권 투자자별 매매대금 응답의 형식이 올바르지 않습니다.');
    return result.records[0];
  }

  return { authenticate, candles, listing, stockDetails, stockPrices, volumeCandidates, marketCalendar, investorTrading };
}

const decimal = /^\d+(?:\.\d+)?$/;
const zonedTime = /(?:Z|[+-]\d\d:\d\d)$/i;

function parseCandle(raw, currency) {
  const { timestamp, openPrice, highPrice, lowPrice, closePrice, volume } = raw;
  const start = typeof timestamp === 'string' && zonedTime.test(timestamp) ? Date.parse(timestamp) : NaN;
  if (!Number.isFinite(start) || raw.currency !== currency ||
      ![openPrice, highPrice, lowPrice, closePrice].every((price) => decimal.test(price) && Number.isFinite(Number(price))) ||
      !/^\d+$/.test(volume) || !Number.isSafeInteger(Number(volume))) {
    throw new Error('토스증권 봉의 시각, 통화 또는 OHLCV 형식이 올바르지 않습니다.');
  }
  const [open, high, low, close] = [openPrice, highPrice, lowPrice, closePrice].map(Number);
  if (low > Math.min(open, close) || high < Math.max(open, close)) throw new Error('토스증권 봉의 고가·저가 범위가 올바르지 않습니다.');
  return { start, open, high, low, close, volume: Number(volume) };
}

function exchangeCalendar(exchange) {
  const timeZone = exchange === 'KRX' ? 'Asia/Seoul' : 'America/New_York';
  const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const offsetFormat = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
  return {
    calendarDay(timestamp) {
      const parts = Object.fromEntries(dateFormat.formatToParts(timestamp).map(({ type, value }) => [type, value]));
      return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
    },
    midnight(wallDay) {
      let guess = wallDay;
      for (let pass = 0; pass < 3; pass++) {
        const zone = offsetFormat.formatToParts(guess).find(({ type }) => type === 'timeZoneName').value;
        const [, sign, hours, minutes] = /^GMT([+-])(\d\d):(\d\d)$/.exec(zone);
        const offset = (sign === '+' ? 1 : -1) * (Number(hours) * 60 + Number(minutes)) * minute;
        const next = wallDay - offset;
        if (guess === next) return next;
        guess = next;
      }
      throw new Error('거래소 자정의 UTC 시각을 계산하지 못했습니다.');
    },
  };
}

const mysqlTime = (millis) => new Date(millis).toISOString().slice(0, 19).replace('T', ' ');
const sqlBar = ({ start, end, open, high, low, close, volume }) => [mysqlTime(start), mysqlTime(end), open, high, low, close, volume];

function groupBars(candles, times) {
  const groups = new Map();
  for (const candle of candles) {
    const [start, end] = times(candle.start);
    const bar = groups.get(start);
    if (bar) {
      bar.high = Math.max(bar.high, candle.high);
      bar.low = Math.min(bar.low, candle.low);
      bar.close = candle.close;
      bar.volume += candle.volume;
    } else {
      groups.set(start, { ...candle, start, end });
    }
  }
  // 첫 그룹은 조회 범위가 중간에서 시작했을 수 있어 저장하지 않습니다.
  return [...groups.values()].slice(1).map(sqlBar);
}

export function buildCandles(exchange, minutes, days) {
  const calendar = exchangeCalendar(exchange);
  const intraday = (width) => groupBars(minutes, (start) => {
    const bucket = Math.floor(start / width) * width;
    return [bucket, bucket + width];
  });
  const datedDays = days.map((candle) => ({ ...candle, date: calendar.calendarDay(candle.start) }));
  const weekly = groupBars(datedDays, (start) => {
    const date = calendar.calendarDay(start);
    const weekday = new Date(date).getUTCDay();
    const monday = date - ((weekday + 6) % 7) * day;
    return [calendar.midnight(monday), calendar.midnight(monday + 7 * day)];
  });
  const monthly = groupBars(datedDays, (start) => {
    const date = new Date(calendar.calendarDay(start));
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth();
    return [calendar.midnight(Date.UTC(year, month, 1)), calendar.midnight(Date.UTC(year, month + 1, 1))];
  });
  return {
    '5m': intraday(5 * minute),
    '30m': intraday(30 * minute),
    '1d': datedDays.map((candle) => sqlBar({ ...candle, end: calendar.midnight(candle.date + day) })),
    '1w': weekly,
    '1mo': monthly,
  };
}

async function sync(database, client, limits, refreshForecast, recordStatus, signal) {
  const [stocks] = await database.query("SELECT id, exchange, symbol FROM stocks WHERE exchange IN ('KRX', 'NASDAQ', 'NYSE') ORDER BY exchange, symbol");
  if (!stocks.length) throw new Error('StockMarket에 등록된 대상 종목이 없습니다.');
  let failures = 0;
  for (const stock of stocks) {
    if (signal.aborted) return failures;
    const key = `${stock.exchange}:${stock.symbol}`;
    const lastAttemptAt = new Date().toISOString();
    try {
      const minutes = await client.candles(stock, '1m', limits.minutes);
      const days = await client.candles(stock, '1d', limits.days);
      const candles = Object.entries(buildCandles(stock.exchange, minutes, days));
      const connection = await database.getConnection();
      try {
        await connection.beginTransaction();
        for (const [interval, bars] of candles) await saveBars(connection, stock.id, interval, bars);
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
      await recordStatus?.({ lastAttemptAt, lastSuccessAt: new Date().toISOString(), lastError: null }, key);
      console.log(`${stock.symbol}: ${candles.map(([interval, bars]) => `${interval} ${bars.length}건`).join(', ')}`);
    } catch (error) {
      await recordStatus?.({ lastAttemptAt, lastError: collectorError(error, 'CANDLE_COLLECTION_FAILED') }, key);
      if ([401, 403, 429].includes(error.status)) throw error;
      failures++;
      console.error(`${stock.symbol}: ${error.code || error.message}`);
    }
    if (refreshForecast) {
      try {
        if (await refreshForecast(stock, client)) {
          await recordStatus?.({ lastAdjustedSuccessAt: new Date().toISOString(), adjustedError: null }, key);
        }
      } catch (error) {
        await recordStatus?.({ adjustedError: collectorError(error, 'ADJUSTED_COLLECTION_FAILED') }, key);
        console.error(`${stock.symbol} 예측용 일봉: ${error.code || error.message}`);
      }
    }
  }
  console.log(`토스증권 → MySQL: ${stocks.length - failures}/${stocks.length}개 종목 수집 완료`);
  return failures;
}

async function main() {
  const id = process.env.TOSS_CLIENT_ID?.trim();
  const secret = process.env.TOSS_CLIENT_SECRET?.trim();
  if (!id || !secret) throw new Error('로컬 .env에 TOSS_CLIENT_ID와 TOSS_CLIENT_SECRET을 입력하세요.');
  const seconds = Number(process.env.TOSS_POLL_SECONDS || 60);
  if (!Number.isInteger(seconds) || seconds < 30 || seconds > 86_400) {
    throw new Error('TOSS_POLL_SECONDS는 30~86400 사이의 초여야 합니다.');
  }
  const database = createDatabase();
  if (!database) throw new Error('로컬 .env에 MySQL 접속 정보를 입력하세요.');
  const watch = process.argv.includes('--watch');
  const recordStatus = watch ? await createCollectorStatus(seconds) : null;
  const client = createTossClient(id, secret);
  const stop = new AbortController();
  const requestStop = () => stop.abort();
  process.once('SIGTERM', requestStop);
  process.once('SIGINT', requestStop);
  let lastSettlementError;
  let charts;
  let dailyForecasts;
  try {
    await recordStatus?.({ phase: 'starting', lastError: null });
    const refreshForecast = watch ? await createForecastCache() : null;
    await client.authenticate();
    if (watch) {
      charts = await createChartService(client, buildCandles);
      dailyForecasts = runDailyForecasts(database, client, stop.signal);
    }
    do {
      await recordStatus?.({ phase: 'collecting', lastCycleStartedAt: new Date().toISOString() });
      let failures = 0;
      let cycleError = null;
      try {
        failures = await sync(database, client, watch ? recent : history, refreshForecast, recordStatus, stop.signal);
        if (failures && !watch) process.exitCode = 1;
      } catch (error) {
        if (!watch || error.status !== 429) throw error;
        cycleError = collectorError(error, 'CANDLE_COLLECTION_FAILED');
        console.error('토스증권 요청 한도에 도달해 다음 수집 주기에 재시도합니다.');
      }
      if (watch && !stop.signal.aborted) {
        const lastSettlementAttemptAt = new Date().toISOString();
        try {
          const settled = await settlePredictions(database);
          if (settled) console.log(`목표일 결과 확정: ${settled}건`);
          lastSettlementError = undefined;
          await recordStatus?.({ lastSettlementAttemptAt, lastSettlementSuccessAt: new Date().toISOString(),
            lastSettledCount: settled, lastSettlementError: null });
        } catch (error) {
          const message = error.code || error.message;
          if (message !== lastSettlementError) console.error(`예측 결과 확정 실패: ${message}`);
          lastSettlementError = message;
          await recordStatus?.({ lastSettlementAttemptAt, lastSettlementError: collectorError(error, 'SETTLEMENT_FAILED') });
        }
        await recordStatus?.({ phase: 'waiting', lastCycleFinishedAt: new Date().toISOString(), lastError: cycleError,
          lastCycleResult: cycleError ? 'error' : failures ? 'partial' : 'ok' });
        try { await refreshStockCatalog(client, stop.signal); }
        catch (error) { console.error('검색용 종목 목록 갱신 실패', error.code || error.message); }
      }
      if (watch && !stop.signal.aborted) await delay(seconds * 1000, undefined, { signal: stop.signal });
    } while (watch && !stop.signal.aborted);
  } catch (error) {
    if (error.name !== 'AbortError' || !stop.signal.aborted) {
      await recordStatus?.({ phase: 'error', lastError: collectorError(error, 'COLLECTOR_FAILED') });
      throw error;
    }
  } finally {
    if (stop.signal.aborted) await recordStatus?.({ phase: 'stopped' });
    stop.abort();
    process.removeListener('SIGTERM', requestStop);
    process.removeListener('SIGINT', requestStop);
    await charts?.();
    await dailyForecasts;
    await database.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.code || error.message);
    process.exitCode = 1;
  });
}
