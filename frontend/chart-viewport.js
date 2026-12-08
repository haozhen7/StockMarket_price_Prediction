export const historyLimit = 1000;
export const minimumVisibleCandles = 12;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function chartWindow(candles, range, endDate) {
  const count = Math.min(range ?? candles.length, candles.length);
  const last = candles.at(-1);
  const boundary = endDate === null || !last || endDate >= last.date ? candles.length :
    candles.findLastIndex(({ date }) => date <= endDate) + 1;
  const end = Math.max(count, boundary);
  return { count, start: end - count, end };
}

export function chartEndDate(candles, count, end) {
  const boundary = clamp(end, count, candles.length);
  return boundary >= candles.length ? null : candles[boundary - 1].date;
}

export function zoomChartWindow(candles, visible, zoomIn, anchor) {
  const min = Math.min(minimumVisibleCandles, candles.length);
  const next = zoomIn ? Math.floor(visible.count * 0.75) : Math.ceil(visible.count / 0.75);
  const count = clamp(next, min, candles.length);
  if (count === visible.count) return null;
  const end = visible.end + Math.round((1 - clamp(anchor, 0, 1)) * (count - visible.count));
  return { count, endDate: chartEndDate(candles, count, end) };
}
