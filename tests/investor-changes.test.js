import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { compareQuarters, priorQuarter, withQuarterChanges } from '../backend/investor-changes.js';
import { quarterlyReports, filingHoldings } from '../backend/investor-portfolios.js';

const row = (ticker, weight, shares, cusip) => ({ ticker, name: ticker, shares, weight, cusip });
const compare = (first, second) => compareQuarters(
  { date: '2025-12-31', holdings: first }, { date: '2026-03-31', holdings: second }
).changes;

test('quarter boundaries and missing statements do not create false exits', () => {
  assert.equal(priorQuarter('2026-03-31'), '2025-12-31');
  assert.equal(priorQuarter('2026-12-31'), '2026-09-30');
  assert.throws(() => priorQuarter('2026-10-31'));
  assert.equal(compareQuarters(null, { date: '2026-09-30' }), null);
  assert.equal(compareQuarters({ date: '2026-03-31' }, { date: '2026-09-30' }), null);
});

test('separate entries and exits from weight changes, including price-only changes', () => {
  const changes = compare(
    [row('A', 10, 2), row('B', 60, 8), row('C', 20, 3), row('D', 10, 4)],
    [row('A', 15, 2), row('B', 40, 12), row('E', 35, 7), row('D', 10, 4)]
  );
  assert.deepEqual(changes.map(r => [r.ticker, r.kind, r.delta]), [
    ['E', 'added', 35], ['B', 'decreased', -20], ['C', 'exited', -20], ['A', 'increased', 5],
  ]);
  assert.equal(changes[0].previousShares, 0);
  assert.equal(changes[2].shares, 0);
  assert.equal(changes[2].previousShares, 3);
});

test('security identifiers survive ticker changes and a continued ticker survives a CUSIP change', () => {
  const changes = compare([row('A', 60, 2, '1'), row('B', 40, 3, '2')],
    [row('X', 70, 2, '1'), row('B', 30, 3, '3')]);
  assert.deepEqual(changes.map(r => r.kind), ['increased', 'decreased']);
});

test('only apply new holdings to their own quarter and combine split entries by CUSIP', () => {
  const report = (date, type, suffix) => {
    const number = '00011726612600542' + suffix;
    return `<tr><td data-order="${date}"><a href="/13f/${number}-test">Report</a></td>
      <td>1</td><td></td><td></td><td>${type}</td><td></td><td>${number}</td></tr>`;
  };
  const [current, prior] = quarterlyReports(report('2026-09-30', '13F-HR', 7) +
    report('2026-06-30', 'NEW HOLDINGS', 6) + report('2026-06-30', '13F-HR', 5));
  assert.equal(current.additions.length, 0);
  assert.equal(prior.additions.length, 1);
  assert.equal(prior.additions[0].date, prior.date);
  const { holdings } = filingHoldings({ count: 2 }, [
    ['AA', 'Test', 'COM', '11', 10, 1, 3], ['AA', 'Test', 'COM', '11', 30, 3, 9],
  ]);
  assert.equal(holdings.length, 1);
  assert.equal(holdings[0].shares, 12);
  assert.equal(holdings[0].weight, 100);
});

test('every profile compares two dated full reports, including funds beyond their top 25', async () => {
  const saved = JSON.parse(await readFile(new URL('../backend/investor-snapshot.json', import.meta.url)));
  for (const [id, data] of Object.entries(saved)) {
    const { comparison: c } = withQuarterChanges(id, data);
    assert.equal(c.before.date, priorQuarter(c.after.date));
    assert.ok(c.changes.length);
    assert.ok(c.changes.every(r => Number.isFinite(r.delta)));
    assert.equal(new Set(c.changes.map(row => row.ticker)).size, c.changes.length);
    if (!data.options) assert.ok(c.changes.length > 25);
    if (id === 'ackman' && c.after.date === '2026-09-30') {
      assert.equal(c.before.sources.length, 2);
      assert.equal(c.changes.find(r => r.ticker === 'PS').kind, 'increased');
      assert.equal(c.changes.find(r => r.ticker === 'HTZ').kind, 'exited');
    }
  }
});
