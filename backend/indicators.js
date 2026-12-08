export const indicatorSettings = {
  rsi: 14,
  macd: { fast: 12, slow: 26, signal: 9 },
  bands: { period: 20, deviations: 2 },
  sma: [5, 10, 20, 50, 100, 200],
};

function exponentialMovingAverage(values, period) {
  let total = 0;
  let samples = 0;
  let average = null;
  const alpha = 2 / (period + 1);
  return values.map((value) => {
    if (value === null) return null;
    if (samples < period) {
      total += value;
      if (++samples === period) average = total / period;
    } else {
      average += alpha * (value - average);
    }
    return average;
  });
}

function relativeStrength(closes, period) {
  let gain = 0;
  let loss = 0;
  return closes.map((close, index) => {
    if (index === 0) return null;
    const change = close - closes[index - 1];
    const up = Math.max(change, 0);
    const down = Math.max(-change, 0);
    if (index <= period) {
      gain += up / period;
      loss += down / period;
      if (index < period) return null;
    } else {
      gain += (up - gain) / period;
      loss += (down - loss) / period;
    }
    return gain + loss === 0 ? 50 : 100 * gain / (gain + loss);
  });
}

function simpleMovingAverage(closes, period) {
  let sum = 0;
  return closes.map((close, index) => {
    sum += close;
    if (index >= period) sum -= closes[index - period];
    return index >= period - 1 ? sum / period : null;
  });
}

// Prices must be finite and in chronological order for one symbol and interval.
export function calculateIndicators(closes, { includeSma = false } = {}) {
  const rsi = relativeStrength(closes, indicatorSettings.rsi);
  const { fast, slow, signal } = indicatorSettings.macd;
  const { period, deviations } = indicatorSettings.bands;
  const fastEma = exponentialMovingAverage(closes, fast);
  const slowEma = exponentialMovingAverage(closes, slow);
  const macd = slowEma.map((value, index) => value === null ? null : fastEma[index] - value);
  const signalLine = exponentialMovingAverage(macd, signal);
  const averages = includeSma ? indicatorSettings.sma.map((period) => [period, simpleMovingAverage(closes, period)]) : null;

  return closes.map((close, index) => {
    let bands = null;
    if (index >= period - 1) {
      const window = closes.slice(index - period + 1, index + 1);
      const middle = window.reduce((total, price) => total + price, 0) / period;
      const variance = window.reduce((total, price) => total + (price - middle) ** 2, 0) / period;
      const offset = deviations * Math.sqrt(variance);
      bands = { upper: middle + offset, middle, lower: middle - offset };
    }
    return {
      rsi: rsi[index],
      macd: macd[index],
      signal: signalLine[index],
      histogram: signalLine[index] === null ? null : macd[index] - signalLine[index],
      bands,
      ...(averages ? { sma: Object.fromEntries(averages.map(([period, values]) => [period, values[index]])) } : {}),
    };
  });
}
