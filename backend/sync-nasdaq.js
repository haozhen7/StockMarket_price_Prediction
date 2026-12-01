import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createDatabase } from './db.js';
import { saveBars } from './candles-store.js';

const endpoint = 'https://data.nasdaq.com/api/v3/datatables/XNDQ/BARS';
const plans = [
  { interval: '5m', precision: '5minute', history: '5d', recent: '1d', minutes: 5 },
  { interval: '30m', precision: '30minute', history: '5d', recent: '5d', minutes: 30 },
  { interval: '1d', precision: '1day', history: '1y', recent: '1m' },
  { interval: '1w', precision: '1week', history: '5y', recent: '1y' },
  { interval: '1mo', precision: '1month', history: '5y', recent: '5y' },
];
const exchangeDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});
const exchangeOffset = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', timeZoneName: 'longOffset',
});

function easternToUtc(wallTime) {
  const wall = Date.parse(`${wallTime}Z`);
  if (!Number.isFinite(wall)) throw new Error('봉 시작 시각 형식 오류');
  let guess = wall;
  for (let pass = 0; pass < 3; pass++) {
    const offset = exchangeOffset.formatToParts(guess).find(({ type }) => type === 'timeZoneName').value;
    const [, sign, hours, minutes] = /^GMT([+-])(\d\d):(\d\d)$/.exec(offset);
    const next = wall - (sign === '+' ? 1 : -1) * (Number(hours) * 60 + Number(minutes)) * 60_000;
    if (guess === next) return next;
    guess = next;
  }
  throw new Error('봉 시작 시각의 거래소 시간대를 변환하지 못했습니다.');
}

function openTime(timestamp) {
  if (typeof timestamp !== 'string') throw new Error('봉 시작 시각이 없습니다.');
  if (/^\d{4}-\d\d-\d\d$/.test(timestamp)) return easternToUtc(`${timestamp}T00:00:00`);
  if (/(Z|[+-]\d\d:?\d\d)$/i.test(timestamp)) {
    const time = Date.parse(timestamp);
    if (Number.isFinite(time)) return time;
  }
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?$/.test(timestamp)) return easternToUtc(timestamp);
  throw new Error('봉 시작 시각 형식 오류');
}

function closeTime(open, plan) {
  if (plan.minutes) return open + plan.minutes * 60_000;
  // Nasdaq은 시작 시각을 반환합니다. 종료에는 해당 캘린더 구간의 경계를 저장합니다.
  const parts = Object.fromEntries(exchangeDay.formatToParts(open).map(({ type, value }) => [type, value]));
  const day = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
  if (plan.interval === '1mo') day.setUTCMonth(day.getUTCMonth() + 1, 1);
  else if (plan.interval === '1w') day.setUTCDate(day.getUTCDate() + ((8 - day.getUTCDay()) % 7 || 7));
  else day.setUTCDate(day.getUTCDate() + 1);
  return easternToUtc(day.toISOString().slice(0, 19));
}

const mysqlTime = (millis) => new Date(millis).toISOString().slice(0, 19).replace('T', ' ');

export function normalizeBars(payload, symbol, interval) {
  const plan = plans.find((item) => item.interval === interval);
  if (!plan) throw new Error('지원하지 않는 봉 종류');
  let rows;
  if (Array.isArray(payload?.[symbol])) {
    rows = payload[symbol];
  } else if (Array.isArray(payload?.datatable?.columns) && Array.isArray(payload?.datatable?.data)) {
    const names = payload.datatable.columns.map(({ name }) => name);
    rows = payload.datatable.data.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index]])));
  } else {
    throw new Error('Nasdaq Bars 응답 형식을 확인할 수 없습니다.');
  }
  if (payload.meta?.next_cursor_id) throw new Error('Nasdaq Bars 응답이 잘렸습니다. 더 짧은 조회 기간이 필요합니다.');

  return rows.map((row) => {
    if (row.symbol != null && String(row.symbol).toUpperCase() !== symbol) throw new Error('응답 종목 코드 불일치');
    const { t, o, h, l, c, v } = row;
    if (![o, h, l, c].every((price) => typeof price === 'number' && Number.isFinite(price)) ||
        l < 0 || l > Math.min(o, c) || h < Math.max(o, c) || !Number.isSafeInteger(v) || v < 0) {
      throw new Error('OHLCV 데이터 형식 오류');
    }
    const open = openTime(t);
    return [mysqlTime(open), mysqlTime(closeTime(open, plan)), o, h, l, c, v];
  });
}

export async function fetchBars(symbol, plan, options, fetchImpl = fetch) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    adjusted: 'false', symbol, precision: plan.precision,
    'date-range': options.history ? plan.history : plan.recent,
    offset: options.offset, api_key: options.key,
  });
  let response;
  try {
    response = await fetchImpl(url, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
  } catch {
    throw new Error('Nasdaq API 네트워크 요청 실패');
  }
  if (!response.ok) {
    const error = new Error(`Nasdaq Bars HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  let payload;
  try { payload = await response.json(); }
  catch { throw new Error('Nasdaq 응답이 JSON이 아닙니다.'); }
  return normalizeBars(payload, symbol, plan.interval);
}

async function sync(pool, activePlans, options) {
  const [stocks] = await pool.execute("SELECT id, symbol FROM stocks WHERE exchange IN ('NASDAQ', 'NYSE') ORDER BY symbol");
  if (!stocks.length) throw new Error('StockMarket에 등록된 미국 종목이 없습니다.');
  let failures = 0;
  for (const { id, symbol } of stocks) {
    for (const plan of activePlans) {
      try {
        const bars = await fetchBars(symbol, plan, options);
        await saveBars(pool, id, plan.interval, bars);
        console.log(`${symbol} ${plan.interval}: ${bars.length}개 처리`);
      } catch (error) {
        if ([401, 403, 429].includes(error.status)) throw error;
        failures++;
        console.error(`${symbol} ${plan.interval}: ${error.code || error.message}`);
      }
    }
  }
  return failures;
}

async function main() {
  const key = process.env.NASDAQ_API_KEY?.trim();
  if (!key) throw new Error('로컬 .env에 XNDQ/BARS 접근 권한이 있는 NASDAQ_API_KEY를 입력하세요.');
  const offset = process.env.NASDAQ_OFFSET || 'delayed';
  if (!['delayed', 'realtime'].includes(offset)) throw new Error('NASDAQ_OFFSET은 delayed 또는 realtime이어야 합니다.');
  const seconds = Number(process.env.NASDAQ_POLL_SECONDS || 900);
  if (!Number.isInteger(seconds) || seconds < 60 || seconds > 86_400) throw new Error('NASDAQ_POLL_SECONDS는 60~86400 사이의 초여야 합니다.');
  const watch = process.argv.includes('--watch');
  const pool = createDatabase();
  if (!pool) throw new Error('로컬 .env에 MySQL 연결 설정을 입력하세요.');
  try {
    let lastFullSync = 0;
    do {
      const full = Date.now() - lastFullSync >= 60 * 60_000;
      try {
        const failures = await sync(pool, full ? plans : plans.slice(0, 2), { key, offset, history: !watch });
        if (full) lastFullSync = Date.now();
        if (failures && !watch) process.exitCode = 1;
      } catch (error) {
        if (!watch || error.status !== 429) throw error;
        console.error('Nasdaq 요청 한도 도달. 다음 수집 주기에 다시 시도합니다.');
      }
      if (watch) await delay(seconds * 1000);
    } while (watch);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.code || error.message);
    process.exitCode = 1;
  });
}
