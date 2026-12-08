import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { nextDayModelFiles } from './forecast.js';

const summarySql = new URL('../database/queries/002_evaluate_forecast_predictions.sql', import.meta.url);
const data = new URL('../ml/.data/', import.meta.url);
const readJson = async (file) => JSON.parse(await readFile(new URL(file, data), 'utf8'));
const numberOrNull = (value) => value === null ? null : Number(value);

export async function listPredictions(database, before) {
  const pageSize = 20;
  if (before !== null && (!/^[1-9]\d{0,19}$/.test(before) || BigInt(before) > 18446744073709551615n)) {
    throw Object.assign(new Error('예측 기록 페이지 번호를 확인하세요.'), { status: 400 });
  }
  const [rows] = await database.execute(`
    SELECT CAST(p.id AS CHAR) AS id, s.exchange, s.symbol, s.name, p.anchor_date, p.target_date,
      p.trading_days, p.model_method, p.model_version, p.gru_weight, p.probability_up,
      p.probability_down, p.actual_direction, p.actual_return, p.issued_at_utc,
      p.projected_target_price, p.actual_target_close
    FROM forecast_predictions AS p JOIN stocks AS s ON s.id = p.stock_id
    ${before === null ? '' : 'WHERE p.id < CAST(? AS UNSIGNED)'}
    ORDER BY p.id DESC LIMIT ?
  `, before === null ? [pageSize + 1] : [before, pageSize + 1]);
  const records = rows.slice(0, pageSize).map((row) => ({
    id: row.id, exchange: row.exchange, symbol: row.symbol, name: row.name,
    issuedAt: `${row.issued_at_utc.replace(' ', 'T')}Z`, anchorDate: row.anchor_date,
    targetDate: row.target_date, tradingDays: row.trading_days, modelMethod: row.model_method,
    modelVersion: row.model_version, gruWeight: Number(row.gru_weight), probabilityUp: Number(row.probability_up),
    probabilityDown: Number(row.probability_down), actualDirection: row.actual_direction, actualReturn: numberOrNull(row.actual_return),
    projectedTargetPrice: numberOrNull(row.projected_target_price), actualTargetClose: numberOrNull(row.actual_target_close),
  }));
  return { records, nextBefore: rows.length > pageSize ? records.at(-1).id : null };
}

export async function evaluationSummary(database) {
  const [rows] = await database.query(await readFile(summarySql, 'utf8'));
  return rows.map((row) => ({
    modelMethod: row.model_method, modelVersion: row.model_version, gruWeight: Number(row.gru_weight),
    tradingDays: row.trading_days, currency: row.currency,
    predictions: Number(row.predictions), pending: Number(row.pending), flat: Number(row.flat),
    scoredDirections: Number(row.scored_directions), directionAccuracy: numberOrNull(row.direction_accuracy),
    brierScore: numberOrNull(row.brier_score), scoredPrices: Number(row.scored_prices), targetPriceMae: numberOrNull(row.target_price_mae),
  }));
}

export async function historicalEvaluation() {
  try {
    const [report, model] = await Promise.all([
      readJson('date-forecast-evaluation.json'), readFile(new URL('date-forecast-model.json', data)),
    ]);
    if (report.modelSha256 === createHash('sha256').update(model).digest('hex')) return report;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return null;
}

export async function nextDayEvaluation() {
  const reports = await Promise.all(Object.entries(nextDayModelFiles).map(async ([architecture, file]) => {
    try {
      const { version, report } = await readJson(file);
      return {
        architecture, version, sourceAsOf: report.sourceAsOf, testStart: report.testStart, testEnd: report.testEnd,
        directionCount: report.test.count, priceCount: report.sampleCount,
        accuracy: report.test.accuracy, closeMae: report.mae.close,
        baselineAccuracy: report.baseline.accuracy, baselineCloseMae: report.baseline.closeMae,
      };
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }));
  return reports.filter(Boolean);
}
