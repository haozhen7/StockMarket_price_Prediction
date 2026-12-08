import { pathToFileURL } from 'node:url';
import { createDatabase } from './db.js';
import { readForecastCache } from './forecast-cache.js';
import { sessionDate } from './session-dates.js';

const sqlTime = (time) => new Date(time).toISOString().slice(0, -1).replace('T', ' ');

export async function recordForecast(database, stockId, issuedAt, forecast) {
  const probabilityUp = Math.round(forecast.probabilityUp * 1e10);
  const { model } = forecast;
  const [result] = await database.execute(`
    INSERT INTO forecast_predictions (stock_id, issued_at_utc, anchor_date, anchor_close,
      target_date, trading_days, probability_up, probability_down, model_version,
      model_method, gru_weight, anchor_stale, projected_target_price)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [stockId, sqlTime(issuedAt), forecast.anchorDate, forecast.anchorClose, forecast.date,
    forecast.tradingDays, (probabilityUp / 1e10).toFixed(10), ((1e10 - probabilityUp) / 1e10).toFixed(10),
    model.version, model.method, model.gruWeight, forecast.stale,
    forecast.chart.candle?.close ?? forecast.chart.projected.at(-1)?.price ?? null]);
  return result.insertId;
}

async function rawTargetClose(database, prediction, now) {
  const [rows] = await database.execute(`
    SELECT open_time_utc, close_price FROM candles
    WHERE stock_id = ? AND candle_interval = '1d' AND close_time_utc <= ?
      AND open_time_utc >= DATE_SUB(?, INTERVAL 1 DAY)
      AND open_time_utc < DATE_ADD(?, INTERVAL 2 DAY)
    ORDER BY open_time_utc DESC
  `, [prediction.stock_id, sqlTime(now), prediction.target_date, prediction.target_date]);
  const matching = rows.find(({ open_time_utc: open }) =>
    sessionDate(Date.parse(`${open.replace(' ', 'T')}Z`), prediction.exchange) === prediction.target_date);
  return Number(matching?.close_price);
}

export function settlementInputs(database, cache, now) {
  const adjustedBySymbol = new Map();
  const rawByTarget = new Map();
  return async (prediction) => {
    if (prediction.target_date >= sessionDate(now, prediction.exchange)) return { reason: 'TARGET_DATE_NOT_FINAL' };
    const key = `${prediction.exchange}:${prediction.symbol}`;
    if (!adjustedBySymbol.has(key)) {
      adjustedBySymbol.set(key, new Map(cache[key]?.bars.map(({ date, close }) => [date, close])));
    }
    const adjusted = adjustedBySymbol.get(key);
    // Use the same adjusted price series for both dates, including after a split.
    const anchor = adjusted.get(prediction.anchor_date);
    const target = adjusted.get(prediction.target_date);
    if (!(anchor > 0)) return { reason: 'MISSING_ADJUSTED_ANCHOR' };
    if (!(target > 0)) return { reason: 'MISSING_ADJUSTED_TARGET' };

    const rawKey = `${key}:${prediction.target_date}`;
    if (!rawByTarget.has(rawKey)) rawByTarget.set(rawKey, await rawTargetClose(database, prediction, now));
    const raw = rawByTarget.get(rawKey);
    if (!(raw > 0)) return { reason: 'MISSING_RAW_TARGET' };
    return { anchor, target, raw };
  };
}

export async function settlePredictions(database, now = Date.now()) {
  const [pending] = await database.execute(`
    SELECT p.id, p.stock_id, p.anchor_date, p.target_date, s.exchange, s.symbol
    FROM forecast_predictions AS p JOIN stocks AS s ON s.id = p.stock_id
    WHERE p.actual_direction IS NULL AND p.target_date <= ?
    ORDER BY p.target_date, p.id
  `, [sqlTime(now).slice(0, 10)]);
  const due = pending.filter((row) => row.target_date < sessionDate(now, row.exchange));
  if (!due.length) return 0;

  const lookup = settlementInputs(database, await readForecastCache(), now);
  let settled = 0;
  for (const prediction of due) {
    const { anchor, target, raw, reason } = await lookup(prediction);
    if (reason) continue;

    const direction = target === anchor ? 'FLAT' : target > anchor ? 'UP' : 'DOWN';
    const [result] = await database.execute(`
      UPDATE forecast_predictions
      SET settled_at_utc = UTC_TIMESTAMP(3), actual_adjusted_anchor_close = ?, actual_adjusted_target_close = ?,
          actual_target_close = ?, actual_return = ?, actual_direction = ?
      WHERE id = ? AND actual_direction IS NULL
    `, [anchor, target, raw, target / anchor - 1, direction, prediction.id]);
    settled += result.affectedRows;
  }
  return settled;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const database = createDatabase();
  try {
    if (!database) throw new Error('로컬 .env에 MySQL 접속 정보를 입력하세요.');
    console.log(`목표일 결과 확정: ${await settlePredictions(database)}건`);
  } catch (error) {
    console.error(error.code || error.message);
    process.exitCode = 1;
  } finally {
    await database?.end();
  }
}
