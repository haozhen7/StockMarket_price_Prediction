import { readFile } from 'node:fs/promises';
import { calculateIndicators } from './indicators.js';
import { readForecastCache } from './forecast-cache.js';
import { sessionDate } from './session-dates.js';

const data = new URL('../ml/.data/', import.meta.url);
const readJson = async (name) => JSON.parse(await readFile(new URL(name, data), 'utf8'));
let snapshot;

async function historicalBars(exchange, symbol) {
  snapshot ??= await readJson('toss-adjusted-daily.json').catch((error) => {
    if (error.code === 'ENOENT') return { stocks: [] };
    throw error;
  });
  return snapshot.stocks.find((stock) => stock.exchange === exchange && stock.symbol === symbol)?.bars ?? [];
}

function forecastError(status, message) {
  return Object.assign(new Error(message), { status });
}

const sigmoid = (value) => 1 / (1 + Math.exp(-value));
const dot = (weights, vector) => weights.reduce((sum, weight, i) => sum + weight * vector[i], 0);

function median(values) {
  values.sort((a, b) => a - b);
  const index = Math.floor(values.length / 2);
  return values.length % 2 ? values[index] : (values[index - 1] + values[index]) / 2;
}

export function estimateReturnPath(closes, steps, probabilityUp) {
  const rising = Array.from({ length: steps }, () => []);
  const falling = Array.from({ length: steps }, () => []);
  for (let i = 0; i + steps < closes.length; i++) {
    if (closes[i + steps] === closes[i]) continue;
    const group = closes[i + steps] > closes[i] ? rising : falling;
    for (let step = 0; step < steps; step++) group[step].push(closes[i + step + 1] / closes[i] - 1);
  }
  if ((rising[0]?.length ?? 0) < 5 || (falling[0]?.length ?? 0) < 5) return null;
  return rising.map((values, index) => probabilityUp * median(values) + (1 - probabilityUp) * median(falling[index]));
}

// PyTorch stores GRU gate rows in reset, update, candidate order.
export function gruLogits(model, window) {
  const w = model.weights;
  const inputWeights = w['encoder.weight_ih_l0'];
  const hiddenWeights = w['encoder.weight_hh_l0'];
  const inputBias = w['encoder.bias_ih_l0'];
  const hiddenBias = w['encoder.bias_hh_l0'];
  const size = hiddenWeights[0].length;
  let state = Array(size).fill(0);
  for (const row of window) {
    const input = row.map((value, i) => Math.max(-10, Math.min(10, (value - model.mean[i]) / model.std[i])));
    const a = inputWeights.map((weights, i) => dot(weights, input) + inputBias[i]);
    const b = hiddenWeights.map((weights, i) => dot(weights, state) + hiddenBias[i]);
    state = state.map((value, i) => {
      const reset = sigmoid(a[i] + b[i]);
      const update = sigmoid(a[size + i] + b[size + i]);
      const candidate = Math.tanh(a[2 * size + i] + reset * b[2 * size + i]);
      return update * value + (1 - update) * candidate;
    });
  }
  return w['output.weight'].map((weights, i) => dot(weights, state) + w['output.bias'][i]);
}

function featureWindow(bars, lookback) {
  const closes = bars.map(({ close }) => close);
  const indicators = calculateIndicators(closes);
  const start = Math.max(0, closes.length - lookback);
  const window = indicators.slice(start).map(({ rsi, bands }, i) => {
    const index = start + i;
    if (!bands || rsi === null || bands.upper === bands.lower || bands.middle <= 0 || !closes[index - 1]) return null;
    const width = bands.upper - bands.lower;
    return [rsi / 100, (closes[index] - bands.lower) / width, closes[index] / closes[index - 1] - 1, width / bands.middle];
  });
  if (window.length !== lookback || window.some((row) => !row || !row.every(Number.isFinite))) {
    throw forecastError(422, '예측에 필요한 지표가 준비된 60거래일의 일봉이 부족합니다.');
  }
  return window;
}

export async function getForecast(stock, date, method = 'selected', now = Date.now()) {
  if (!['selected', 'gru'].includes(method)) throw forecastError(400, '지원하는 예측 방식을 선택하세요.');
  if (date !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date)) {
    throw forecastError(400, '목표 날짜를 YYYY-MM-DD 형식으로 입력하세요.');
  }
  let model, calendar, cache;
  try {
    [model, calendar, cache] = await Promise.all([
      readJson('date-forecast-model.json'), readJson('trading-sessions.json'),
      readForecastCache(),
    ]);
  } catch (error) {
    if (error.code === 'ENOENT') throw forecastError(503, '날짜 예측 모델 또는 거래소 일정이 준비되지 않았습니다.');
    throw error;
  }
  const { exchange, symbol, name } = stock;
  const key = `${exchange}:${symbol}`;
  const today = sessionDate(now, exchange);
  const sessions = calendar.markets[exchange === 'KRX' ? 'KRX' : 'US'];
  if (today < calendar.start || today >= calendar.end) throw forecastError(503, '새 거래소 일정이 필요합니다.');

  let bars = (cache[key]?.bars ?? []).filter((bar) => bar.date < today);
  const latestExpected = sessions.findLast((session) => session.date < today)?.date;
  let history;
  if (bars.at(-1)?.date !== latestExpected) {
    history = await historicalBars(exchange, symbol);
    const fallback = history.filter((bar) => bar.date < today).slice(-360);
    if (!bars.length || (fallback.length && fallback.at(-1).date > bars.at(-1).date)) bars = fallback;
  }
  const anchor = bars.at(-1);
  if (!anchor) throw forecastError(503, '예측에 사용할 확정 수정주가 일봉을 아직 수집하지 못했습니다.');
  const later = sessions.filter((session) => session.date > anchor.date);
  const missed = later.filter((session) => session.date < today).length;
  if (missed > 5) throw forecastError(503, '최근 확정 일봉이 오래되었습니다. 시세를 갱신한 뒤 다시 조회하세요.');
  const targets = later.slice(0, model.maxHorizon).flatMap((session, index) =>
    Date.parse(session.close) > now ? [{ date: session.date, tradingDays: index + 1 }] : []);
  if (!targets.length) throw forecastError(503, '예측 범위에 속하는 앞으로의 거래일이 없습니다.');
  const weight = method === 'gru' ? 1 : model.report.gruWeight;
  const result = {
    symbol, name, anchorDate: anchor.date, anchorClose: anchor.close, currency: exchange === 'KRX' ? 'KRW' : 'USD',
    latestExpected, stale: anchor.date !== latestExpected, targets,
    model: {
      version: model.version, gruWeight: weight,
      method: weight === 0 ? '과거 상승 빈도' : weight === 1 ? 'GRU 실험' : '과거 빈도와 GRU 결합',
      test: method === 'gru' ? model.report.gruTest : model.report.test, baseline: model.report.baseline,
    },
  };
  if (date === null) return result;
  const target = targets.find((item) => item.date === date);
  if (!target) {
    if (!sessions.some((session) => session.date === date) && date >= calendar.start && date <= calendar.end) {
      throw forecastError(422, '해당 날짜는 거래소 휴장일입니다. 거래일을 선택하세요.');
    }
    throw forecastError(422, '이미 마감됐거나 예측 범위를 벗어난 날짜입니다. 선택 가능한 거래일을 확인하세요.');
  }
  const index = target.tradingDays - 1;
  const historical = (model.priorBySymbol[key] ?? model.globalPrior)[index];
  let probabilityUp = historical;
  if (weight > 0) {
    const logit = gruLogits(model, featureWindow(bars, model.lookback))[index];
    probabilityUp = (1 - weight) * historical + weight * sigmoid(logit * model.scales[index] + model.offsets[index]);
  }
  const pathDates = targets.filter((item) => item.date <= date).map((item) => item.date);
  history ??= await historicalBars(exchange, symbol);
  const closeHistory = (history.length ? history : bars).filter((bar) => bar.date <= anchor.date).map(({ close }) => close);
  const estimates = estimateReturnPath(closeHistory, pathDates.length, probabilityUp);
  const projection = estimates ? pathDates.map((date, i) => ({ date, estimatedReturn: estimates[i] })) : [];
  return { ...result, ...target, probabilityUp, probabilityDown: 1 - probabilityUp, projection };
}
