import { startStockSearch, stockChartPath } from './stock-search.js';
import { stockLogo } from './stock-logo.js';
import { displayStockAmount, onStockCurrencyChange, startStockCurrencySwitch, stockDisplayCurrency } from './stock-currency.js';
import { startMarketNews } from './market-news.js';
import { startMarketHistory } from './market-history.js';
import { startSectionHelp } from './section-help.js';
import { startHomeWatchlist } from './home-watchlist.js';
import { navigateTo } from './site-shell.js';

const byId = (id) => document.getElementById(id);
const macroTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const flowTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const flowAmount = new Intl.NumberFormat('ko-KR', { signDisplay: 'exceptZero', maximumFractionDigits: 1 });
const investorGroups = ['foreigner', 'individual', 'institution'];
const flowLabels = { KOSPI: '코스피', KOSDAQ: '코스닥' };
const wholeNumber = new Intl.NumberFormat('ko-KR');
const compactVolume = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 2 });
const prices = {
  KRW: new Intl.NumberFormat('ko-KR', { style: 'currency', currency: 'KRW' }),
  USD: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 }),
};
const changePercent = new Intl.NumberFormat('ko-KR', { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 2, minimumFractionDigits: 2 });
const yieldValue = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const signedNumber = new Intl.NumberFormat('ko-KR', { signDisplay: 'exceptZero', maximumFractionDigits: 1 });
const indexPoints = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sentimentPoints = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });
const sentimentLabels = new Map([
  ['extreme fear', '극단적 공포'], ['fear', '공포'], ['neutral', '중립'],
  ['greed', '탐욕'], ['extreme greed', '극단적 탐욕'],
]);
const marketPhases = {
  open: '장중', closing: '마감 집계 중', closed: '마감', unavailable: '집계 지연',
};
let macroQuotes;
let checkingMacroQuotes = false;
let volumeMarkets = [];
const updateExchangeRate = startStockCurrencySwitch(byId('stock-currency'));

async function getJson(path, signal) {
  const response = await fetch(path, { signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '데이터를 불러오지 못했습니다.');
  return data;
}

function element(tag, className, value) {
  const node = document.createElement(tag);
  node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function marketPriceText(value, currency, convert = true) {
  return convert ? prices[stockDisplayCurrency(currency)].format(displayStockAmount(value, currency))
    : prices[currency].format(value);
}

function marketRow(stock, index, country) {
  const row = element('li', '');
  const content = element(stock.exchange ? 'a' : 'div', 'market-row');
  if (stock.exchange) content.href = stockChartPath(stock);
  const name = element('span', 'stock-with-logo');
  const lines = element('span', 'stock-label-lines');
  lines.append(element('strong', '', stock.name || stock.symbol),
    element('small', '', [stock.symbol, stock.market].filter(Boolean).join(' · ')));
  name.append(stockLogo(stock), lines);
  const trade = element('span', 'market-trade');
  const volume = element('small', '', `${compactVolume.format(stock.volume)}주`);
  volume.title = `${wholeNumber.format(stock.volume)}주`;
  const currency = country === 'US' ? 'USD' : 'KRW';
  trade.append(element('strong', '', marketPriceText(stock.close, currency)), volume);
  const change = element('span', 'market-change');
  if (stock.change === null || stock.changePercent === null) {
    change.textContent = '—';
  } else {
    change.classList.toggle('positive', stock.change > 0);
    change.classList.toggle('negative', stock.change < 0);
    change.append(element('strong', '', changePercent.format(stock.changePercent / 100)),
      element('small', '', `${stock.change > 0 ? '+' : stock.change < 0 ? '−' : ''}${prices[currency].format(Math.abs(stock.change))}`));
  }
  content.append(element('span', 'market-rank', String(index + 1)), name, trade, change);
  row.append(content);
  return row;
}

function renderMarkets(markets) {
  for (const market of markets) {
    const card = byId(`market-${market.country}`);
    const phase = marketPhases[market.phase];
    card.querySelector('.market-date').textContent = [market.date, phase].filter(Boolean).join(' · ');
    const list = card.querySelector('.market-list');
    list.replaceChildren(...market.stocks.map((stock, index) => marketRow(stock, index, market.country)));
    list.hidden = !market.stocks.length;
    const message = card.querySelector('.market-message');
    message.textContent = market.phase === 'open' ? '정규장의 첫 거래량 집계를 기다리고 있습니다.' :
      market.phase === 'closing' ? '정규장 마감 거래량을 집계하고 있습니다.' : '정규장 거래량을 불러오지 못했습니다.';
    message.hidden = Boolean(market.stocks.length);
    const scope = card.querySelector('.market-scope');
    const source = '토스증권 거래량 상위 후보';
    const asOf = market.asOf ? `집계 ${macroTime.format(new Date(market.asOf))} KST` : '';
    const size = market.minimumMarketValueUsd ? `추정 시총·ETF 규모 ${compactVolume.format(market.minimumMarketValueUsd)} 달러 이상` : '';
    scope.textContent = [source, asOf, size, market.stale ? '일부 갱신 지연' : ''].filter(Boolean).join(' · ');
    scope.hidden = !market.stocks.length;
  }
}

async function refreshMarkets() {
  try {
    const { markets } = await getJson('/api/home/volume');
    volumeMarkets = markets;
    renderMarkets(markets);
  } catch {
    for (const status of document.querySelectorAll('.market-message:not([hidden])')) {
      status.textContent = '거래량 데이터를 불러오지 못했습니다.';
    }
  } finally {
    setTimeout(refreshMarkets, 15_000);
  }
}

function renderMacroQuote(quote) {
  const card = byId(`macro-${quote.id}`);
  const value = card.querySelector('.macro-quote strong');
  const change = card.querySelector('.macro-change');
  const baseline = card.querySelector('.macro-baseline');
  const asOf = card.querySelector('.macro-time');
  if (!Number.isFinite(quote.value)) {
    asOf.textContent = '시세를 가져오지 못했습니다.';
    return;
  }
  const yieldQuote = quote.id === 'treasury';
  const sentimentQuote = quote.id === 'fear-greed';
  const format = yieldQuote ? (amount) => `${yieldValue.format(amount)}%`
    : sentimentQuote ? (amount) => `${sentimentPoints.format(amount)}점`
      : quote.id === 'bitcoin' ? (amount) => prices.USD.format(amount) : (amount) => indexPoints.format(amount);
  value.textContent = format(quote.value);
  change.textContent = yieldQuote ? `${signedNumber.format(quote.change * 100)} bp`
    : sentimentQuote ? `${signedNumber.format(quote.change)}점` : changePercent.format(quote.changeRate);
  change.classList.toggle('positive', quote.change > 0);
  change.classList.toggle('negative', quote.change < 0);
  change.hidden = false;
  if (sentimentQuote) {
    const badge = card.querySelector('.macro-sentiment');
    badge.textContent = sentimentLabels.get(quote.rating) ?? '';
    badge.hidden = !badge.textContent;
    const needle = byId('fear-greed-needle');
    const angle = (quote.value * 1.8 - 90).toFixed(2);
    needle.setAttribute('transform', `rotate(${angle} 120 108)`);
    needle.removeAttribute('hidden');
  }
  const label = quote.previousDate ? `전일 종가 (${quote.previousDate} UTC)`
    : yieldQuote ? '전일 금리' : sentimentQuote ? '전일 지수' : '전일 종가';
  baseline.textContent = `${label} ${format(quote.previousClose)}`;
  baseline.hidden = false;
  renderMacroTime(asOf, quote);
}

function renderMacroTime(asOf, quote) {
  const time = element('time', '', `${macroTime.format(new Date(quote.timestamp))} KST`);
  time.dateTime = quote.timestamp;
  asOf.replaceChildren(`${quote.source} · `, time, quote.stale ? ' · 갱신 지연' : '');
}

function renderMacroQuotes(quotes) {
  for (const quote of quotes) {
    if (quote.id !== 'usd-krw') {
      renderMacroQuote(quote);
      continue;
    }
    updateExchangeRate(quote);
    const card = byId('macro-usd-krw');
    const asOf = card.querySelector('.macro-time');
    if (Number.isFinite(quote.value) && quote.value > 0) {
      card.querySelector('.macro-quote strong').textContent = `${indexPoints.format(quote.value)}원`;
      renderMacroTime(asOf, quote);
    } else asOf.textContent = '환율을 가져오지 못했습니다.';
  }
}

async function refreshMacroQuotes() {
  if (checkingMacroQuotes || document.hidden) return;
  checkingMacroQuotes = true;
  const status = byId('macro-status');
  const indexStatus = byId('indices-status');
  try {
    const { quotes, indices, checkedAt } = await getJson('/api/home/macro', AbortSignal.timeout(10_000));
    macroQuotes = [...quotes, ...indices];
    renderMacroQuotes(macroQuotes);
    const time = element('time', '', macroTime.format(new Date(checkedAt)));
    time.dateTime = checkedAt;
    status.replaceChildren('5초마다 확인 · 마지막 조회 ', time, ' KST · 전일 종가 대비');
    indexStatus.textContent = '15초마다 확인 · 전 거래일 종가 대비';
  } catch {
    status.textContent = '주요 시장 지표 갱신 지연 · 전일 종가 대비';
    indexStatus.textContent = '주요 지수 갱신 지연 · 전 거래일 종가 대비';
    if (macroQuotes) {
      renderMacroQuotes(macroQuotes.map((quote) => ({ ...quote, stale: true })));
    } else {
      updateExchangeRate(null);
      for (const line of document.querySelectorAll('.macro-time')) line.textContent = '시세를 가져오지 못했습니다.';
    }
  } finally {
    checkingMacroQuotes = false;
  }
}

function flowRow(label, net, updatedAt) {
  const row = element('tr', '');
  const heading = element('th', '', label);
  heading.scope = 'row';
  row.append(heading);
  for (const group of investorGroups) {
    const amount = net[group];
    const cell = element('td', amount > 0 ? 'positive' : amount < 0 ? 'negative' : '',
      amount === null ? '—' : flowAmount.format(amount / 100_000_000));
    if (amount !== null) cell.title = `${wholeNumber.format(amount)}원`;
    row.append(cell);
  }
  const timeCell = element('td', '', '—');
  if (updatedAt) {
    const time = element('time', '', flowTime.format(new Date(updatedAt)));
    time.dateTime = updatedAt;
    timeCell.replaceChildren(time);
  }
  row.append(timeCell);
  return row;
}

async function refreshInvestorFlows() {
  const status = byId('flow-status');
  const table = byId('flow-table');
  const dateLabel = byId('flow-date');
  try {
    const { date, total, markets } = await getJson('/api/home/investor-flows');
    const amounts = markets.flatMap(({ net }) => Object.values(net));
    const hasValues = amounts.some((value) => value !== null);
    const unavailable = markets.some((market) => market.unavailable);
    table.hidden = !hasValues;
    dateLabel.dateTime = date;
    dateLabel.textContent = date;
    dateLabel.hidden = false;
    byId('flow-rows').replaceChildren(flowRow('합계', total),
      ...markets.map(({ market, net, updatedAt }) => flowRow(flowLabels[market], net, updatedAt)));
    status.hidden = amounts.every((value) => value !== null);
    status.textContent = unavailable ? '시장 수급 연결이 지연되고 있습니다.' : hasValues
      ? '일부 투자자 수급이 아직 집계되지 않았습니다.' : '오늘 집계가 제공되면 표시됩니다.';
  } catch {
    table.hidden = true;
    dateLabel.hidden = true;
    status.hidden = false;
    status.textContent = '국내장 수급을 불러오지 못했습니다.';
  } finally {
    setTimeout(refreshInvestorFlows, 60_000);
  }
}

if (['#prediction-history', '#prediction-evaluation'].includes(location.hash)) {
  location.replace(`/chart${location.hash}`);
} else {
  onStockCurrencyChange(() => {
    const stocks = volumeMarkets.find(({ country }) => country === 'US')?.stocks ?? [];
    const amounts = byId('market-US').querySelectorAll('.market-trade strong');
    stocks.forEach(({ close }, i) => { amounts[i].textContent = marketPriceText(close, 'USD'); });
  });
  startSectionHelp();
  startStockSearch(getJson, (stock) => navigateTo(stockChartPath(stock)));
  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey &&
        !event.target.closest('input, textarea, [contenteditable]')) {
      event.preventDefault();
      byId('search').focus();
    }
  });
  startMarketNews(getJson);
  startMarketHistory(getJson);
  refreshMarkets();
  startHomeWatchlist(getJson, marketPriceText, (value) => changePercent.format(value));
  refreshMacroQuotes();
  setInterval(refreshMacroQuotes, 5000);
  document.addEventListener('visibilitychange', refreshMacroQuotes);
  refreshInvestorFlows();
}
