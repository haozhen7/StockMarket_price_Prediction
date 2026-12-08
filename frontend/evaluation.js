import { formatStockPrice, onStockCurrencyChange, stockDisplayCurrency } from './stock-currency.js';

const count = new Intl.NumberFormat('ko-KR');
const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signedReturn = new Intl.NumberFormat('ko-KR', {
  style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero',
});
const issuedTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const labels = { UP: '상승', DOWN: '하락', FLAT: '보합' };
const score = (value) => value === null ? '—' : percent.format(value);
const brier = (value) => value === null ? '—' : value.toFixed(4);
const byId = (id) => document.getElementById(id);

function writeStatus(id, text, error = false) {
  const element = byId(id);
  element.textContent = text;
  element.hidden = !text;
  element.dataset.error = String(error);
}

function row(heading, cells, detail) {
  const tr = document.createElement('tr');
  const th = document.createElement('th');
  th.scope = 'row';
  th.textContent = heading;
  if (detail) {
    const secondary = document.createElement('small');
    secondary.textContent = detail;
    th.append(secondary);
  }
  tr.append(th);
  for (const value of cells) tr.insertCell().append(value);
  return tr;
}

function methodName({ modelMethod, modelVersion, gruWeight }) {
  const weight = gruWeight > 0 && gruWeight < 1 ? ` · GRU ${percent.format(gruWeight)}` : '';
  return `${modelMethod}${weight} · ${modelVersion}`;
}

function renderBars(id, entries, maximum, format) {
  const rows = entries.map(({ label, value, tone, missing }) => {
    const item = document.createElement('li');
    const name = document.createElement('span');
    const amount = document.createElement('strong');
    const track = document.createElement('span');
    const fill = document.createElement('span');
    const available = Number.isFinite(value);
    name.textContent = label;
    amount.textContent = available ? format(value) : missing ?? '—';
    track.className = 'metric-track';
    track.setAttribute('aria-hidden', 'true');
    track.hidden = !available;
    fill.className = 'metric-fill';
    if (tone) fill.dataset.tone = tone;
    fill.style.setProperty('--bar-width', `${available && maximum > 0 ? 100 * value / maximum : 0}%`);
    track.append(fill);
    item.append(name, amount, track);
    return item;
  });
  byId(id).replaceChildren(...rows);
}

function showPriceComparison(record) {
  const { projectedTargetPrice, actualTargetClose, actualDirection, exchange } = record;
  const currency = exchange === 'KRX' ? 'KRW' : 'USD';
  const suffix = stockDisplayCurrency(currency) === 'KRW' ? '원' : ' USD';
  const format = (price) => `${formatStockPrice(price, currency)}${suffix}`;
  renderBars('prediction-price-bars', [
    { label: '예상 종가', value: projectedTargetPrice, missing: '저장된 가격 없음' },
    { label: '실제 종가', value: actualTargetClose, tone: 'secondary',
      missing: actualDirection ? '저장된 가격 없음' : '확정 대기' },
  ], Math.max(projectedTargetPrice ?? 0, actualTargetClose ?? 0), format);
}

function showNextDayTests(reports) {
  const plots = byId('next-day-test-plots');
  plots.hidden = !reports.length;
  if (!reports.length) {
    writeStatus('next-day-test-status', '다음 거래일 모델의 테스트 결과가 아직 없습니다.');
    return;
  }

  const first = reports[0];
  const sharedTest = reports.every((report) => ['sourceAsOf', 'testStart', 'testEnd', 'directionCount', 'priceCount',
    'baselineAccuracy', 'baselineCloseMae'].every((field) => report[field] === first[field]));
  const modelBars = (field, baselineField, baselineLabel) => {
    const entries = reports.flatMap((report) => {
      const label = report.architecture.toUpperCase();
      const model = { label, value: report[field], tone: report.architecture === 'gru' ? 'secondary' : undefined };
      return sharedTest ? [model] : [model, { label: `${label} 기준선`, value: report[baselineField], tone: 'baseline' }];
    });
    if (sharedTest) entries.push({ label: baselineLabel, value: first[baselineField], tone: 'baseline' });
    return entries;
  };
  const describe = ({ testStart, testEnd, directionCount, priceCount }) =>
    `${testStart} ~ ${testEnd} · 방향 ${count.format(directionCount)}건 · 종가 ${count.format(priceCount)}건`;
  const scope = sharedTest ? describe(first) : reports.map((report) => `${report.architecture.toUpperCase()} ${describe(report)}`).join(' / ');
  writeStatus('next-day-test-status', `${scope}. 기준선은 방향에서 항상 상승, 가격에서 기준일 종가를 사용합니다.`);
  renderBars('next-day-accuracy-bars', modelBars('accuracy', 'baselineAccuracy', '기준선 · 항상 상승'), 1, score);
  const errors = modelBars('closeMae', 'baselineCloseMae', '기준선 · 기준일 종가');
  renderBars('next-day-mae-bars', errors, Math.max(...errors.map(({ value }) => value)), (value) => `${decimal.format(value * 100)}%p`);
}

function showPredictions(records) {
  const rows = records.map((record) => {
    const tag = document.createElement('span');
    tag.className = 'prediction-tag';
    tag.dataset.direction = record.actualDirection ?? 'PENDING';
    tag.textContent = labels[record.actualDirection] ?? '대기';
    const up = Math.round(record.probabilityUp * 1000) / 1000;
    const actual = record.actualReturn === null ? '—' : signedReturn.format(record.actualReturn);
    return row(`${record.symbol} · ${record.name}`, [record.targetDate, tag, actual,
      percent.format(up), percent.format(1 - up), record.anchorDate, methodName(record)],
      `${issuedTime.format(new Date(record.issuedAt))} KST`);
  });
  byId('predictions-rows').replaceChildren(...rows);
  byId('predictions-table').hidden = rows.length === 0;
  writeStatus('predictions-status', rows.length ? '' : '저장된 예측이 없습니다. 상승·하락 확률을 조회하면 여기에 표시됩니다.');
}

function showSummary(summary) {
  const rows = summary.map((item) => {
    const mae = item.targetPriceMae === null ? '—' : `${item.targetPriceMae.toLocaleString('ko-KR', { maximumFractionDigits: 2 })} ${item.currency} · ${count.format(item.scoredPrices)}건`;
    return row(`${item.tradingDays}거래일`, [methodName(item),
      [item.predictions, item.pending, item.flat].map((n) => count.format(n)).join(' / '),
      count.format(item.scoredDirections), score(item.directionAccuracy), brier(item.brierScore), mae], item.currency);
  });
  byId('evaluation-rows').replaceChildren(...rows);
  byId('evaluation-table').hidden = rows.length === 0;
  const status = !rows.length ? '저장된 예측이 생기면 성능을 집계합니다.' :
    summary.some(({ scoredDirections }) => scoredDirections > 0) ? '' : '방향 성능을 계산할 상승·하락 확정 표본이 아직 없습니다.';
  writeStatus('evaluation-status', status);
}

function showBacktest(report, group) {
  const entries = group === 'overall' ? [{ label: '전체', ...report.overall }] : report[group].map((item) => ({
    ...item, label: item.tradingDays ? `${item.tradingDays}거래일` : item.year ??
      [item.key.split(':')[1], item.name].filter(Boolean).join(' · '),
  }));
  byId('backtest-rows').replaceChildren(...entries.map((item) => row(item.label, [count.format(item.count),
    score(item.historical.accuracy), score(item.gru.accuracy), brier(item.historical.brier), brier(item.gru.brier)])));
  byId('backtest-table').hidden = false;
  byId('backtest-view').hidden = false;
  writeStatus('backtest-status', `${report.testStart} ~ ${report.testEnd} · 학습에 사용하지 않은 최종 테스트 구간 · ${report.modelVersion}`);
}

export function startForecastEvaluation(getJson) {
  const cursors = [null];
  let page = 0;
  let nextBefore = null;
  let predictionsRequest;
  let summaryRequest;
  let report;
  let records = [];
  const previous = byId('predictions-previous');
  const next = byId('predictions-next');
  const grouping = byId('backtest-group');
  const priceRecord = byId('prediction-price-record');

  function updatePricePlot() {
    const selected = priceRecord.value;
    priceRecord.replaceChildren(...records.map(({ symbol, targetDate, modelMethod, issuedAt, id }) => new Option(
      `${symbol} · ${targetDate} · ${modelMethod} · ${issuedTime.format(new Date(issuedAt))}`, id,
    )));
    const record = records.find(({ id }) => id === selected) ??
      records.find(({ projectedTargetPrice, actualTargetClose }) => projectedTargetPrice !== null && actualTargetClose !== null) ?? records[0];
    byId('prediction-price-plot').hidden = !record;
    if (record) {
      priceRecord.value = record.id;
      showPriceComparison(record);
    }
  }

  async function loadPredictions(targetPage) {
    predictionsRequest?.abort();
    const request = new AbortController();
    predictionsRequest = request;
    const before = cursors[targetPage];
    const query = before ? `?${new URLSearchParams({ before })}` : '';
    try {
      const result = await getJson(`/api/forecast-predictions${query}`, request.signal);
      if (request !== predictionsRequest) return;
      page = targetPage;
      nextBefore = result.nextBefore;
      records = result.records;
      showPredictions(records);
      updatePricePlot();
      previous.disabled = page === 0;
      next.disabled = nextBefore === null;
      byId('predictions-page').textContent = `${page + 1} 페이지`;
      byId('predictions-pages').hidden = page === 0 && nextBefore === null;
    } catch (error) {
      if (request === predictionsRequest && error.name !== 'AbortError') writeStatus('predictions-status', '예측 기록을 불러오지 못했습니다.', true);
    } finally {
      if (request === predictionsRequest) predictionsRequest = null;
    }
  }

  async function loadSummary() {
    summaryRequest?.abort();
    const request = new AbortController();
    summaryRequest = request;
    try {
      const { summary } = await getJson('/api/forecast-evaluation', request.signal);
      if (request === summaryRequest) showSummary(summary);
    } catch (error) {
      if (request === summaryRequest && error.name !== 'AbortError') writeStatus('evaluation-status', '예측 성능을 불러오지 못했습니다.', true);
    } finally {
      if (request === summaryRequest) summaryRequest = null;
    }
  }

  async function loadBacktest() {
    try {
      ({ report } = await getJson('/api/forecast-backtest'));
      if (report) showBacktest(report, grouping.value);
      else {
        byId('backtest-table').hidden = true;
        byId('backtest-view').hidden = true;
        writeStatus('backtest-status', '현재 모델의 과거 검증 결과가 아직 준비되지 않았습니다.');
      }
    } catch {
      writeStatus('backtest-status', '과거 검증 결과를 불러오지 못했습니다.', true);
    }
  }

  async function loadNextDayTests() {
    try {
      const { reports } = await getJson('/api/forecast-next-day-evaluation');
      showNextDayTests(reports);
    } catch {
      writeStatus('next-day-test-status', '다음 거래일 모델의 테스트 결과를 불러오지 못했습니다.', true);
    }
  }

  function refreshLive(fromNewest = false) {
    loadPredictions(fromNewest ? 0 : page);
    loadSummary();
  }

  previous.addEventListener('click', () => { if (page > 0) loadPredictions(page - 1); });
  next.addEventListener('click', () => {
    if (!nextBefore) return;
    cursors[page + 1] = nextBefore;
    loadPredictions(page + 1);
  });
  function showSelectedPriceComparison() {
    const record = records.find(({ id }) => id === priceRecord.value);
    if (record) showPriceComparison(record);
  }
  priceRecord.addEventListener('change', showSelectedPriceComparison);
  onStockCurrencyChange(showSelectedPriceComparison);
  grouping.addEventListener('change', () => { if (report) showBacktest(report, grouping.value); });
  byId('predictions-refresh').addEventListener('click', () => {
    refreshLive(true);
    loadBacktest();
    loadNextDayTests();
  });
  setInterval(() => { if (!document.hidden) refreshLive(); }, 60_000);
  refreshLive();
  loadBacktest();
  loadNextDayTests();
  return () => refreshLive(true);
}
