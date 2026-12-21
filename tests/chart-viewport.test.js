import test from 'node:test';
import assert from 'node:assert/strict';
import { chartWindow, dropFromVisibleHigh, gainFromVisibleLow, zoomChartWindow } from '../frontend/chart-viewport.js';

test('use the lowest wick and last close, ignoring lower indicator values', () => {
  assert.deepEqual(gainFromVisibleLow([
    { low: 80, close: 95, indicators: { bands: { lower: 50 }, sma: { 5: 40 } } },
    { low: 90, close: 100 },
  ]), { index: 0, low: 80, amount: 20, percent: 25 });
});

test('panning and zooming use only candles inside the viewport', () => {
  const candles = Array.from({ length: 24 }, (_, i) => ({ date: i, low: 100 + i, close: 103 + i }));
  const window = chartWindow(candles, 16, 18);
  const gain = ({ start, end }) => gainFromVisibleLow(candles.slice(start, end));
  assert.equal(gain(window).low, 103);
  assert.equal(gain(window).amount, 18);
  const zoom = zoomChartWindow(candles, window, true, 1);
  const zoomed = chartWindow(candles, zoom.count, zoom.endDate);
  assert.equal(gain(zoomed).low, 107);
  assert.equal(gain(zoomed).amount, 14);
  assert.equal(gain(chartWindow(candles, 12, null)).low, 112);
});

test('mark the last equal low and show a flat close as zero', () => {
  assert.deepEqual(gainFromVisibleLow([{ low: 25 }, { low: 25, close: 25 }]),
    { index: 1, low: 25, amount: 0, percent: 0 });
});

test('missing or inconsistent prices cannot produce invalid percentages', () => {
  for (const candles of [[], [{ low: 0, close: 2 }], [{ low: 4, close: 3 }], [{ low: 3, close: null }]]) {
    assert.equal(gainFromVisibleLow(candles), null);
  }
});

test('drawdown uses the highest visible wick and the visible closing price', () => {
  const candles = [
    { date: 1, high: 500, close: 490 },
    { date: 2, high: 200, close: 180, indicators: { bands: { upper: 310 }, sma: { 5: 300 } } },
    { date: 3, high: 190, close: 150 },
    { date: 4, high: 260, close: 250 },
  ];
  const { start, end } = chartWindow(candles, 2, 3);
  assert.deepEqual(dropFromVisibleHigh(candles.slice(start, end)),
    { index: 0, high: 200, amount: -50, percent: -25 });
});

test('select the most recent matching high with no decline at the high', () => {
  assert.deepEqual(dropFromVisibleHigh([{ high: 120 }, { high: 120, close: 120 }]),
    { index: 1, high: 120, amount: 0, percent: 0 });
});

test('skip invalid highs and missing closing prices', () => {
  for (const candles of [[], [{ high: 0, close: 0 }], [{ high: 1, close: 2 }], [{ high: 10 }]]) {
    assert.equal(dropFromVisibleHigh(candles), null);
  }
});
