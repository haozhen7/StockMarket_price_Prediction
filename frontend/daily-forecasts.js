import { formatStockPrice, onStockCurrencyChange, stockDisplayCurrency } from './stock-currency.js';

const byId = (id) => document.getElementById(id);
const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 2 });
const change = new Intl.NumberFormat('ko-KR', { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 2 });
const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const directions = { UP: '상승', DOWN: '하락', FLAT: '보합' };

function rowFor(record, currency) {
  const row = document.createElement('tr');
  const price = (value) => Number.isFinite(value)
    ? `${formatStockPrice(value, currency)} ${stockDisplayCurrency(currency) === 'KRW' ? '원' : 'USD'}` : '—';
  const heading = document.createElement('th');
  heading.scope = 'row';
  heading.textContent = record.targetDate;
  row.append(heading);
  const { probabilityUp: up, actualDirection } = record;
  const predicted = up === null || up === 0.5 ? null : up > 0.5 ? 'UP' : 'DOWN';
  function cell(value, detail) {
    const item = row.insertCell();
    item.textContent = value;
    if (detail) {
      const caption = document.createElement('small');
      caption.textContent = detail;
      item.append(caption);
    }
    return item;
  }
  cell(record.anchorDate, record.issuedAt ? `기준 ${price(record.anchorClose)} · ${time.format(record.issuedAt)} KST 저장` : '');
  cell(up === null ? '—' : directions[predicted] ?? '방향 동률',
    up === null ? '' : `상승 ${percent.format(up)} / 하락 ${percent.format(1 - up)}`);
  cell(price(record.projectedClose));
  cell(actualDirection ? `${directions[actualDirection]} ${change.format(record.actualReturn)}` : '—');
  cell(price(record.actualClose), actualDirection ? `${time.format(record.settledAt)} KST 기록` : '');
  const verdict = actualDirection ? actualDirection === 'FLAT' || !predicted ? '판정 제외' : actualDirection === predicted ? '적중' : '빗나감'
    : record.status === 'issued' ? '실제 결과 대기' : record.status === 'insufficient_bars' ? '연속 일봉 부족' : '확정 일봉 미수신';
  const badge = document.createElement('span');
  badge.className = 'prediction-tag';
  badge.dataset.direction = verdict === '적중' ? 'UP' : verdict === '빗나감' ? 'DOWN' : '';
  badge.textContent = verdict;
  cell('').append(badge);
  return row;
}

export function startDailyForecastHistory(getJson) {
  const status = byId('daily-forecast-status');
  const table = byId('daily-forecast-table');
  const pages = byId('daily-forecast-pages');
  const newer = byId('daily-forecast-newer');
  const older = byId('daily-forecast-older');
  let current, request, nextBefore;
  let cursors = [];
  let records = [];

  function report(message, error = false) {
    status.hidden = !message;
    status.dataset.error = String(error);
    status.textContent = message;
  }

  function render() {
    const currency = current?.exchange === 'KRX' ? 'KRW' : 'USD';
    byId('daily-forecast-rows').replaceChildren(...records.map((record) => rowFor(record, currency)));
    table.hidden = !records.length;
    pages.hidden = !cursors.length && !nextBefore;
    newer.hidden = !cursors.length;
    older.hidden = !nextBefore;
  }

  async function load(page = cursors) {
    if (!current) return;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const before = page.at(-1);
    const url = `/api/stocks/${encodeURIComponent(current.exchange)}/${encodeURIComponent(current.symbol)}/daily-forecasts`;
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const result = await getJson(before ? `${url}?${new URLSearchParams({ before })}` : url, signal);
      if (controller !== request) return;
      cursors = page;
      nextBefore = result.nextBefore;
      records = result.records;
      render();
      report(records.length ? '' : '아직 자동 비교 기록이 없습니다. 거래일마다 종목별 예측을 순차적으로 저장합니다.');
    } catch {
      if (controller === request) report('날짜별 비교 기록을 불러오지 못했습니다. 잠시 뒤 다시 확인합니다.', true);
    } finally {
      if (controller === request) request = null;
    }
  }

  newer.addEventListener('click', () => load([]));
  older.addEventListener('click', () => { if (nextBefore) load([...cursors, nextBefore]); });
  const refresh = () => { if (!document.hidden && !request && !cursors.length) load(); };
  document.addEventListener('visibilitychange', refresh);
  setInterval(refresh, 60_000);
  onStockCurrencyChange(render);
  return (stock) => {
    if (current?.exchange === stock?.exchange && current?.symbol === stock?.symbol) return;
    request?.abort();
    request = null;
    current = stock;
    cursors = [];
    records = [];
    nextBefore = null;
    byId('daily-forecast-stock').textContent = stock ? `${stock.name} · ${stock.symbol}` : '';
    render();
    report(stock ? '날짜별 비교 기록을 불러오는 중입니다.' : '종목을 선택하세요.');
    load();
  };
}
