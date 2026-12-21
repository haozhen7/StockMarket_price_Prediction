import test from 'node:test';
import assert from 'node:assert/strict';
import { portfolioStock, stockChartPath } from '../frontend/stock-search.js';

test('portfolio links resolve to canonical exchange and symbol links', () => {
  const stock = { exchange: 'NASDAQ', symbol: 'NTRA' };
  assert.equal(stockChartPath({ symbol: 'NTRA' }), '/chart?symbol=NTRA');
  assert.equal(stockChartPath(portfolioStock([{ exchange: 'NYSE', symbol: 'NTR' }, stock], 'NTRA')),
    '/chart?exchange=NASDAQ&symbol=NTRA');
});

test('match class punctuation without merging classes or unrelated ticker prefixes', () => {
  const b = { exchange: 'NYSE', symbol: 'BRK-B' };
  const results = [{ exchange: 'NYSE', symbol: 'BRK-A' }, b];
  assert.equal(portfolioStock(results, 'BRK.B'), b);
  assert.equal(portfolioStock(results, 'BRK'), null);
  assert.equal(portfolioStock(results, 'BRKB'), null);
});

test('reject missing, ambiguous and domestic-only results', () => {
  const results = ['KRX', 'NYSE', 'NASDAQ'].map(exchange => ({ exchange, symbol: 'ABC' }));
  assert.equal(portfolioStock(results, 'ABC'), null);
  assert.equal(portfolioStock(results.slice(0, 1), 'ABC'), null);
  assert.equal(portfolioStock([], 'ABC'), null);
});
