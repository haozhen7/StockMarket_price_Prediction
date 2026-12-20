import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { filingHoldings, fundHoldings, latestReport, investorPortfolio } from '../backend/investor-portfolios.js';

test('a partial amendment cannot replace a full report', () => {
  const row = type => `<tr><td data-order="2026-09-30"><a href="/13f/000117266126005427-test">Q3</a></td>
    <td>1,005</td><td></td><td></td><td>${type}</td><td></td><td>000117266126005427</td></tr>`;
  assert.throws(() => latestReport(row('13F-HR/A')));
  const report = latestReport(row('13F-HR/A') + row('13F-HR'));
  assert.equal(report.count, 1005);
  assert.equal(report.date, '2026-09-30');
});

test('equity weights exclude option notionals and sort by disclosed value', () => {
  const entries = [
    ['A', 'First', 'COM', '001', 12, 1, 10, null, null],
    ['B', 'Second', 'COM', '002', 950, null, 30, null, 'put'],
    ['C', 'Third', 'COM', '003', 36, 4, 15, null, null],
  ];
  const data = filingHoldings({ count: 3 }, entries);
  assert.deepEqual(data.options, [{ ticker: 'B', option: 'put' }]);
  assert.deepEqual(data.holdings.map(h => h.weight), [75, 25]);
  assert.throws(() => filingHoldings({ count: 4 }, entries));
});

test('a partial fund list preserves the published percentage of net assets', () => {
  const rows = Array.from({ length: 25 }, (_, i) =>
    `<tr><td>${i + 1}</td><td>TEST</td><td>Name</td><td>2.00%</td><td>1,234</td></tr>`);
  const html = 'Top 25 Holdings Updated Nov 30, 2026 ';
  const data = fundHoldings('example', html + rows.join(''));
  assert.equal(data.date, '2026-11-30');
  assert.equal(data.holdings[0].shares, 1234);
  assert.equal(data.holdings.reduce((sum, h) => sum + h.weight, 0), 50);
  assert.throws(() => fundHoldings('example', html + rows[0]));
});

test('all seven pages have a dated, sourced snapshot and unknown names are rejected', async () => {
  const saved = JSON.parse(await readFile(new URL('../backend/investor-snapshot.json', import.meta.url)));
  for (const id of ['ackman', 'druckenmiller', 'wood', 'dalio', 'lynch', 'bogle', 'burry']) {
    const data = saved[id];
    assert.match(data.source, /^https:\/\/(13f.info|stockanalysis.com)\//);
    assert.match(data.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(data.holdings.length);
    const weight = data.holdings.reduce((sum, row) => sum + row.weight, 0);
    if (data.options) assert.ok(Math.abs(weight - 100) < 0.0001);
    else assert.ok(weight > 0 && weight < 100);
  }
  assert.equal(await investorPortfolio('unknown'), null);
});
