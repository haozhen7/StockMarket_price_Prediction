import { chartEndDate, chartWindow, dropFromVisibleHigh, gainFromVisibleLow, historyLimit, minimumVisibleCandles, zoomChartWindow } from './chart-viewport.js';
import { drawSeries, prepareCanvas } from './chart-drawing.js';
import { startSectionHelp } from './section-help.js';
import { startForecastEvaluation } from './evaluation.js';
import { startDailyForecastHistory } from './daily-forecasts.js';
import { portfolioStock, startStockSearch, stockChartPath } from './stock-search.js';
import { setStockLogo } from './stock-logo.js';
import { formatStockPrice, onStockCurrencyChange, startStockCurrencySwitch, stockDisplayCurrency } from './stock-currency.js';
import { isFavorite, onFavoritesChange, setFavorite } from './favorites.js';
import { loadingWave } from './site-shell.js';

const byId = (id) => document.getElementById(id);
const search = byId('search');
const canvas = byId('chart');
const ctx = canvas.getContext('2d');
const chartWave = loadingWave();
byId('empty-chart').prepend(chartWave);
const state = {
  symbols: [], stock: null, interval: '1d', range: 66, viewEndDate: null, volume: true,
  point: null, candles: [], candleRequest: null, refreshing: false, hasLoaded: false,
  indicators: { sma: true, bands: true, rsi: true, macd: true },
};
let chartGeometry;
let chartDrag;
const smaLegend = byId('sma-legend');
const smaControls = [...smaLegend.querySelectorAll('button')].map((button) => ({
  button, period: Number(button.dataset.period),
  label: button.firstElementChild, value: button.lastElementChild,
}));
const chartTokens = ['muted', 'surface', 'blue', 'action', 'up', 'down', 'soft-blue',
  'chart-grid', 'chart-rule', 'chart-zero', 'chart-pointer', 'chart-tooltip', 'chart-actual', 'chart-divider',
  'chart-preview', 'chart-selected', 'chart-band-fill', 'chart-band-edge', 'chart-band-mid', 'chart-rise', 'chart-fall',
  'chart-volume-up', 'chart-volume-down', 'chart-signal', ...smaControls.map(({ period }) => `sma-${period}`),
];

function readChartColors() {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(chartTokens.map((token) => [token, style.getPropertyValue(`--${token}`).trim()]));
}

let colors = readChartColors();
const intervalLabels = { '5m': '5분봉', '30m': '30분봉', '1d': '1일봉', '1w': '1주봉', '1mo': '1개월봉' };
const pollIntervalMs = 15_000;
const stockKey = ({ exchange, symbol }) => `${exchange}:${symbol}`;
const locationParams = new URLSearchParams(location.search);
const linkedStock = { exchange: locationParams.get('exchange') ?? '', symbol: locationParams.get('symbol') ?? '' };
let openLinkedStock = (!linkedStock.exchange || /^[a-z0-9_-]{1,16}$/i.test(linkedStock.exchange)) && /^[a-z0-9._-]{1,32}$/i.test(linkedStock.symbol);
const indicatorNumber = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const forecast = { followsChart: true, roster: '', key: null, endpoint: null, request: null, targets: null, result: null, chart: null };
const dailyRanges = { 22: '1개월', 66: '3개월', 132: '6개월', 252: '1년', 756: '3년' };
const zoomInButton = byId('chart-zoom-in');
const zoomOutButton = byId('chart-zoom-out');
const latestButton = byId('chart-latest');

const stockCurrency = (stock) => stock.exchange === 'KRX' ? 'KRW' : 'USD';
const priceUnit = (currency) => stockDisplayCurrency(currency) === currency ? currency : '원';
const priceText = (value) => formatStockPrice(value, stockCurrency(state.stock));

function changeText(change) {
  if (change ===null) return '—';
  return `${change > 0 ? '+' : ''}${change.toFixed(2)}%`;
}

function changeClass(change) {
  return change === null || change === 0 ? '' : change < 0 ? 'negative' : 'positive';
}

function makeSpan(className, value = '') {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = value;
  return span;
}

function updatePressed(id, key, selection) {
  for (const button of byId(id).querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset[key] === String(selection)));
  }
}

function renderStock() {
  const { stock } = state;
  byId('stock-name').textContent = stock?.name ?? '종목 선택';
  byId('stock-meta').textContent = stock ? `${stock.symbol}  ·  ${stock.market ?? stock.exchange}` : '';
  byId('chart-source').textContent = stock?.tracked === false ? '토스증권 · 선택 시 시세 조회' : 'MySQL · 거래소 현지 시간';
  byId('quote').title = '최근 일봉 종가와 직전 일봉 대비 등락률';
  setStockLogo(byId('active-icon'), stock);
  renderStockQuote();
  renderFavorite();
  syncForecastStocks();
  setDailyForecastStock(stock);
}

function renderFavorite() {
  const button = byId('favorite-stock');
  const { stock } = state;
  const saved = stock && isFavorite(stock);
  button.hidden = !stock;
  button.setAttribute('aria-pressed', String(Boolean(saved)));
  button.title = saved ? '관심종목에서 삭제' : '관심종목에 저장';
  button.firstElementChild.textContent = saved ? '★' : '☆';
}

let favoriteToastTimer;
byId('favorite-stock').addEventListener('click', () => {
  if (!state.stock) return;
  const adding = !isFavorite(state.stock);
  setFavorite(state.stock, adding);
  const toast = byId('favorite-toast');
  toast.textContent = adding ? '관심종목에 추가되었습니다' : '관심종목에서 삭제되었습니다';
  clearTimeout(favoriteToastTimer);
  favoriteToastTimer = setTimeout(() => { toast.textContent = ''; }, 3000);
});
onFavoritesChange(renderFavorite);

function renderStockQuote() {
  const { stock } = state;
  byId('last-price').textContent = stock ? priceText(stock.price) : '';
  byId('currency').textContent = stock ? priceUnit(stockCurrency(stock)) : '';
  byId('change').textContent = stock ? changeText(stock.change) : '';
  byId('change').className = changeClass(stock?.change ?? null);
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
  for (const button of byId('ranges').querySelectorAll('button')) {
    const range = button.dataset.range;
    if (range !== 'all') button.textContent = daily ? dailyRanges[range] : `${range}봉`;
  }
  if (state.stock) loadCandles(true);
}

function showChartState(title, message = '', loading = false) {
  const empty = state.candles.length === 0;
  canvas.hidden = empty;
  byId('ohlc').hidden = empty;
  byId('empty-chart').hidden = !empty;
  chartWave.hidden = !loading;
  byId('chart-status').textContent = title;
  byId('chart-message').textContent = message;
  byId('volume-toggle').disabled = empty;
  for (const button of byId('indicator-controls').querySelectorAll('button')) button.disabled = empty;
  for (const button of byId('ranges').querySelectorAll('button')) button.disabled = empty;
  if (empty) {
    chartGeometry = null;
    for (const id of ['chart-high', 'chart-low']) {
      byId(id).hidden = true;
      byId(id + '-description').textContent = '';
    }
    zoomInButton.disabled = zoomOutButton.disabled = latestButton.disabled = true;
    byId('chart-window').textContent = '';
    for (const id of ['bands-values', 'rsi-panel', 'macd-panel', 'sma-legend']) byId(id).hidden = true;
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
  const stock = state.symbols.find((candidate) => stockKey(candidate) === key) ??
    (state.stock && stockKey(state.stock) === key ? state.stock : null);
  return stock ? `/api/stocks/${encodeURIComponent(stock.exchange)}/${encodeURIComponent(stock.symbol)}/forecast` : null;
}

function syncForecastStocks() {
  const select = byId('forecast-stock');
  const chartStock = state.stock;
  const chartKey = chartStock ? stockKey(chartStock) : '';
  const choices = chartStock && !state.symbols.some((stock) => stockKey(stock) === chartKey)
    ? [...state.symbols, chartStock] : state.symbols;
  const options = choices.map((stock) => [stockKey(stock), `${stock.symbol} · ${stock.name}`]);
  const roster = JSON.stringify(options);
  const prior = select.value;
  if (roster !== forecast.roster) {
    forecast.roster = roster;
    select.replaceChildren(new Option('종목 선택', ''), ...options.map(([key, label]) => new Option(label, key)));
  }
  const choice = !forecast.followsChart && options.some(([key]) => key === prior) ? prior : chartKey;
  const endpoint = forecastUrl(choice);
  select.value = choice;
  if (forecast.key !== choice || forecast.endpoint !== endpoint) prepareForecast(choice, endpoint);
}

function forecastHorizon(date = byId('forecast-date').value) {
  return forecast.targets?.find((target) => target.date === date)?.tradingDays;
}

function updateForecastModelOptions() {
  const horizon = forecastHorizon();
  byId('forecast-next-model-option').hidden = horizon !== 1 || !byId('forecast-next-model').options.length;
  byId('forecast-gru-option').hidden = !(horizon > 1);
}

async function prepareForecast(key, endpoint = forecastUrl(key)) {
  forecast.key = key;
  forecast.endpoint = endpoint;
  forecast.targets = null;
  forecast.request?.abort();
  forecast.request = null;
  const input = byId('forecast-date');
  const previousDate = input.value;
  input.disabled = true;
  byId('forecast-submit').disabled = true;
  byId('forecast-result').hidden = true;
  byId('forecast-range').textContent = '';
  updateForecastModelOptions();
  if (!endpoint) {
    input.value = '';
    forecastStatus('조회할 종목을 선택하세요.');
    return;
  }

  const request = new AbortController();
  forecast.request = request;
  forecastStatus('선택 가능한 거래일을 불러오는 중입니다.');
  try {
    const { targets, nextDayModels = [] } = await getJson(endpoint, request.signal);
    if (forecast.request !== request) return;
    forecast.targets = targets;
    input.min = targets[0].date;
    input.max = targets.at(-1).date;
    input.value = targets.some(({ date }) => date === previousDate) ? previousDate : input.min;
    input.disabled = false;
    const modelSelect = byId('forecast-next-model');
    const previousModel = modelSelect.value;
    modelSelect.replaceChildren(...nextDayModels.map((model) => new Option(model.toUpperCase(), model)));
    if (nextDayModels.includes(previousModel)) modelSelect.value = previousModel;
    updateForecastModelOptions();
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
  const { endpoint } = forecast;
  if (!endpoint || !forecast.targets) return;
  const date = byId('forecast-date').value;
  const method = forecastHorizon(date) === 1
    ? byId('forecast-next-model').value || 'selected'
    : byId('forecast-gru').checked ? 'gru' : 'selected';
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
    if (result.predictionId) refreshForecastEvaluation();
    if (forecast.request !== request) return;
    const up = Math.round(result.probabilityUp * 1000);
    byId('forecast-context').textContent = `${result.name} · ${result.date} · ${result.tradingDays}거래일 뒤`;
    byId('forecast-up').textContent = `${(up / 10).toFixed(1)}%`;
    byId('forecast-down').textContent = `${((1000 - up) / 10).toFixed(1)}%`;
    byId('forecast-bar').style.setProperty('--forecast-up', `${up / 10}%`);
    const score = typeof result.model.test?.accuracy === 'number' ? ` · 과거 테스트 ${(result.model.test.accuracy * 100).toFixed(1)}%` : '';
    const baseline = result.nextDay ? ` · 단순 기준선 ${(result.model.baseline.accuracy * 100).toFixed(1)}%` : '';
    byId('forecast-method').textContent = `${result.model.method}${score}${baseline}`;
    byId('forecast-result').hidden = false;
    selectStock(state.symbols.find((stock) => stockKey(stock) === forecast.key));
    renderForecastChart(result);
    forecastStatus(result.predictionId
      ? '예측을 저장했습니다. 목표일 일봉이 확정되면 실제 결과를 기록합니다.'
      : 'CNN 자동 예측과 실제 결과는 차트 아래 날짜별 비교에 쌓입니다.');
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
    state.viewEndDate = null;
    chartDrag = null;
    canvas.classList.remove('is-panning');
    showChartState('로딩 중', `${stock.name} ${intervalLabels[interval]} 차트를 불러오고 있습니다.`, true);
  }
  try {
    const limit = state.candles.length ? 132 : historyLimit;
    const path = `/api/stocks/${encodeURIComponent(stock.exchange)}/${encodeURIComponent(stock.symbol)}/candles?interval=${interval}&indicators=1&limit=${limit}`;
    const { candles } = await getJson(path, request.signal);
    if (state.candleRequest !== request) return;
    state.candles = limit === historyLimit || !candles.length ? candles :
      state.candles.filter(({ date }) => date < candles[0].date).concat(candles).slice(-historyLimit);
    if (stock.tracked === false && interval === '1d' && candles.length) {
      const price = candles.at(-1).close;
      const previous = candles.at(-2)?.close;
      state.stock = { ...stock, price, change: previous > 0 ? (price / previous - 1) * 100 : null };
      renderStock();
    }
    showChartState(`${intervalLabels[interval]} 데이터가 없습니다`, stock.tracked === false
      ? '토스증권에서 이 봉의 시세를 제공하면 표시됩니다.' : '이 종목의 해당 봉이 MySQL에 저장되면 표시됩니다.');
    if (stock.tracked !== false) setConnectionState('시세 연결됨');
  } catch (error) {
    if (state.candleRequest !== request || error.name === 'AbortError') return;
    if (stock.tracked !== false) setConnectionState('데이터 갱신 실패', true);
    showChartState('차트를 불러오지 못했습니다', error.message);
  } finally {
    if (state.candleRequest === request) state.candleRequest = null;
  }
}

function matchLinkedStock(stocks) {
  return linkedStock.exchange
    ? stocks.find(stock => stockKey(stock) === stockKey(linkedStock))
    : portfolioStock(stocks, linkedStock.symbol);
}

async function refreshDashboard() {
  if (state.refreshing) return;
  state.refreshing = true;
  try {
    const { stocks } = await getJson('/api/stocks');
    let initialStock;
    if (openLinkedStock && !state.stock) {
      initialStock = matchLinkedStock(stocks);
      if (!initialStock) {
        const { results } = await getJson(`/api/stocks/search?${new URLSearchParams({ q: linkedStock.symbol })}`);
        const found = matchLinkedStock(results);
        if (found) initialStock = { price: null, change: null, ...found };
      }
      if (!state.stock && initialStock) {
        search.value = initialStock.symbol;
        if (!linkedStock.exchange) history.replaceState(null, '', stockChartPath(initialStock) + location.hash);
      }
    }
    if (initialStock || state.stock) openLinkedStock = false;
    const currentKey = state.stock && stockKey(state.stock);
    const next = openLinkedStock ? null :
      stocks.find((stock) => stockKey(stock) === currentKey) ?? (state.stock?.tracked === false ? state.stock : null) ??
      initialStock ?? stocks.find((stock) => stock.exchange === 'NASDAQ' && stock.symbol === 'NVDA') ?? stocks[0] ?? null;
    const changed = next === null || currentKey !== stockKey(next);
    const listChanged = !state.hasLoaded || JSON.stringify(state.symbols) !== JSON.stringify(stocks);
    state.symbols = stocks;
    state.stock = next;
    state.hasLoaded = true;
    if (listChanged || changed) renderStock();
    if (next) {
      if (changed || next.tracked !== false) await loadCandles(changed);
      else setConnectionState('시세 연결됨');
    }
    else {
      state.candleRequest?.abort();
      state.candleRequest = null;
      state.candles = [];
      setConnectionState('시세 연결됨');
      if (openLinkedStock) {
        showChartState(`${linkedStock.symbol} 차트를 찾을 수 없습니다`, '상단 검색창에서 종목명이나 현재 티커를 검색해 주세요.');
      } else showChartState('등록된 종목이 없습니다');
    }
  } catch (error) {
    setConnectionState(state.hasLoaded ? '데이터 갱신 실패' : '시세 연결 실패', true);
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

function renderForecastChart(result) {
  const { latest, history, candles = [] } = result.chart ?? {};
  forecast.result = result;
  forecast.chart = latest ? { actual: [...history, latest], candles, currency: result.currency } : null;
  byId('forecast-figure').hidden = !latest;
  byId('forecast-chart-empty').hidden = Boolean(latest);
  if (!latest) {
    renderForecastPrices();
    return;
  }
  byId('forecast-chart-title').textContent = result.nextDay ? '다음 거래일 예상 일봉' : '목표일까지의 예상 일봉';
  byId('forecast-path-key').hidden = !candles.length;
  byId('forecast-candle-picker').hidden = candles.length < 2;
  byId('forecast-path-note').textContent = result.nextDay
    ? `최근 ${result.nextDay.lookback}거래일 일간 변동성 ${(result.nextDay.volatility * 100).toFixed(2)}%. 몸통은 예상 시가·종가, 꼬리는 예상 고가·저가입니다.`
    : candles.length
    ? '최근 7거래일과 비슷했던 과거 구간을 이용한 참고 시나리오입니다. 각 일봉의 몸통은 예상 시가·종가, 꼬리는 예상 고가·저가입니다.'
    : '비교할 과거 사례가 부족해 예상 일봉을 표시할 수 없습니다.';
  byId('forecast-chart').setAttribute('aria-label', candles.length
    ? `${result.name} 실제 종가와 ${result.date}까지의 예상 일봉 ${candles.length}개.`
    : `${result.name} 실제 종가 그래프.`);
  const picker = byId('forecast-candle-date');
  picker.replaceChildren(...candles.map(({ date }) => new Option(date, date)));
  picker.selectedIndex = candles.length - 1;
  renderForecastPrices();
}

function renderForecastPrices() {
  const { anchorDate, anchorClose, currency, scenarioPrices } = forecast.result;
  const close = formatStockPrice(anchorClose, currency);
  byId('forecast-anchor').textContent = `기준 ${anchorDate} 수정종가 ${close} ${priceUnit(currency)} · 보합 제외`;
  for (const direction of ['up', 'down']) {
    const price = scenarioPrices?.[direction];
    byId(`forecast-${direction}-price`).textContent = Number.isFinite(price)
      ? `${formatStockPrice(price, currency)} ${priceUnit(currency)}` : '표본 부족';
  }
  if (!forecast.chart) return;
  const latest = forecast.chart.actual.at(-1);
  byId('forecast-latest').textContent = `기준 ${forecast.result.chart.adjusted ? '수정종가' : '종가'} ${formatStockPrice(latest.price, currency)} ${priceUnit(currency)} · ${latest.date}`;
  showForecastCandle();
}

function showForecastCandle() {
  if (!forecast.chart) return;
  const { candles, currency } = forecast.chart;
  const candle = candles[byId('forecast-candle-date').selectedIndex];
  byId('forecast-candle-values').hidden = !candle;
  if (candle) {
    for (const field of ['open', 'high', 'low', 'close']) {
      byId(`forecast-candle-${field}`).textContent = `${formatStockPrice(candle[field], currency)} ${priceUnit(currency)}`;
    }
  }
  drawForecastChart();
}

function drawForecastChart() {
  if (!forecast.chart) return;
  const drawing = prepareCanvas(byId('forecast-chart'));
  if (!drawing) return;
  const { context, width, height } = drawing;
  const { actual, candles, currency } = forecast.chart;
  const selected = byId('forecast-candle-date').selectedIndex;
  const latest = actual.at(-1);
  const last = candles.at(-1) ?? latest;
  const hasForecast = candles.length > 0;
  const values = [...actual.map(({ price }) => price), ...candles.flatMap(({ low, high }) => [low, high])];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = Math.max((high - low) * 0.13, Math.abs(high) * 0.002, 0.01);
  const left = 4;
  const right = width - Math.min(width / 3, Math.max(48, context.measureText(formatStockPrice(high + pad, currency)).width + 12));
  const top = 9;
  const bottom = height - 23;
  const pivot = hasForecast ? left + (right - left) * Math.max(0.29, 0.77 - candles.length / 65) : right;
  const slot = (right - pivot) / Math.max(1, candles.length);
  const bodyWidth = Math.min(10, Math.max(2, slot * 0.65));
  const y = (price) => top + (high + pad - price) / (high - low + 2 * pad) * (bottom - top);
  if (hasForecast) {
    context.fillStyle = colors['chart-preview'];
    context.fillRect(pivot, top, right - pivot, bottom - top);
    if (selected >= 0) {
      context.fillStyle = colors['chart-selected'];
      context.fillRect(pivot + selected * slot, top, slot, bottom - top);
    }
  }
  for (let i = 0; i < 4; i++) {
    const level = high + pad - i * (high - low + 2 * pad) / 3;
    drawLine(left, y(level), right, y(level), colors['chart-grid'], [], context);
    context.fillStyle = colors.muted;
    context.fillText(formatStockPrice(level, currency), right + 6, y(level));
  }
  if (hasForecast) drawLine(pivot, top, pivot, bottom, colors['chart-divider'], [2, 3], context);

  const historyX = (i) => actual.length === 1 ? pivot : left + i * (pivot - left) / (actual.length - 1);
  drawSeries(context, actual.map(({ price }) => price), historyX, y, colors['chart-actual']);
  candles.forEach((candle, index) => {
    const candleX = pivot + (index + 0.5) * slot;
    const color = candle.close >= candle.open ? colors.up : colors.down;
    drawLine(candleX, y(candle.high), candleX, y(candle.low), color, [], context);
    context.fillStyle = color;
    const opened = y(candle.open), closed = y(candle.close);
    context.fillRect(candleX - bodyWidth / 2, Math.min(opened, closed), bodyWidth, Math.max(1, Math.abs(closed - opened)));
  });
  context.beginPath();
  context.arc(pivot, y(latest.price), 4.5, 0, Math.PI * 2);
  context.fillStyle = colors['chart-actual'];
  context.fill();
  context.strokeStyle = colors.surface;
  context.lineWidth = 1.5;
  context.stroke();
  context.lineWidth = 1;

  context.fillStyle = colors.muted;
  const shortDate = (date) => date.slice(5).replace('-', '/');
  context.fillText(shortDate(actual[0].date), left, bottom + 12);
  if (hasForecast) {
    context.fillStyle = colors['chart-actual'];
    const label = '기준';
    context.fillText(label, pivot - context.measureText(label).width / 2, bottom + 12);
  }
  if (hasForecast || actual.length > 1) {
    const dateLabel = shortDate(last.date);
    const dateWidth = context.measureText(dateLabel).width;
    context.fillText(dateLabel, right - dateWidth, bottom + 12);
  }
}

function drawBands(candles, x, y) {
  const points = candles.flatMap(({ indicators }, index) => indicators?.bands ? [{ ...indicators.bands, index }] : []);
  if (!points.length) return;
  ctx.beginPath();
  ctx.moveTo(x(points[0].index), y(points[0].upper));
  for (const point of points.slice(1)) ctx.lineTo(x(point.index), y(point.upper));
  for (const point of points.toReversed()) ctx.lineTo(x(point.index), y(point.lower));
  ctx.closePath();
  ctx.fillStyle = colors['chart-band-fill'];
  ctx.fill();
  for (const field of ['upper', 'middle', 'lower']) {
    drawSeries(ctx, candles.map(({ indicators }) => indicators?.bands?.[field]), x, y,
      field === 'middle' ? colors['chart-band-mid'] : colors['chart-band-edge']);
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
    context.fillStyle = colors['soft-blue'];
    context.fillRect(left, y(70), right - left, y(30) - y(70));
  }
  for (const value of rsi ? [70, 30] : [limit / 2, 0, -limit / 2]) {
    drawLine(left, y(value), right, y(value), value === 0 ? colors['chart-zero'] : colors['chart-rule'], [3, 3], context);
    context.fillStyle = colors.muted;
    context.fillText(rsi || value === 0 ? String(value) : indicatorNumber.format(value), right + 7, y(value));
  }
  if (!rsi) histogram.forEach((value, index) => {
    if (!Number.isFinite(value)) return;
    context.fillStyle = value >= 0 ? colors['chart-volume-up'] : colors['chart-volume-down'];
    context.fillRect(x(index) - candleWidth / 2, Math.min(y(value), y(0)), candleWidth, Math.max(1, Math.abs(y(value) - y(0))));
  });
  drawSeries(context, values, x, y, colors.blue);
  if (!rsi) drawSeries(context, signal, x, y, colors['chart-signal']);
  if (hoverIndex !== null) drawLine(x(hoverIndex), top, x(hoverIndex), bottom, colors['chart-pointer'], [4, 4], context);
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

function renderSmaLegend(last, selected) {
  smaLegend.hidden = !state.indicators.sma;
  if (smaLegend.hidden) return;
  let hasMissing = false;
  for (const { button, period, label, value } of smaControls) {
    const amount = selected.indicators?.sma?.[period];
    const available = Number.isFinite(amount);
    label.textContent = `${period}${state.interval === '1d' ? '일' : '봉'}`;
    value.textContent = available ? priceText(amount) : '—';
    button.disabled = !Number.isFinite(last.indicators?.sma?.[period]);
    hasMissing ||= !available;
  }
  byId('sma-empty').hidden = !hasMissing;
}

function renderChartNavigation(visible, candles, date) {
  const total = state.candles.length;
  zoomInButton.disabled = visible.count <= minimumVisibleCandles;
  zoomOutButton.disabled = visible.count >= total;
  latestButton.disabled = visible.end === total;
  const first = date.format(new Date(candles[0].date));
  const last = date.format(new Date(candles.at(-1).date));
  const window = byId('chart-window');
  const label = `${first} ~ ${last} · ${visible.count.toLocaleString('ko-KR')}/${total.toLocaleString('ko-KR')}봉`;
  if (window.textContent !== label) window.textContent = label;
}

function zoomChart(zoomIn, anchor = state.viewEndDate === null ? 1 : 0.5) {
  if (!state.candles.length) return;
  const visible = chartWindow(state.candles, state.range, state.viewEndDate);
  const zoom = zoomChartWindow(state.candles, visible, zoomIn, anchor);
  if (!zoom) return;
  state.range = zoom.count === state.candles.length ? null : zoom.count;
  state.viewEndDate = zoom.endDate;
  state.point = null;
  updatePressed('ranges', 'range', state.range ?? 'all');
  drawChart();
}

function moveChart(visible, end) {
  const endDate = chartEndDate(state.candles, visible.count, end);
  if (endDate === state.viewEndDate && !state.point) return;
  state.viewEndDate = endDate;
  state.point = null;
  drawChart();
}

function drawExtreme(field, point, x, y, right, edge, dateLabel) {
  const high = field === 'high';
  const id = 'chart-' + field;
  const label = byId(id);
  const description = byId(id + '-description');
  label.hidden = !point;
  if (!point) {
    description.textContent = '';
    return;
  }
  const px = x(point.index);
  const py = y(point[field]);
  const compact = right < 420;
  label.classList.toggle('compact', compact);
  const labelTop = high ? edge - (compact ? 44 : 26) : edge + 3;
  const color = high ? colors.down : colors.blue;
  drawLine(px, py, px, high ? edge - 2 : labelTop, color, [2, 2]);
  ctx.beginPath();
  ctx.arc(px, py, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = colors.surface;
  ctx.stroke();

  const won = stockDisplayCurrency(stockCurrency(state.stock)) === 'KRW';
  const money = value => won ? priceText(value) + '원' : '$' + priceText(value);
  const sign = point.amount === 0 ? '' : high ? '−' : '+';
  const price = (high ? '고점 ' : '저점 ') + money(point[field]);
  const change = `${sign}${money(Math.abs(point.amount))} (${sign}${Math.abs(point.percent).toFixed(2)}%)`;
  const detail = `${dateLabel} ${price}, 화면의 마지막 봉 종가까지 ${change}`;
  if (description.textContent !== detail) {
    byId(id + '-date').textContent = dateLabel;
    byId(id + '-price').textContent = price;
    byId(high ? 'chart-high-drop' : 'chart-low-gain').textContent = change;
    description.textContent = detail;
  }
  label.style.top = labelTop + 'px';
  label.style.setProperty('--extreme-x', px + 'px');
  label.style.setProperty('--plot-width', right + 'px');
}

function drawChart() {
  if (!state.candles.length || !ctx) return;
  const drawing = prepareCanvas(canvas);
  if (!drawing) return;
  const { width, height } = drawing;

  const { stock } = state;
  const visible = chartWindow(state.candles, state.range, state.viewEndDate);
  const candles = state.candles.slice(visible.start, visible.end);
  const last = candles.at(-1);
  const koreanMarket = stock.exchange === 'KRX';
  const intraday = state.interval === '5m' || state.interval === '30m';
  const timeZone = koreanMarket ? 'Asia/Seoul' : 'America/New_York';
  const span = Date.parse(last.date) - Date.parse(candles[0].date);
  const fullDate = new Intl.DateTimeFormat('ko-KR', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric',
    ...(intraday ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}),
  });
  const multiYear = span > 366 * 86_400_000;
  const sessionDate = new Intl.DateTimeFormat('ko-KR', intraday && span < 2 * 86_400_000
    ? { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { timeZone, ...(multiYear ? { year: '2-digit', month: 'numeric' } : { month: 'numeric', day: 'numeric' }) });
  const hoverDate = new Intl.DateTimeFormat('ko-KR', {
    timeZone, month: 'numeric', day: 'numeric',
    ...(intraday ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : { year: 'numeric' }),
  });
  const left = 17;
  const right = width - (stockDisplayCurrency(stockCurrency(state.stock)) === 'KRW' ? 74 : 63);
  const drop = dropFromVisibleHigh(candles);
  const labelSpace = right < 420 ? 44 : 26;
  const top = (width < 420 ? 56 : 46) + (drop ? labelSpace : 0);
  const bottom = height - 28;
  const priceBottom = state.volume ? bottom - 79 : bottom - 10;
  const gain = gainFromVisibleLow(candles);
  const plotBottom = priceBottom - (gain ? labelSpace : 0);
  const step = Math.min(28, (right - left - 9) / candles.length);
  const candleWidth = Math.max(0.4, Math.min(11, step * 0.64));
  const firstX = right - step * candles.length - 5;
  chartGeometry = { step, firstX, visible };
  renderChartNavigation(visible, candles, fullDate);
  const x = (index) => firstX + step * (index + 0.5);
  const averages = state.indicators.sma ? smaControls.filter(({ button }) => button.getAttribute('aria-pressed') === 'true')
    .map(({ period }) => ({ color: colors[`sma-${period}`], values: candles.map(({ indicators }) => indicators?.sma?.[period]) })) : [];
  const averagePrices = averages.flatMap(({ values }) => values.filter(Number.isFinite));
  const bandPrices = state.indicators.bands ? candles.flatMap(({ indicators }) =>
    indicators?.bands ? [indicators.bands.lower, indicators.bands.upper] : []) : [];
  const low = Math.min(...candles.map(({ low }) => low), ...bandPrices, ...averagePrices);
  const high = Math.max(...candles.map(({ high }) => high), ...bandPrices, ...averagePrices);
  const pad = Math.max((high - low) * 0.10, Math.abs(high) * 0.002, koreanMarket ? 1 : 0.01);
  const y = (price) => top + (high + pad - price) / (high - low + pad * 2) * (plotBottom - top);
  const volumeMax = Math.max(1, ...candles.map((candle) => candle.volume));
  const axisColor = colors.muted;
  const gridColor = colors['chart-grid'];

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
    const color = rising ? colors['chart-rise'] : colors['chart-fall'];
    const bodyTop = Math.min(y(candle.open), y(candle.close));
    const bodyHeight = Math.max(1, Math.abs(y(candle.open) - y(candle.close)));
    drawLine(center, y(candle.high), center, y(candle.low), color);
    ctx.fillStyle = color;
    ctx.fillRect(center - candleWidth / 2, bodyTop, candleWidth, bodyHeight);
    if (state.volume) {
      const barHeight = candle.volume / volumeMax * 52;
      ctx.fillStyle = rising ? colors['chart-volume-up'] : colors['chart-volume-down'];
      ctx.fillRect(center - candleWidth / 2, bottom - barHeight, candleWidth, barHeight);
    }
  });

  for (const { color, values } of averages.toReversed()) drawSeries(ctx, values, x, y, color, 1.65);

  drawLine(left, y(last.close), right, y(last.close), colors.blue, [4, 4]);
  ctx.fillStyle = colors.action;
  ctx.fillRect(right, y(last.close) - 10, width - right, 20);
  ctx.fillStyle = '#fff';
  ctx.fillText(priceText(last.close), right + 8, y(last.close));
  drawExtreme('high', drop, x, y, right, top, drop && fullDate.format(new Date(candles[drop.index].date)));
  drawExtreme('low', gain, x, y, right, plotBottom, gain && fullDate.format(new Date(candles[gain.index].date)));

  let hoverIndex = null;
  if (state.point && state.point.x >= firstX && state.point.x < right &&
      (state.point.y === null || state.point.y >= top && state.point.y <= bottom)) {
    hoverIndex = Math.max(0, Math.min(candles.length - 1, Math.floor((state.point.x - firstX) / step)));
    drawLine(x(hoverIndex), top, x(hoverIndex), bottom, colors['chart-pointer'], [4, 4]);
    if (state.point.y !== null) drawLine(left, state.point.y, right, state.point.y, colors['chart-pointer'], [4, 4]);
    const dateLabel = hoverDate.format(new Date(candles[hoverIndex].date));
    const labelWidth = ctx.measureText(dateLabel).width + 12;
    const labelX = Math.max(left, Math.min(right - labelWidth, x(hoverIndex) - labelWidth / 2));
    ctx.fillStyle = colors['chart-tooltip'];
    ctx.fillRect(labelX, bottom + 3, labelWidth, 22);
    ctx.fillStyle = '#fff';
    ctx.fillText(dateLabel, labelX + 6, bottom + 14);
  }
  const selected = hoverIndex === null ? last : candles[hoverIndex];
  renderOhlc(selected);
  renderSmaLegend(last, selected);
  renderBandsLegend(selected);
  const geometry = { x, left, right, candleWidth, hoverIndex };
  drawIndicatorPane('rsi', candles, geometry);
  drawIndicatorPane('macd', candles, geometry);
}

byId('forecast-stock').addEventListener('change', (event) => {
  forecast.followsChart = false;
  prepareForecast(event.target.value);
});
for (const id of ['forecast-date', 'forecast-gru', 'forecast-next-model']) {
  byId(id).addEventListener('change', () => {
    if (!forecast.targets) return;
    updateForecastModelOptions();
    forecast.request?.abort();
    forecast.request = null;
    byId('forecast-submit').disabled = false;
    byId('forecast-result').hidden = true;
    forecastStatus('');
  });
}
byId('forecast-form').addEventListener('submit', submitForecast);
byId('forecast-candle-date').addEventListener('change', showForecastCandle);
startStockSearch(getJson, (found) => {
  openLinkedStock = false;
  const stock = state.symbols.find((candidate) => stockKey(candidate) === stockKey(found)) ?? { price: null, change: null, ...found };
  history.replaceState(null, '', `${stockChartPath(stock)}${location.hash}`);
  forecast.followsChart = true;
  if (state.stock && stockKey(state.stock) === stockKey(stock)) {
    syncForecastStocks();
    if (stock.tracked === false) loadCandles(true);
    return;
  }
  if (stock.tracked === false && state.interval !== '1d') {
    state.stock = null;
    selectInterval('1d');
  }
  selectStock(stock);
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
  state.range = button.dataset.range === 'all' ? null : Number(button.dataset.range);
  state.viewEndDate = null;
  state.point = null;
  updatePressed('ranges', 'range', button.dataset.range);
  drawChart();
});
zoomInButton.addEventListener('click', () => zoomChart(true));
zoomOutButton.addEventListener('click', () => zoomChart(false));
latestButton.addEventListener('click', () => {
  if (chartGeometry) moveChart(chartGeometry.visible, state.candles.length);
});
canvas.addEventListener('wheel', (event) => {
  if (!chartGeometry || (!event.ctrlKey && !event.metaKey) || !event.deltaY) return;
  event.preventDefault();
  const { firstX, step, visible } = chartGeometry;
  const x = event.clientX - canvas.getBoundingClientRect().left;
  zoomChart(event.deltaY < 0, (x - firstX) / (step * visible.count));
}, { passive: false });
canvas.addEventListener('keydown', (event) => {
  if (!chartGeometry) return;
  const { visible } = chartGeometry;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    const distance = Math.max(1, Math.round(visible.count / 10));
    moveChart(visible, visible.end + (event.key === 'ArrowLeft' ? -distance : distance));
  }
  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault();
    moveChart(visible, event.key === 'Home' ? visible.count : state.candles.length);
  }
});
canvas.addEventListener('pointerdown', (event) => {
  if (!chartGeometry || !event.isPrimary || event.button !== 0 || chartGeometry.visible.count === state.candles.length) return;
  const { visible, step } = chartGeometry;
  chartDrag = { id: event.pointerId, x: event.clientX, step, endDate: state.candles[visible.end - 1].date };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('lostpointercapture', (event) => {
  if (chartDrag?.id !== event.pointerId) return;
  chartDrag = null;
  canvas.classList.remove('is-panning');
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
startSectionHelp();
smaLegend.addEventListener('click', (event) => {
  const button = event.target.closest('[data-period]');
  if (!button || button.disabled) return;
  button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
  drawChart();
});
for (const plot of [canvas, byId('rsi-chart'), byId('macd-chart')]) {
  plot.addEventListener('pointermove', (event) => {
    if (plot === canvas && chartDrag?.id === event.pointerId) {
      const distance = event.clientX - chartDrag.x;
      if (Math.abs(distance) >= 3 || canvas.classList.contains('is-panning')) {
        canvas.classList.add('is-panning');
        const origin = chartWindow(state.candles, state.range, chartDrag.endDate);
        moveChart(origin, origin.end - Math.round(distance / chartDrag.step));
        return;
      }
    }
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
document.addEventListener('chartreview:theme-change', () => {
  colors = readChartColors();
  drawChart();
  drawForecastChart();
});
showChartState('로딩 중', '종목 정보를 불러오고 있습니다.', true);
const refreshForecastEvaluation = startForecastEvaluation(getJson);
const setDailyForecastStock = startDailyForecastHistory(getJson);
const updateExchangeRate = startStockCurrencySwitch(byId('stock-currency'));
onStockCurrencyChange(() => {
  if (state.stock && stockCurrency(state.stock) === 'USD') {
    renderStockQuote();
    drawChart();
  }
  if (forecast.result?.currency === 'USD' && !byId('forecast-result').hidden) renderForecastPrices();
});
async function refreshExchangeRate() {
  try {
    const { quote } = await getJson('/api/usd-krw');
    updateExchangeRate(quote);
  } catch {
    updateExchangeRate(null);
  } finally {
    setTimeout(refreshExchangeRate, 60_000);
  }
}
refreshExchangeRate();
refreshDashboard();
setInterval(refreshDashboard, pollIntervalMs);
