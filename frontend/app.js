import { startForecastEvaluation } from './evaluation.js';

const byId = (id) => document.getElementById(id);
const search = byId('search');
const canvas = byId('chart');
const ctx = canvas.getContext('2d');
const state = {
  symbols: [], stock: null, interval: '1d', range: 66, volume: true,
  point: null, candles: [], candleRequest: null, refreshing: false, hasLoaded: false,
  indicators: { bands: true, rsi: true, macd: true },
};
const intervalLabels = { '5m': '5분봉', '30m': '30분봉', '1d': '1일봉', '1w': '1주봉', '1mo': '1개월봉' };
const pollIntervalMs = 15_000;
const stockKey = ({ exchange, symbol }) => `${exchange}:${symbol}`;
const indicatorNumber = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const forecast = { followsChart: true, roster: '', key: null, request: null, targets: null, chart: null };

function priceText(value, stock = state.stock) {
  if (value === null) return '—';
  const digits = stock.exchange === 'KRX' ? 0 : 2;
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function changeText(change) {
  if (change ===null) return '—';
  return `${change > 0 ? '+' : ''}${change.toFixed(2)}%`;
}

function changeClass(change) {
  return change === null || change === 0 ? '' : change < 0 ? 'negative' : 'positive';
}

function setIcon(element, stock) {
  element.textContent = (stock.exchange === 'KRX' ? stock.name : stock.symbol).slice(0, 2);
}

function makeSpan(className, value = '') {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = value;
  return span;
}

function searchStock() {
  const query = search.value.trim().toLocaleLowerCase();
  if (!query) return null;
  return state.symbols.find((stock) => [stock.symbol, stock.name].some((value) => value.toLocaleLowerCase() === query)) ??
    state.symbols.find((stock) => [stock.symbol, stock.name].some((value) => value.toLocaleLowerCase().includes(query)));
}

function updatePressed(id, key, selection) {
  for (const button of byId(id).querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset[key] === String(selection)));
  }
}

function renderStock() {
  const { stock } = state;
  byId('stock-name').textContent = stock?.name ?? '종목 선택';
  byId('stock-meta').textContent = stock ? `${stock.symbol}  ·  ${stock.exchange}` : '';
  byId('quote').title = '최근 일봉 종가와 직전 일봉 대비 등락률';
  if (stock) setIcon(byId('active-icon'), stock);
  else byId('active-icon').textContent = '—';
  byId('last-price').textContent = stock ? priceText(stock.price) : '';
  byId('currency').textContent = stock ? stock.exchange === 'KRX' ? 'KRW' : 'USD' : '';
  byId('change').textContent = stock ? changeText(stock.change) : '';
  byId('change').className = changeClass(stock?.change ?? null);
  syncForecastStocks();
}

function selectStock(stock) {
  if (!stock || (state.stock && stockKey(stock) === stockKey(state.stock))) return;
  state.stock = stock;
  renderStock();
  loadCandles(true);
}

function selectInterval(interval) {
  if (state.interval === interval) return;
  state.interval = interval;
  updatePressed('intervals', 'interval', interval);
  const daily = interval === '1d';
  const labels = { 22: '1개월', 66: '3개월', 132: '6개월' };
  for (const button of byId('ranges').querySelectorAll('button')) {
    button.textContent = daily ? labels[button.dataset.range] : `${button.dataset.range}봉`;
  }
  if (state.stock) loadCandles(true);
}

function showChartState(title, message = '') {
  const empty = state.candles.length === 0;
  canvas.hidden = empty;
  byId('ohlc').hidden = empty;
  byId('empty-chart').hidden = !empty;
  byId('chart-status').textContent = title;
  byId('chart-message').textContent = message;
  byId('volume-toggle').disabled = empty;
  for (const button of byId('indicator-controls').querySelectorAll('button')) button.disabled = empty;
  for (const button of byId('ranges').querySelectorAll('button')) button.disabled = empty;
  if (empty) {
    for (const id of ['bands-values', 'rsi-panel', 'macd-panel']) byId(id).hidden = true;
  }
  if (state.stock) canvas.setAttribute('aria-label', `${state.stock.name}의 ${intervalLabels[state.interval]} 캔들과 거래량 차트`);
  drawChart();
}

function setConnectionState(label, error = false) {
  byId('data-status-label').textContent = label;
  byId('data-status').dataset.error = String(error);
}

async function getJson(path, signal, options) {
  const response = await fetch(path, { signal, ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || '요청을 처리하지 못했습니다.');
  return body;
}

function forecastStatus(message, error = false) {
  const status = byId('forecast-status');
  status.hidden = !message;
  status.textContent = message;
  status.dataset.error = String(error);
}

function forecastUrl(key) {
  const stock = state.symbols.find((candidate) => stockKey(candidate) === key);
  return stock ? `/api/stocks/${encodeURIComponent(stock.exchange)}/${encodeURIComponent(stock.symbol)}/forecast` : null;
}

function syncForecastStocks() {
  const select = byId('forecast-stock');
  const roster = JSON.stringify(state.symbols.map(({ exchange, symbol, name }) => [exchange, symbol, name]));
  const prior = select.value;
  if (roster !== forecast.roster) {
    forecast.roster = roster;
    select.replaceChildren(...state.symbols.map((stock) => new Option(`${stock.symbol} · ${stock.name}`, stockKey(stock))));
    byId('stock-suggestions').replaceChildren(...state.symbols.map((stock) => new Option(stock.name, stock.symbol)));
  }
  const choice = !forecast.followsChart && state.symbols.some((stock) => stockKey(stock) === prior)
    ? prior : state.stock ? stockKey(state.stock) : '';
  select.value = choice;
  if (forecast.key !== choice) prepareForecast(choice);
}

async function prepareForecast(key) {
  forecast.key = key;
  forecast.targets = null;
  forecast.request?.abort();
  const input = byId('forecast-date');
  const previousDate = input.value;
  input.disabled = true;
  byId('forecast-submit').disabled = true;
  byId('forecast-result').hidden = true;
  const endpoint = forecastUrl(key);
  if (!endpoint) { forecastStatus('조회할 종목을 선택하세요.'); return; }

  const request = new AbortController();
  forecast.request = request;
  forecastStatus('선택 가능한 거래일을 불러오는 중입니다.');
  try {
    const { targets } = await getJson(endpoint, request.signal);
    if (forecast.request !== request) return;
    forecast.targets = targets;
    input.min = targets[0].date;
    input.max = targets.at(-1).date;
    input.value = targets.some(({ date }) => date === previousDate) ? previousDate : input.min;
    input.disabled = false;
    byId('forecast-submit').disabled = false;
    byId('forecast-range').textContent = `선택 범위 ${input.min} ~ ${input.max} · 거래소 현지 날짜`;
    forecastStatus('');
  } catch (error) {
    if (forecast.request === request && error.name !== 'AbortError') forecastStatus(error.message, true);
  } finally {
    if (forecast.request === request) forecast.request = null;
  }
}

async function submitForecast(event) {
  event.preventDefault();
  const endpoint = forecastUrl(forecast.key);
  if (!endpoint || !forecast.targets) return;
  const date = byId('forecast-date').value;
  const method = byId('forecast-gru').checked ? 'gru' : 'selected';
  forecast.request?.abort();
  const request = new AbortController();
  forecast.request = request;
  byId('forecast-submit').disabled = true;
  byId('forecast-result').hidden = true;
  forecastStatus('확률을 계산하는 중입니다.');
  try {
    const result = await getJson(`${endpoint}?${new URLSearchParams({ date, method })}`, request.signal, {
      method: 'POST', headers: { 'X-ChartReview-Action': 'record-forecast' },
    });
    refreshForecastEvaluation();
    if (forecast.request !== request) return;
    const up = Math.round(result.probabilityUp * 1000);
    byId('forecast-context').textContent = `${result.name} · ${result.date} · ${result.tradingDays}거래일 뒤`;
    byId('forecast-up').textContent = `${(up / 10).toFixed(1)}%`;
    byId('forecast-down').textContent = `${((1000 - up) / 10).toFixed(1)}%`;
    byId('forecast-bar').style.setProperty('--forecast-up', `${up / 10}%`);
    const digits = result.currency === 'KRW' ? 0 : 2;
    const close = result.anchorClose.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
    byId('forecast-anchor').textContent = `기준 ${result.anchorDate} 종가 ${close} ${result.currency} · 보합 제외`;
    const score = typeof result.model.test?.accuracy === 'number' ? ` · 과거 테스트 ${(result.model.test.accuracy * 100).toFixed(1)}%` : '';
    byId('forecast-method').textContent = `${result.model.method}${score}`;
    byId('forecast-result').hidden = false;
    selectStock(state.symbols.find((stock) => stockKey(stock) === forecast.key));
    renderForecastChart(result);
    forecastStatus(result.stale
      ? '표시된 이전 종가를 기준으로 계산한 예측을 저장했습니다.'
      : '예측을 저장했습니다. 목표일 일봉이 확정되면 실제 결과를 기록합니다.');
  } catch (error) {
    if (forecast.request === request && error.name !== 'AbortError') forecastStatus(error.message, true);
  } finally {
    if (forecast.request === request) {
      forecast.request = null;
      byId('forecast-submit').disabled = false;
    }
  }
}

async function loadCandles(reset = false) {
  const { stock, interval } = state;
  if (!stock || (!reset && state.candleRequest)) return;
  state.candleRequest?.abort();
  const request = new AbortController();
  state.candleRequest = request;
  if (reset) {
    state.candles = [];
    state.point = null;
    showChartState('차트를 불러오는 중');
  }
  try {
    const path = `/api/stocks/${encodeURIComponent(stock.exchange)}/${encodeURIComponent(stock.symbol)}/candles?interval=${interval}&indicators=1`;
    const { candles } = await getJson(path, request.signal);
    if (state.candleRequest !== request) return;
    state.candles = candles;
    showChartState(`${intervalLabels[interval]} 데이터가 없습니다`, '이 종목의 해당 봉이 MySQL에 저장되면 표시됩니다.');
    setConnectionState('MySQL 연결됨');
  } catch (error) {
    if (state.candleRequest !== request || error.name === 'AbortError') return;
    setConnectionState('데이터 갱신 실패', true);
    showChartState('차트를 불러오지 못했습니다', error.message);
  } finally {
    if (state.candleRequest === request) state.candleRequest = null;
  }
}

async function refreshDashboard() {
  if (state.refreshing) return;
  state.refreshing = true;
  try {
    const { stocks } = await getJson('/api/stocks');
    const currentKey = state.stock && stockKey(state.stock);
    const next = stocks.find((stock) => stockKey(stock) === currentKey) ??
      stocks.find((stock) => stock.exchange === 'NASDAQ' && stock.symbol === 'NVDA') ?? stocks[0] ?? null;
    const changed = next === null || currentKey !== stockKey(next);
    const listChanged = !state.hasLoaded || JSON.stringify(state.symbols) !== JSON.stringify(stocks);
    state.symbols = stocks;
    state.stock = next;
    state.hasLoaded = true;
    if (listChanged || changed) renderStock();
    if (next) await loadCandles(changed);
    else {
      state.candleRequest?.abort();
      state.candleRequest = null;
      state.candles = [];
      setConnectionState('MySQL 연결됨');
      showChartState('등록된 종목이 없습니다');
    }
  } catch (error) {
    setConnectionState(state.hasLoaded ? '데이터 갱신 실패' : 'MySQL 연결 실패', true);
    if (!state.hasLoaded) showChartState('종목을 불러오지 못했습니다', error.message);
  } finally {
    state.refreshing = false;
  }
}

function renderOhlc(candle) {
  const region = byId('ohlc');
  region.replaceChildren();
  const fields = [['시가', candle.open], ['고가', candle.high], ['저가', candle.low], ['종가', candle.close]];
  for (const [label, value] of fields) {
    const cell = makeSpan('', label);
    const amount = document.createElement('b');
    amount.textContent = priceText(value);
    cell.append(amount);
    region.append(cell);
  }
}

function drawLine(x1, y1, x2, y2, color, dash = [], context = ctx) {
  context.strokeStyle = color;
  context.setLineDash(dash);
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
  context.setLineDash([]);
}

function prepareCanvas(element) {
  const context = element.getContext('2d');
  const { width, height } = element.getBoundingClientRect();
  if (!context || !width || !height) return null;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  element.width = Math.round(width * ratio);
  element.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.font = '12px -apple-system, BlinkMacSystemFont, sans-serif';
  context.textBaseline = 'middle';
  return { context, width, height };
}

function renderForecastChart(result) {
  const { latest, history, projected } = result.chart ?? {};
  byId('forecast-figure').hidden = !latest;
  byId('forecast-chart-empty').hidden = Boolean(latest);
  forecast.chart = null;
  if (!latest) return;

  const korean = result.currency === 'KRW';
  const stock = { exchange: korean ? 'KRX' : 'NYSE' };
  const timeZone = korean ? 'Asia/Seoul' : 'America/New_York';
  const time = latest.time ? new Intl.DateTimeFormat('ko-KR', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(latest.time)) : '';
  const source = latest.interval === '5m' ? '최근 완료 5분봉' : '최근 확정 일봉';
  byId('forecast-latest').textContent = `최근 가격 ${priceText(latest.price, stock)} ${result.currency} · ${latest.date}${time ? ` ${time}` : ''} (${source})`;
  byId('forecast-path-key').hidden = projected.length === 0;
  byId('forecast-path-note').textContent = projected.length
    ? '점선은 과거 수익률과 상승·하락 확률을 결합한 참고 경로입니다.'
    : '이 기간의 상승·하락 사례가 부족해 예상 경로를 표시할 수 없습니다.';
  byId('forecast-chart').setAttribute('aria-label', projected.length
    ? `${result.name} 실제 가격 그래프. 최근 가격 ${priceText(latest.price, stock)} ${result.currency}에서 ${result.date}까지 점선 참고 경로.`
    : `${result.name} 실제 가격 그래프.`);
  forecast.chart = { actual: [...history, latest], projected, stock };
  drawForecastChart();
}

function drawForecastChart() {
  if (!forecast.chart) return;
  const drawing = prepareCanvas(byId('forecast-chart'));
  if (!drawing) return;
  const { context, width, height } = drawing;
  const { actual, projected, stock } = forecast.chart;
  const latest = actual.at(-1);
  const last = projected.at(-1) ?? latest;
  const values = [...actual, ...projected].map(({ price }) => price);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = Math.max((high - low) * 0.13, Math.abs(high) * 0.002, 0.01);
  const left = 4;
  const right = width - Math.min(66, Math.max(48, context.measureText(priceText(high + pad, stock)).width + 12));
  const top = 9;
  const bottom = height - 23;
  const pivot = projected.length ? left + (right - left) * Math.max(0.50, 0.77 - projected.length / 105) : right;
  const y = (price) => top + (high + pad - price) / (high - low + 2 * pad) * (bottom - top);
  if (projected.length) {
    context.fillStyle = '#eff3ff';
    context.fillRect(pivot, top, right - pivot, bottom - top);
  }
  for (let i = 0; i < 4; i++) {
    const level = high + pad - i * (high - low + 2 * pad) / 3;
    drawLine(left, y(level), right, y(level), '#e1e9f7', [], context);
    context.fillStyle = '#62718a';
    context.fillText(priceText(level, stock), right + 6, y(level));
  }
  if (projected.length) drawLine(pivot, top, pivot, bottom, '#b0bee3', [2, 3], context);

  const historyX = (i) => actual.length === 1 ? pivot : left + i * (pivot - left) / (actual.length - 1);
  drawSeries(context, actual.map(({ price }) => price), historyX, y, '#28479c');
  if (projected.length) {
    context.setLineDash([5, 4]);
    drawSeries(context, [latest, ...projected].map(({ price }) => price),
      (i) => pivot + i * (right - pivot) / projected.length, y, '#677ad9');
    context.setLineDash([]);
    context.beginPath();
    context.arc(right, y(last.price), 3, 0, Math.PI * 2);
    context.fillStyle = '#677ad9';
    context.fill();
  }
  context.beginPath();
  context.arc(pivot, y(latest.price), 4.5, 0, Math.PI * 2);
  context.fillStyle = '#28479c';
  context.fill();
  context.strokeStyle = '#fff';
  context.lineWidth = 1.5;
  context.stroke();
  context.lineWidth = 1;

  context.fillStyle = '#62718a';
  const shortDate = (date) => date.slice(5).replace('-', '/');
  context.fillText(shortDate(actual[0].date), left, bottom + 12);
  if (projected.length) {
    context.fillStyle = '#28479c';
    context.fillText('현재', pivot - context.measureText('현재').width / 2, bottom + 12);
  }
  const dateLabel = shortDate(last.date);
  context.fillText(dateLabel, right - context.measureText(dateLabel).width, bottom + 12);
}

function drawSeries(context, values, x, y, color) {
  context.strokeStyle = color;
  context.lineWidth = 1.5;
  context.beginPath();
  let connected = false;
  values.forEach((value, index) => {
    if (!Number.isFinite(value)) {
      connected = false;
      return;
    }
    const px = x(index);
    const py = y(value);
    if (connected) context.lineTo(px, py);
    else {
      context.moveTo(px, py);
      context.lineTo(px + 0.2, py);
      context.moveTo(px, py);
    }
    connected = true;
  });
  context.stroke();
  context.lineWidth = 1;
}

function drawBands(candles, x, y) {
  const points = candles.flatMap(({ indicators }, index) => indicators?.bands ? [{ ...indicators.bands, index }] : []);
  if (!points.length) return;
  ctx.beginPath();
  ctx.moveTo(x(points[0].index), y(points[0].upper));
  for (const point of points.slice(1)) ctx.lineTo(x(point.index), y(point.upper));
  for (const point of points.toReversed()) ctx.lineTo(x(point.index), y(point.lower));
  ctx.closePath();
  ctx.fillStyle = '#4c81ef17';
  ctx.fill();
  for (const field of ['upper', 'middle', 'lower']) {
    drawSeries(ctx, candles.map(({ indicators }) => indicators?.bands?.[field]), x, y,
      field === 'middle' ? '#4772db' : '#7899de');
  }
}

function showIndicatorValues(id, fields) {
  byId(id).replaceChildren(...fields.map(([label, value, series]) => {
    const element = makeSpan('indicator-value', `${label} ${Number.isFinite(value) ? indicatorNumber.format(value) : '—'}`);
    element.dataset.series = series;
    return element;
  }));
}

function drawIndicatorPane(name, candles, { x, left, right, candleWidth, hoverIndex }) {
  const rsi = name === 'rsi';
  const canvas = byId(`${name}-chart`);
  const panel = byId(`${name}-panel`);
  panel.hidden = !state.indicators[name];
  if (panel.hidden) return;

  const values = candles.map((candle) => candle.indicators?.[name]);
  const current = candles[hoverIndex ?? candles.length - 1].indicators;
  const hasValues = values.some(Number.isFinite);
  byId(`${name}-empty`).hidden = hasValues;
  canvas.hidden = !hasValues;
  showIndicatorValues(`${name}-values`, rsi ? [['RSI', current?.rsi, 'rsi']] : [
    ['MACD', current?.macd, 'macd'], ['시그널', current?.signal, 'signal'], ['히스토그램', current?.histogram, 'histogram'],
  ]);
  if (!hasValues) return;
  const drawing = prepareCanvas(canvas);
  if (!drawing) return;
  const { context, height } = drawing;
  const top = 11;
  const bottom = height - 12;
  const signal = candles.map((candle) => candle.indicators?.signal);
  const histogram = candles.map((candle) => candle.indicators?.histogram);
  const limit = rsi ? 100 : Math.max(0.01, ...[...values, ...signal, ...histogram].filter(Number.isFinite).map(Math.abs)) * 1.1;
  const min = rsi ? 0 : -limit;
  const y = (value) => top + (limit - value) / (limit - min) * (bottom - top);
  if (rsi) {
    context.fillStyle = '#edf3ff';
    context.fillRect(left, y(70), right - left, y(30) - y(70));
  }
  for (const value of rsi ? [70, 30] : [limit / 2, 0, -limit / 2]) {
    drawLine(left, y(value), right, y(value), value === 0 ? '#aebcd3' : '#d8e3f5', [3, 3], context);
    context.fillStyle = '#62718a';
    context.fillText(rsi || value === 0 ? String(value) : indicatorNumber.format(value), right + 7, y(value));
  }
  if (!rsi) histogram.forEach((value, index) => {
    if (!Number.isFinite(value)) return;
    context.fillStyle = value >= 0 ? '#8ccabc' : '#e9a4b4';
    context.fillRect(x(index) - candleWidth / 2, Math.min(y(value), y(0)), candleWidth, Math.max(1, Math.abs(y(value) - y(0))));
  });
  drawSeries(context, values, x, y, '#2357d5');
  if (!rsi) drawSeries(context, signal, x, y, '#bc6a1a');
  if (hoverIndex !== null) drawLine(x(hoverIndex), top, x(hoverIndex), bottom, '#8394b1', [4, 4], context);
}

function renderBandsLegend(candle) {
  const legend = byId('bands-values');
  legend.hidden = !state.indicators.bands;
  if (legend.hidden) return;
  const title = document.createElement('strong');
  title.textContent = '볼린저 밴드 20 · 2';
  legend.replaceChildren(title);
  const bands = candle.indicators?.bands;
  if (!bands) {
    legend.append(makeSpan('', '최소 20개 봉이 필요합니다.'));
    return;
  }
  for (const [label, value] of [['상단', bands.upper], ['중심', bands.middle], ['하단', bands.lower]]) {
    legend.append(makeSpan('', `${label} ${priceText(value)}`));
  }
}

function drawChart() {
  if (!state.candles.length || !ctx) return;
  const drawing = prepareCanvas(canvas);
  if (!drawing) return;
  const { width, height } = drawing;

  const { stock } = state;
  const candles = state.candles.slice(-state.range);
  const last = candles.at(-1);
  const koreanMarket = stock.exchange === 'KRX';
  const intraday = state.interval === '5m' || state.interval === '30m';
  const timeZone = koreanMarket ? 'Asia/Seoul' : 'America/New_York';
  const sessionDate = new Intl.DateTimeFormat('ko-KR', intraday
    ? { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { timeZone, month: 'numeric', day: 'numeric' });
  const hoverDate = new Intl.DateTimeFormat('ko-KR', {
    timeZone, month: 'numeric', day: 'numeric',
    ...(intraday ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}),
  });
  const left = 17;
  const right = width - (koreanMarket ? 74 : 63);
  const top = width < 420 ? 56 : 46;
  const bottom = height - 28;
  const priceBottom = state.volume ? bottom - 79 : bottom - 10;
  const step = Math.min(28, (right - left - 9) / candles.length);
  const candleWidth = Math.max(1, Math.min(11, step * 0.64));
  const firstX = right - step * candles.length - 5;
  const x = (index) => firstX + step * (index + 0.5);
  const low = Math.min(...candles.map((candle) => state.indicators.bands && candle.indicators?.bands
    ? Math.min(candle.low, candle.indicators.bands.lower) : candle.low));
  const high = Math.max(...candles.map((candle) => state.indicators.bands && candle.indicators?.bands
    ? Math.max(candle.high, candle.indicators.bands.upper) : candle.high));
  const pad = Math.max((high - low) * 0.10, Math.abs(high) * 0.002, koreanMarket ? 1 : 0.01);
  const y = (price) => top + (high + pad - price) / (high - low + pad * 2) * (priceBottom - top);
  const volumeMax = Math.max(1, ...candles.map((candle) => candle.volume));
  const axisColor = '#62718a';
  const gridColor = '#e8eef8';

  ctx.font = '12px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textBaseline = 'middle';
  for (let row = 0; row <= 5; row++) {
    const price = (high + pad) - row * (high - low + pad * 2) / 5;
    drawLine(left, y(price), right, y(price), gridColor);
    if (Math.abs(y(price) - y(last.close)) >= 17) {
      ctx.fillStyle = axisColor;
      ctx.fillText(priceText(price), right + 8, y(price));
    }
  }

  const ticks = Math.min(width < 490 ? 4 : 6, Math.ceil(candles.length * step / 55));
  for (let tick = 0; tick < ticks; tick++) {
    const index = Math.round(tick * (candles.length - 1) / ticks);
    const position = x(index);
    drawLine(position, top, position, bottom, gridColor);
    ctx.fillStyle = axisColor;
    const label = sessionDate.format(new Date(candles[index].date));
    ctx.fillText(label, Math.min(position + 2, right - ctx.measureText(label).width), bottom + 14);
  }
  drawLine(left, bottom, right, bottom, gridColor);
  drawLine(right, top, right, bottom, gridColor);
  if (state.volume) {
    ctx.fillStyle = axisColor;
    ctx.fillText('거래량', left, priceBottom + 16);
  }

  if (state.indicators.bands) drawBands(candles, x, y);

  candles.forEach((candle, index) => {
    const center = x(index);
    const rising = candle.close >= candle.open;
    const color = rising ? '#138b75' : '#cf5068';
    const bodyTop = Math.min(y(candle.open), y(candle.close));
    const bodyHeight = Math.max(1, Math.abs(y(candle.open) - y(candle.close)));
    drawLine(center, y(candle.high), center, y(candle.low), color);
    ctx.fillStyle = color;
    ctx.fillRect(center - candleWidth / 2, bodyTop, candleWidth, bodyHeight);
    if (state.volume) {
      const barHeight = candle.volume / volumeMax * 52;
      ctx.fillStyle = rising ? '#9bd2c7' : '#ebb3bf';
      ctx.fillRect(center - candleWidth / 2, bottom - barHeight, candleWidth, barHeight);
    }
  });

  drawLine(left, y(last.close), right, y(last.close), '#4576e4', [4, 4]);
  ctx.fillStyle = '#2156d9';
  ctx.fillRect(right, y(last.close) - 10, width - right, 20);
  ctx.fillStyle = '#fff';
  ctx.fillText(priceText(last.close), right + 8, y(last.close));

  let hoverIndex = null;
  if (state.point && state.point.x >= firstX && state.point.x < right &&
      (state.point.y === null || state.point.y >= top && state.point.y <= bottom)) {
    hoverIndex = Math.max(0, Math.min(candles.length - 1, Math.floor((state.point.x - firstX) / step)));
    drawLine(x(hoverIndex), top, x(hoverIndex), bottom, '#8394b1', [4, 4]);
    if (state.point.y !== null) drawLine(left, state.point.y, right, state.point.y, '#8394b1', [4, 4]);
    const dateLabel = hoverDate.format(new Date(candles[hoverIndex].date));
    const labelWidth = ctx.measureText(dateLabel).width + 12;
    const labelX = Math.max(left, Math.min(right - labelWidth, x(hoverIndex) - labelWidth / 2));
    ctx.fillStyle = '#213960';
    ctx.fillRect(labelX, bottom + 3, labelWidth, 22);
    ctx.fillStyle = '#fff';
    ctx.fillText(dateLabel, labelX + 6, bottom + 14);
  }
  const selected = hoverIndex === null ? last : candles[hoverIndex];
  renderOhlc(selected);
  renderBandsLegend(selected);
  const geometry = { x, left, right, candleWidth, hoverIndex };
  drawIndicatorPane('rsi', candles, geometry);
  drawIndicatorPane('macd', candles, geometry);
}

search.addEventListener('input', () => search.setCustomValidity(''));
byId('forecast-stock').addEventListener('change', (event) => {
  forecast.followsChart = false;
  prepareForecast(event.target.value);
});
for (const id of ['forecast-date', 'forecast-gru']) {
  byId(id).addEventListener('change', () => {
    if (!forecast.targets) return;
    forecast.request?.abort();
    forecast.request = null;
    byId('forecast-submit').disabled = false;
    byId('forecast-result').hidden = true;
    forecastStatus('');
  });
}
byId('forecast-form').addEventListener('submit', submitForecast);
byId('search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const found = searchStock();
  if (!found) {
    search.setCustomValidity('등록된 종목 코드 또는 이름을 입력하세요.');
    search.reportValidity();
    return;
  }
  forecast.followsChart = true;
  if (state.stock && stockKey(state.stock) === stockKey(found)) syncForecastStocks();
  else selectStock(found);
});
document.addEventListener('keydown', (event) => {
  if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey &&
      !event.target.closest('input, textarea, [contenteditable]')) {
    event.preventDefault();
    search.focus();
  }
});
byId('intervals').addEventListener('click', (event) => {
  const button = event.target.closest('[data-interval]');
  if (button) selectInterval(button.dataset.interval);
});
byId('ranges').addEventListener('click', (event) => {
  const button = event.target.closest('[data-range]');
  if (!button) return;
  state.range = Number(button.dataset.range);
  state.point = null;
  updatePressed('ranges', 'range', state.range);
  drawChart();
});
byId('volume-toggle').addEventListener('change', (event) => {
  state.volume = event.target.checked;
  drawChart();
});
byId('indicator-controls').addEventListener('click', (event) => {
  const button = event.target.closest('[data-indicator]');
  if (!button) return;
  const name = button.dataset.indicator;
  state.indicators[name] = !state.indicators[name];
  button.setAttribute('aria-pressed', String(state.indicators[name]));
  drawChart();
});
for (const plot of [canvas, byId('rsi-chart'), byId('macd-chart')]) {
  plot.addEventListener('pointermove', (event) => {
    const bounds = plot.getBoundingClientRect();
    state.point = { x: event.clientX - bounds.left, y: plot === canvas ? event.clientY - bounds.top : null };
    drawChart();
  });
  plot.addEventListener('pointerleave', () => {
    state.point = null;
    drawChart();
  });
}
new ResizeObserver(drawChart).observe(byId('chart-region'));
new ResizeObserver(drawForecastChart).observe(byId('forecast-chart'));
showChartState('종목 정보를 불러오는 중');
const refreshForecastEvaluation = startForecastEvaluation(getJson);
refreshDashboard();
setInterval(refreshDashboard, pollIntervalMs);
