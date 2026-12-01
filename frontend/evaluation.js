const count = new Intl.NumberFormat('ko-KR');
const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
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
  const previous = byId('predictions-previous');
  const next = byId('predictions-next');
  const grouping = byId('backtest-group');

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
      showPredictions(result.records);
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
  grouping.addEventListener('change', () => { if (report) showBacktest(report, grouping.value); });
  byId('predictions-refresh').addEventListener('click', () => {
    refreshLive(true);
    loadBacktest();
  });
  setInterval(() => { if (!document.hidden) refreshLive(); }, 60_000);
  refreshLive();
  loadBacktest();
  return () => refreshLive(true);
}
