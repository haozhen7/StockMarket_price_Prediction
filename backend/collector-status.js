import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { readForecastCache } from './forecast-cache.js';
import { settlementInputs } from './forecast-predictions.js';
import { readTradingCalendar, sessionDate } from './session-dates.js';

const directory = new URL('../ml/.data/', import.meta.url);
const file = new URL('collector-status.json', directory);

export function collectorError(error, fallback) {
  if (Number.isInteger(error.status) && error.status >= 400 && error.status <= 599) {
    return `TOSS_HTTP_${error.status}`;
  }
  return /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code ?? '') ? error.code : fallback;
}

async function readStatus() {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return null;
}

export async function createCollectorStatus(pollSeconds) {
  let previous;
  try { previous = await readStatus(); }
  catch (error) { console.error('이전 수집 상태 읽기 실패', collectorError(error, 'STATUS_READ_FAILED')); }
  const temporary = new URL(`collector-status.${randomUUID()}.tmp`, directory);
  const state = { ...previous, pollSeconds, startedAt: new Date().toISOString(), stocks: previous?.stocks ?? {} };
  let lastWriteError;
  return async (changes, stockKey) => {
    if (stockKey) state.stocks[stockKey] = { ...state.stocks[stockKey], ...changes };
    else Object.assign(state, changes);
    state.heartbeatAt = new Date().toISOString();
    try {
      await mkdir(directory, { recursive: true });
      await writeFile(temporary, JSON.stringify(state), { mode: 0o600 });
      await rename(temporary, file);
      lastWriteError = undefined;
    } catch (error) {
      const code = collectorError(error, 'STATUS_WRITE_FAILED');
      if (code !== lastWriteError) console.error('수집 상태 저장 실패', code);
      lastWriteError = code;
      await rm(temporary, { force: true }).catch(() => {});
    }
  };
}

function describeCollector(status, now) {
  if (!status) return { state: 'unknown', heartbeatAt: null };
  const { stocks, ...collector } = status;
  const ageSeconds = Math.max(0, Math.floor((now - Date.parse(collector.heartbeatAt)) / 1000));
  const staleAfterSeconds = Math.max(120, collector.pollSeconds * 3);
  const state = collector.phase === 'stopped' || collector.phase === 'error' ? collector.phase :
    ageSeconds >= staleAfterSeconds ? 'stale' : 'active';
  return { ...collector, state, ageSeconds, staleAfterSeconds };
}

export async function getCollectorStatus(database, now = Date.now()) {
  const checkedAt = new Date(now).toISOString();
  const sqlTime = checkedAt.slice(0, -1).replace('T', ' ');
  const today = [sessionDate(now, 'KRX'), sessionDate(now, 'NASDAQ')];
  const [status, cache, calendar, [stocks], [pending]] = await Promise.all([
    readStatus(), readForecastCache(), readTradingCalendar().catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    }),
    database.execute(`
      SELECT s.exchange, s.symbol, s.name, (
        SELECT c.open_time_utc FROM candles AS c WHERE c.stock_id = s.id AND c.candle_interval = '1d'
          AND c.close_time_utc <= ? ORDER BY c.open_time_utc DESC LIMIT 1
      ) AS latest_closed FROM stocks AS s
      WHERE s.exchange IN ('KRX', 'NASDAQ', 'NYSE') ORDER BY s.exchange, s.symbol
    `, [sqlTime]),
    database.execute(`
      SELECT p.stock_id, s.exchange, s.symbol, p.anchor_date, p.target_date, COUNT(*) AS count
      FROM forecast_predictions AS p JOIN stocks AS s ON s.id = p.stock_id
      WHERE p.actual_direction IS NULL
      GROUP BY p.stock_id, s.exchange, s.symbol, p.anchor_date, p.target_date
      ORDER BY (p.target_date < IF(s.exchange = 'KRX', ?, ?)) DESC, p.target_date, p.stock_id, p.anchor_date
      LIMIT 101
    `, today),
  ]);

  const lookup = settlementInputs(database, cache, now);
  const items = [];
  for (const prediction of pending.slice(0, 100)) {
    const { reason } = await lookup(prediction);
    items.push({ exchange: prediction.exchange, symbol: prediction.symbol, anchorDate: prediction.anchor_date,
      targetDate: prediction.target_date, count: Number(prediction.count), reason: reason ?? 'READY_FOR_SETTLEMENT' });
  }

  return {
    checkedAt,
    collector: describeCollector(status, now),
    stocks: stocks.map(({ exchange, symbol, name, latest_closed: closed }) => {
      const key = `${exchange}:${symbol}`;
      const market = exchange === 'KRX' ? 'KRX' : 'US';
      const localDate = sessionDate(now, exchange);
      const latestClosedDailyDate = closed ? sessionDate(Date.parse(`${closed.replace(' ', 'T')}Z`), exchange) : null;
      const latestAdjustedDailyDate = cache[key]?.bars.findLast(({ date }) => date < localDate)?.date ?? null;
      const expectedDailyDate = calendar && localDate >= calendar.start && localDate < calendar.end
        ? calendar.markets[market].findLast(({ date }) => date < localDate)?.date ?? null : null;
      return {
        exchange, symbol, name, latestClosedDailyDate, latestAdjustedDailyDate, expectedDailyDate,
        dailyUpToDate: expectedDailyDate ? Boolean(latestClosedDailyDate && latestClosedDailyDate >= expectedDailyDate) : null,
        adjustedUpToDate: expectedDailyDate ? Boolean(latestAdjustedDailyDate && latestAdjustedDailyDate >= expectedDailyDate) : null,
        lastAttemptAt: status?.stocks?.[key]?.lastAttemptAt ?? null,
        lastSuccessAt: status?.stocks?.[key]?.lastSuccessAt ?? null,
        lastError: status?.stocks?.[key]?.lastError ?? null,
        lastAdjustedSuccessAt: status?.stocks?.[key]?.lastAdjustedSuccessAt ?? null,
        adjustedError: status?.stocks?.[key]?.adjustedError ?? null,
      };
    }),
    pending: { items, hasMore: pending.length > 100 },
  };
}
