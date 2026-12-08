import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../ml/.data/daily-forecasts.sqlite', import.meta.url));

export function openDailyForecasts(location = file) {
  const store = new DatabaseSync(location);
  store.exec(`
    PRAGMA busy_timeout = 2000;
    CREATE TABLE IF NOT EXISTS daily_forecasts (
      exchange TEXT NOT NULL,
      symbol TEXT NOT NULL,
      target_date TEXT NOT NULL,
      anchor_date TEXT NOT NULL,
      checked_at INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('waiting_bars', 'insufficient_bars', 'issued')),
      issued_at INTEGER,
      anchor_close REAL,
      probability_up REAL,
      projected_close REAL,
      model_version TEXT,
      last_settlement_check INTEGER,
      settled_at INTEGER,
      actual_close REAL,
      actual_return REAL,
      actual_direction TEXT CHECK (actual_direction IN ('UP', 'DOWN', 'FLAT')),
      PRIMARY KEY (exchange, symbol, target_date)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS daily_forecast_target ON daily_forecasts(target_date);
    CREATE INDEX IF NOT EXISTS daily_forecast_pending ON daily_forecasts(target_date)
      WHERE status = 'issued' AND settled_at IS NULL;
  `);
  return store;
}

export function dailyForecastHistory(stock, before, location = file) {
  if (before != null && (!/^\d{4}-\d{2}-\d{2}$/.test(before) || !Number.isFinite(Date.parse(before)) ||
      new Date(before).toISOString().slice(0, 10) !== before)) {
    throw Object.assign(new Error('조회 날짜는 YYYY-MM-DD 형식이어야 합니다.'), { status: 400 });
  }
  if (!existsSync(location)) return { records: [], nextBefore: null };
  const store = new DatabaseSync(location, { readOnly: true });
  try {
    store.exec('PRAGMA busy_timeout = 1000;');
    const rows = store.prepare(`
      SELECT target_date AS targetDate, anchor_date AS anchorDate, status, issued_at AS issuedAt,
             anchor_close AS anchorClose, probability_up AS probabilityUp, projected_close AS projectedClose,
             model_version AS modelVersion, settled_at AS settledAt, actual_close AS actualClose,
             actual_return AS actualReturn, actual_direction AS actualDirection
      FROM daily_forecasts WHERE exchange = ? AND symbol = ? AND target_date < ?
      ORDER BY target_date DESC LIMIT 21
    `).all(stock.exchange, stock.symbol, before ?? '9999-12-31');
    const records = rows.slice(0, 20);
    return { records, nextBefore: rows.length > 20 ? records.at(-1).targetDate : null };
  } finally {
    store.close();
  }
}
