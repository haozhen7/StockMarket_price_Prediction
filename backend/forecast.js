import { access, constants, readFile } from 'node:fs/promises';
import { calculateIndicators } from './indicators.js';
import { readForecastCache } from './forecast-cache.js';
import { readTradingCalendar, sessionDate } from './session-dates.js';

const data = new URL('../ml/.data/', import.meta.url);
const readJson = async (name) => JSON.parse(await readFile(new URL(name, data), 'utf8'));
export const nextDayModelFiles = { cnn: 'next-day-cnn-model.json', gru: 'next-day-forecast-model.json' };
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
const normalizeRow = (model, row) => row.map((value, i) => Math.max(-10, Math.min(10, (value - model.mean[i]) / model.std[i])));

async function availableNextDayModels() {
  const checks = await Promise.all(Object.entries(nextDayModelFiles).map(async ([method, file]) =>
    access(new URL(file, data), constants.R_OK).then(() => method, () => null)));
  return checks.filter(Boolean);
}

function median(values) {
  values.sort((a, b) => a - b);
  const index = Math.floor(values.length / 2);
  return values.length % 2 ? values[index] : (values[index - 1] + values[index]) / 2;
}

function summarizeHorizon(history, steps) {
  const rising = [], falling = [], moves = [];
  for (let i = 0; i + steps < history.length; i++) {
    const change = history[i + steps].close / history[i].close - 1;
    if (!Number.isFinite(change) || change <= -1 || change === 0) continue;
    (change > 0 ? rising : falling).push(change);
    moves.push({ index: i, change });
  }
  return { moves, returns: {
    up: rising.length >= 5 ? median(rising) : null,
    down: falling.length >= 5 ? median(falling) : null,
  } };
}

export function estimateCandlePath(history, recentBars, steps, probabilityUp, sample) {
  const lookback = 7;
  const recent = recentVolatilityWindow(recentBars, lookback);
  if (!recent || steps < 1) return null;
  const { moves, returns: { up, down } } = sample ?? summarizeHorizon(history, steps);
  if (up === null || down === null) return null;
  const targetChange = probabilityUp * up + (1 - probabilityUp) * down;
  const targetLogReturn = Math.log1p(targetChange);

  let best = null;
  for (const { index, change } of moves) {
    if (index < lookback) continue;
    const previous = recentVolatilityWindow(history.slice(index - lookback, index + 1), lookback);
    if (!previous) continue;
    const drift = (targetLogReturn - Math.log1p(change)) / steps;
    const distance = recent.features.reduce((sum, row, i) => sum + ((row[0] - previous.features[i][0]) / 100) ** 2, 0);
    // Favor similar recent daily returns and a path requiring little adjustment to match the forecast close.
    const score = distance / lookback + drift ** 2;
    if (best && score >= best.score) continue;
    const path = history.slice(index + 1, index + steps + 1);
    if (!path.every(({ open, high, low, close }) => low > 0 && low <= Math.min(open, close) &&
      Math.max(open, close) <= high && Number.isFinite(high))) continue;
    best = { path, basis: history[index].close, drift, score };
  }
  return best?.path.map(({ open, high, low, close }, i) => {
    const scale = Math.exp(best.drift * (i + 1)) / best.basis;
    return { open: open * scale - 1, high: high * scale - 1, low: low * scale - 1, close: close * scale - 1 };
  }) ?? null;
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
    const input = normalizeRow(model, row);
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

export function cnnLogits(model, window) {
  const normalized = window.map((row) => normalizeRow(model, row));
  const weights = model.weights;
  const filters = weights['encoder.weight'];
  const positions = normalized.length - filters[0][0].length + 1;
  // PyTorch flattens every position of one filter before moving to the next filter.
  const activations = filters.flatMap((filter, i) => Array.from({ length: positions }, (_, position) => {
    let value = weights['encoder.bias'][i];
    for (const [feature, coefficients] of filter.entries()) {
      for (const [offset, coefficient] of coefficients.entries()) {
        value += coefficient * normalized[position + offset][feature];
      }
    }
    return Math.max(0, value);
  }));
  return weights['output.weight'].map((row, i) => dot(row, activations) + weights['output.bias'][i]);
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

export function recentVolatilityWindow(bars, lookback) {
  const sample = bars.slice(-lookback - 1);
  if (sample.length !== lookback + 1 || sample.some(({ close }) => !Number.isFinite(close) || close <= 0)) return null;
  const returns = sample.slice(1).map(({ close }, i) => (Math.log(close) - Math.log(sample[i].close)) * 100);
  const mean = returns.reduce((sum, value) => sum + value, 0) / lookback;
  const volatility = Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / lookback);
  return { features: returns.map((value) => [value, Math.abs(value), volatility]), volatility: volatility / 100 };
}

export function loadNextDayModel(architecture) {
  return readJson(nextDayModelFiles[architecture]).catch((error) => {
    if (error.code === 'ENOENT') throw forecastError(503, '다음 거래일 모델을 아직 학습하지 않았습니다.');
    throw error;
  });
}

export function nextDayForecast(result, target, bars, sessions, architecture, model) {
  const expected = sessions.filter(({ date }) => date <= result.anchorDate).slice(-model.lookback - 1);
  const available = bars.slice(-model.lookback - 1);
  const window = recentVolatilityWindow(available, model.lookback);
  if (!window || expected.length !== available.length || expected.some(({ date }, i) => date !== available[i].date)) {
    throw forecastError(422, '최근 7거래일의 변동성을 계산할 연속된 확정 일봉이 부족합니다.');
  }

  const infer = architecture === 'cnn' ? cnnLogits : gruLogits;
  const [open, close, upper, lower, direction] = infer(model, window.features);
  const returns = {
    open: Math.expm1(open / 100),
    close: Math.expm1(close / 100),
    high: Math.expm1((Math.max(open, close) + Math.max(0, upper)) / 100),
    low: Math.expm1((Math.min(open, close) - Math.max(0, lower)) / 100),
  };
  const probabilityUp = sigmoid(direction * model.scale + model.offset);
  return {
    ...result, ...target, probabilityUp, probabilityDown: 1 - probabilityUp, projection: [],
    nextDay: { lookback: model.lookback, volatility: window.volatility, returns },
    model: { version: model.version, method: `${model.lookback}거래일 변동성 ${architecture.toUpperCase()}`,
      gruWeight: Number(architecture === 'gru'),
      test: model.report.test, baseline: model.report.baseline },
  };
}

function symbolPrior(bars, days, pooled) {
  const close = bars.map((bar) => bar.close);
  const directions = close.slice(days).map((price, i) => Math.sign(price - close[i])).filter(Boolean);
  return (directions.filter((direction) => direction > 0).length + pooled * 20) / (directions.length + 20);
}

export async function getForecast(stock, date, method = 'selected', now = Date.now(), marketData) {
  if (!['selected', 'gru', 'cnn'].includes(method)) throw forecastError(400, '지원하는 예측 방식을 선택하세요.');
  if (date !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date)) {
    throw forecastError(400, '목표 날짜를 YYYY-MM-DD 형식으로 입력하세요.');
  }
  let model, calendar, cache;
  try {
    [model, calendar, cache] = await Promise.all([
      readJson('date-forecast-model.json'), readTradingCalendar(),
      marketData ? {} : readForecastCache(),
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

  const latestExpected = sessions.findLast((session) => marketData
    ? marketData.isFinal(session) : session.date < today)?.date;
  let bars = marketData ? marketData.bars.filter((bar) => bar.date <= latestExpected)
    : (cache[key]?.bars ?? []).filter((bar) => bar.date < today);
  let history = marketData ? bars : undefined;
  if (!marketData && bars.at(-1)?.date !== latestExpected) {
    history = await historicalBars(exchange, symbol);
    const fallback = history.filter((bar) => bar.date < today).slice(-360);
    if (!bars.length || (fallback.length && fallback.at(-1).date > bars.at(-1).date)) bars = fallback;
  }
  const anchor = bars.at(-1);
  if (!anchor) throw forecastError(503, '예측에 사용할 확정 수정주가 일봉을 아직 수집하지 못했습니다.');
  const later = sessions.filter((session) => session.date > anchor.date);
  const missed = later.filter((session) => session.date <= latestExpected).length;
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
  if (date === null) return { ...result, nextDayModels: await availableNextDayModels() };
  const target = targets.find((item) => item.date === date);
  if (!target) {
    if (!sessions.some((session) => session.date === date) && date >= calendar.start && date <= calendar.end) {
      throw forecastError(422, '해당 날짜는 거래소 휴장일입니다. 거래일을 선택하세요.');
    }
    throw forecastError(422, '이미 마감됐거나 예측 범위를 벗어난 날짜입니다. 선택 가능한 거래일을 확인하세요.');
  }
  if (target.tradingDays === 1) {
    const architecture = method === 'selected' ? (await availableNextDayModels())[0] ?? 'cnn' : method;
    const prediction = nextDayForecast(result, target, bars, sessions, architecture, await loadNextDayModel(architecture));
    return { ...prediction, scenarioReturns: summarizeHorizon(bars, 1).returns };
  }
  if (method === 'cnn') throw forecastError(422, 'CNN은 기준일 바로 다음 거래일 예측에서 사용할 수 있습니다.');
  const index = target.tradingDays - 1;
  const pooled = model.globalPrior[index];
  const historical = model.priorBySymbol[key]?.[index] ?? symbolPrior(bars, target.tradingDays, pooled);
  let probabilityUp = historical;
  if (weight > 0) {
    const logit = gruLogits(model, featureWindow(bars, model.lookback))[index];
    probabilityUp = (1 - weight) * historical + weight * sigmoid(logit * model.scales[index] + model.offsets[index]);
  }
  history ??= await historicalBars(exchange, symbol);
  const pathHistory = history.filter((bar) => bar.date <= anchor.date);
  const historicalSample = summarizeHorizon(pathHistory, target.tradingDays);
  const estimates = estimateCandlePath(pathHistory, bars, target.tradingDays, probabilityUp, historicalSample);
  const recentSample = estimates ? null : summarizeHorizon(bars, target.tradingDays);
  const path = estimates ?? estimateCandlePath(bars, bars, target.tradingDays, probabilityUp, recentSample);
  const scenarioReturns = {
    up: historicalSample.returns.up ?? recentSample?.returns.up ?? null,
    down: historicalSample.returns.down ?? recentSample?.returns.down ?? null,
  };
  const projection = path ? targets.filter((item) => item.date <= date).map(({ date, tradingDays }) => {
    const returns = path[tradingDays - 1];
    return { date, estimatedReturn: returns.close, returns };
  }) : [];
  return { ...result, ...target, probabilityUp, probabilityDown: 1 - probabilityUp, scenarioReturns, projection };
}
