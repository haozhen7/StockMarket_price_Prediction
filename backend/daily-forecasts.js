import { setTimeout as delay } from 'node:timers/promises';
import { openDailyForecasts } from './daily-forecast-store.js';
import { loadNextDayModel, nextDayForecast } from './forecast.js';
import { dailyBarReadyAt, readTradingCalendar, sessionDate, sessionOpen } from './session-dates.js';
import { readStockCatalog } from './stock-catalog.js';

const minute = 60_000;
const stockKey = ({ exchange, symbol }) => `${exchange}:${symbol}`;
const marketKey = (exchange) => exchange === 'KRX' ? 'KRX' : 'US';
const settlementRetry = 360 * minute;
const forecastRetry = 30 * minute;

export function forecastPlan(calendar, exchange, now) {
  const sessions = calendar.markets[marketKey(exchange)];
  const today = sessionDate(now, exchange);
  const anchorIndex = sessions.findLastIndex((session) => session.date <= today && dailyBarReadyAt(session, exchange) <= now);
  const anchor = sessions[anchorIndex];
  const next = sessions[anchorIndex + 1];
  const deadline = next ? sessionOpen(next, exchange) : -Infinity;
  return { sessions, anchor, anchorIndex, next: anchor && next && deadline > now ? next : null, deadline };
}

export function compareDailyForecast(bars, anchorDate, targetDate) {
  const anchor = bars.get(anchorDate)?.close;
  const target = bars.get(targetDate)?.close;
  if (!(anchor > 0 && target > 0)) return null;
  const change = target / anchor - 1;
  return { close: target, change, direction: target === anchor ? 'FLAT' : target > anchor ? 'UP' : 'DOWN' };
}

function statements(store) {
  return {
    checked: store.prepare(`SELECT exchange, symbol FROM daily_forecasts
      WHERE target_date = ? AND (status = 'issued' OR checked_at > ?)`),
    pending: store.prepare(`SELECT exchange, symbol, anchor_date, target_date FROM daily_forecasts
      WHERE target_date <= ? AND status = 'issued' AND settled_at IS NULL
        AND (last_settlement_check IS NULL OR last_settlement_check <= ?)`),
    check: store.prepare(`INSERT INTO daily_forecasts (exchange, symbol, target_date, anchor_date, checked_at, status,
      issued_at, anchor_close, probability_up, projected_close, model_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (exchange, symbol, target_date) DO UPDATE SET checked_at = excluded.checked_at,
        status = excluded.status, issued_at = excluded.issued_at, anchor_close = excluded.anchor_close,
        probability_up = excluded.probability_up, projected_close = excluded.projected_close, model_version = excluded.model_version
      WHERE daily_forecasts.status <> 'issued'`),
    postpone: store.prepare(`UPDATE daily_forecasts SET last_settlement_check = ?
      WHERE exchange = ? AND symbol = ? AND target_date = ? AND settled_at IS NULL`),
    settle: store.prepare(`UPDATE daily_forecasts SET settled_at = ?, actual_close = ?, actual_return = ?, actual_direction = ?
      WHERE exchange = ? AND symbol = ? AND target_date = ? AND settled_at IS NULL`),
  };
}

async function runPass(database, client, queries, signal) {
  const now = Date.now();
  const [calendar, catalog, [tracked], model] = await Promise.all([
    readTradingCalendar(), readStockCatalog(), database.query('SELECT exchange, symbol FROM stocks ORDER BY exchange, symbol'),
    loadNextDayModel('cnn'),
  ]);
  const plans = new Map(['KRX', 'US'].map((exchange) => [exchange, forecastPlan(calendar, exchange, now)]));
  const latest = [...plans.values()].map(({ anchor }) => anchor?.date).filter(Boolean).sort().at(-1);
  if (!latest) return;

  const work = new Map([...tracked, ...(catalog?.stocks ?? [])].map((stock) => [stockKey(stock), { stock, pending: [] }]));
  for (const row of queries.pending.all(latest, now - settlementRetry)) {
    const plan = plans.get(marketKey(row.exchange));
    if (!plan.anchor || row.target_date > plan.anchor.date) continue;
    const key = stockKey(row);
    if (!work.has(key)) work.set(key, { stock: row, pending: [] });
    work.get(key).pending.push(row);
  }
  const checked = new Set([...plans.values()].flatMap(({ next }) => next
    ? queries.checked.all(next.date, now - forecastRetry).map((stock) => `${stockKey(stock)}:${next.date}`) : []));
  const jobs = [...work.values()].filter(({ stock, pending }) => {
    const { next } = plans.get(marketKey(stock.exchange));
    return pending.length || (next && !checked.has(`${stockKey(stock)}:${next.date}`));
  });
  jobs.sort((a, b) => {
    const first = plans.get(marketKey(a.stock.exchange));
    const second = plans.get(marketKey(b.stock.exchange));
    return (first.next ? first.deadline : Infinity) - (second.next ? second.deadline : Infinity) || 0;
  });
  if (jobs.length) console.log(`거래일별 자동 예측 및 비교: ${jobs.length}개 종목 확인 시작`);
  let issued = 0;
  let settled = 0;
  let checkedCount = 0;
  for (const { stock, pending } of jobs) {
    if (signal.aborted) break;
    const { exchange, symbol } = stock;
    const plan = plans.get(marketKey(exchange));
    const predict = plan.next && Date.now() < plan.deadline && !checked.has(`${stockKey(stock)}:${plan.next.date}`);
    if (!predict && !pending.length) continue;
    const oldest = pending.map(({ anchor_date }) => anchor_date).sort()[0];
    const oldestIndex = oldest ? plan.sessions.findIndex(({ date }) => date >= oldest) : plan.anchorIndex;
    const count = Math.max(model.lookback + 4, plan.anchorIndex - oldestIndex + 4);
    let bars;
    try {
      const rows = await client.candles(stock, '1d', count, { adjusted: true });
      bars = rows.map(({ start, close }) => ({ date: sessionDate(start, exchange), close }))
        .filter(({ date, close }) => date <= plan.anchor.date && close > 0);
    } catch (error) {
      if ([401, 403, 429].includes(error.status)) throw error;
      if ([400, 404].includes(error.status)) bars = [];
    }
    if (signal.aborted) break;
    if (bars) {
      const prices = new Map(bars.map((bar) => [bar.date, bar]));
      for (const row of pending) {
        const actual = compareDailyForecast(prices, row.anchor_date, row.target_date);
        if (actual) {
          settled += queries.settle.run(Date.now(), actual.close, actual.change, actual.direction, exchange, symbol, row.target_date).changes;
        } else queries.postpone.run(Date.now(), exchange, symbol, row.target_date);
      }
    }
    if (predict && Date.now() < plan.deadline) {
      const anchor = bars?.at(-1);
      let prediction;
      if (anchor?.date === plan.anchor.date) {
        try {
          prediction = nextDayForecast({ anchorDate: anchor.date }, { date: plan.next.date, tradingDays: 1 },
            bars, plan.sessions, 'cnn', model);
        } catch (error) {
          if (error.status !== 422) throw error;
        }
      }
      const time = Date.now();
      if (time < plan.deadline) {
        const status = prediction ? 'issued' : anchor?.date === plan.anchor.date ? 'insufficient_bars' : 'waiting_bars';
        queries.check.run(exchange, symbol, plan.next.date, plan.anchor.date, time, status,
          prediction ? time : null, prediction ? anchor.close : null, prediction?.probabilityUp ?? null,
          prediction ? anchor.close * (1 + prediction.nextDay.returns.close) : null, prediction?.model.version ?? null);
        issued += Number(Boolean(prediction));
      }
    }
    if (++checkedCount % 250 === 0) console.log(`자동 비교 진행: ${checkedCount}/${jobs.length}개 확인, 예측 ${issued}건, 실제 결과 ${settled}건`);
    await delay(850, undefined, { signal });
  }
  if (jobs.length) console.log(`자동 비교 완료: ${checkedCount}개 확인, 예측 ${issued}건, 실제 결과 ${settled}건`);
}

export async function runDailyForecasts(database, client, signal) {
  let store;
  try {
    while (!signal.aborted) {
      try {
        store ??= openDailyForecasts();
        await runPass(database, client, statements(store), signal);
      } catch (error) {
        if (signal.aborted) break;
        console.error('거래일별 자동 예측 갱신 실패:', error.code || error.message);
      }
      if (!signal.aborted) await delay(minute, undefined, { signal });
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    store?.close();
  }
}
