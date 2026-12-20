import fundQuarters from './fund-quarters.json' with { type: 'json' };

export function priorQuarter(date) {
  const end = new Date(date + 'T00:00:00Z');
  const month = end.getUTCMonth();
  if (month % 3 !== 2 || new Date(Date.UTC(end.getUTCFullYear(), month + 1, 0)).getUTCDate() !== end.getUTCDate()) {
    throw new Error('분기 말 기준일이 아닙니다.');
  }
  return new Date(Date.UTC(end.getUTCFullYear(), month - 2, 0)).toISOString().slice(0, 10);
}

// Fund schedules use the same units for security values and net assets within each report.
// Monthly top-25 lists cannot establish an entry or a complete exit.
function fundPortfolio({ date, source, netAssets, equities }) {
  const holdings = equities.map(([ticker, name, shares, value]) => ({
    ticker, name, shares, weight: value * 100 / netAssets,
  }));
  return { date, source, holdings };
}

function summary({ date, source, additions = [] }) {
  return { date, sources: [source, ...additions] };
}

export function compareQuarters(before, after) {
  if (!before || !after || before.date !== priorQuarter(after.date)) return null;
  const byCusip = new Map();
  const byTicker = new Map();
  const unmatched = new Set(before.holdings);
  const changes = [];
  function add(old, current) {
    const { ticker, name } = current ?? old;
    const previousWeight = old?.weight ?? 0;
    const weight = current?.weight ?? 0;
    const delta = weight - previousWeight;
    if (old && current && Math.abs(delta) < 1e-10) return;
    const kind = !old ? 'added' : !current ? 'exited' : delta > 0 ? 'increased' : 'decreased';
    changes.push({ ticker, name, kind, previousWeight, weight, delta,
      previousShares: old?.shares ?? 0, shares: current?.shares ?? 0 });
  }
  for (const row of before.holdings) {
    if (row.cusip) byCusip.set(row.cusip, row);
    byTicker.set(row.ticker, row);
  }
  // Prefer security identifiers across symbol changes, then match continued listings
  // whose CUSIP changed after a corporate reorganization.
  const remaining = [];
  for (const row of after.holdings) {
    const old = byCusip.get(row.cusip);
    if (old && unmatched.delete(old)) add(old, row);
    else remaining.push(row);
  }
  for (const row of remaining) {
    const old = byTicker.get(row.ticker);
    add(unmatched.delete(old) ? old : null, row);
  }
  for (const row of unmatched) add(row, null);
  changes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return { before: summary(before), after: summary(after), changes };
}

export function withQuarterChanges(id, portfolio) {
  const { previousQuarter, ...current } = portfolio;
  const reports = fundQuarters[id];
  const comparison = reports
    ? compareQuarters(...reports.map(fundPortfolio))
    : compareQuarters(previousQuarter, current);
  return { ...current, comparison };
}
