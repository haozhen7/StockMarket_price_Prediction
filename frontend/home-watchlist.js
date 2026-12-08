import { getFavorites, onFavoritesChange } from './favorites.js';
import { onStockCurrencyChange } from './stock-currency.js';
import { stockChartPath } from './stock-search.js';
import { stockLogo } from './stock-logo.js';

const byId = (id) => document.getElementById(id);
const stockId = ({ exchange, symbol }) => `${exchange}:${symbol}`.toUpperCase();
const quoteTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const dateFormat = new Intl.DateTimeFormat('ko-KR', { timeZone: 'UTC', month: 'numeric', day: 'numeric' });

function shownQuote({ snapshot = {}, trade }, connected) {
  if (!trade || (snapshot.timestamp && Date.parse(snapshot.timestamp) > Date.parse(trade.timestamp))) return snapshot;
  const reference = [snapshot.previousClose, snapshot.close].filter((close) => close && close.date < trade.date)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const change = reference ? trade.price - reference.value : null;
  return { ...snapshot, ...trade, change, changeRate: reference ? change / reference.value : null,
    source: connected ? '토스증권 · 실시간 체결' : '토스증권 · 마지막 체결', stale: !connected && snapshot.stale };
}

function makeRow(stock) {
  const row = document.createElement('tr');
  const heading = document.createElement('th');
  heading.scope = 'row';
  const link = document.createElement('a');
  link.href = stockChartPath(stock);
  link.textContent = stock.name;
  const ticker = document.createElement('small');
  ticker.textContent = [stock.symbol, stock.exchange].join(' · ');
  const name = document.createElement('span');
  name.className = 'stock-with-logo';
  const lines = document.createElement('span');
  lines.className = 'stock-label-lines';
  lines.append(link, ticker);
  name.append(stockLogo(stock), lines);
  heading.append(name);
  row.append(heading);
  const fields = Array.from({ length: 3 }, () => {
    const cell = row.insertCell();
    const value = document.createElement('strong');
    const caption = document.createElement('small');
    cell.append(value, caption);
    return { cell, value, caption };
  });
  return { row, fields };
}

export function startHomeWatchlist(getJson, formatPrice, formatPercent) {
  const status = byId('home-watchlist-status');
  const table = byId('home-watchlist-table');
  const live = byId('home-watchlist-live');
  let rows = new Map();
  let request;
  let stream;
  let streamIds = new Set();
  let paint;
  const changed = new Set();

  function renderQuote(item, id) {
    const [price, change, close] = item.fields;
    const quote = shownQuote(item, streamIds.has(id));
    const currency = quote.currency;
    const amount = (value, convert) => Number.isFinite(value) ? formatPrice(value, currency, convert) : '—';
    price.value.textContent = amount(quote.price);
    price.caption.textContent = quote.timestamp ? `${quoteTime.format(new Date(quote.timestamp))} KST` : '';
    const source = quote.source === 'Yahoo Finance' ? 'Yahoo Finance · 지연 가능' : quote.source;
    if (source) price.caption.textContent += ` · ${source}`;
    if (quote.stale) price.caption.textContent += quote.timestamp ? ' · 갱신 지연' : '시세 조회 지연';

    change.value.textContent = Number.isFinite(quote.changeRate) ? formatPercent(quote.changeRate) : '—';
    const sign = quote.change > 0 ? '+' : quote.change < 0 ? '−' : '';
    change.caption.textContent = Number.isFinite(quote.change) ? `${sign}${amount(Math.abs(quote.change), false)}` : '';
    change.cell.classList.toggle('positive', quote.change > 0);
    change.cell.classList.toggle('negative', quote.change < 0);

    close.value.textContent = amount(quote.close?.value);
    close.caption.textContent = quote.close ? dateFormat.format(new Date(`${quote.close.date}T00:00:00Z`)) : '';
  }

  function renderAvailability() {
    status.hidden = [...rows.values()].some(({ snapshot, trade }) => Number.isFinite(snapshot?.price) || Number.isFinite(trade?.price));
  }

  function paintTrades() {
    paint = null;
    for (const id of changed) {
      const item = rows.get(id);
      if (item) renderQuote(item, id);
    }
    changed.clear();
    renderAvailability();
  }

  function showConnection(ids, retrying = false) {
    streamIds = new Set(ids.filter((id) => rows.has(id)));
    live.hidden = !rows.size;
    live.dataset.live = String(streamIds.size > 0);
    const text = streamIds.size === rows.size ? '실시간 연결'
      : streamIds.size ? `${streamIds.size}개 실시간 연결 · 나머지 5초 간격 조회`
        : `${retrying ? '실시간 재연결 중' : '실시간 연결 중'} · 5초 간격 조회`;
    if (live.textContent !== text) live.textContent = text;
    rows.forEach(renderQuote);
  }

  function closeStream() {
    stream?.close();
    stream = null;
    streamIds.clear();
  }

  function openStream() {
    if (stream || !rows.size || document.hidden) return;
    showConnection([]);
    const stocks = [...rows.keys()].slice(0, 100).join(',');
    const connection = new EventSource(`/api/home/watchlist/live?${new URLSearchParams({ stocks })}`);
    stream = connection;
    connection.addEventListener('state', (event) => {
      if (stream === connection) showConnection(JSON.parse(event.data).ids);
    });
    connection.addEventListener('trade', (event) => {
      if (stream !== connection) return;
      const trade = JSON.parse(event.data);
      const item = rows.get(trade.id);
      if (!item || (item.trade && Date.parse(trade.timestamp) < Date.parse(item.trade.timestamp))) return;
      item.trade = trade;
      changed.add(trade.id);
      paint ??= requestAnimationFrame(paintTrades);
    });
    connection.addEventListener('error', () => {
      if (stream !== connection) return;
      showConnection([], true);
      refresh();
    });
  }

  async function refresh() {
    if (request || !rows.size || document.hidden) return;
    const now = Date.now();
    const ids = [...rows].filter(([id, { checkedAt }]) => !streamIds.has(id) || !checkedAt || now - checkedAt >= 30_000)
      .map(([id]) => id);
    if (!ids.length) return;
    const controller = new AbortController();
    request = controller;
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(9_000)]);
      const batches = [];
      for (let index = 0; index < ids.length; index += 20) batches.push(ids.slice(index, index + 20));
      const results = await Promise.allSettled(batches.map((batch) =>
        getJson(`/api/home/watchlist?${new URLSearchParams({ stocks: batch.join(',') })}`, signal)));
      if (request !== controller) return;
      results.forEach((result, index) => {
        for (const id of batches[index]) rows.get(id).checkedAt = now;
        if (result.status === 'fulfilled') {
          for (const quote of result.value.quotes) rows.get(quote.id).snapshot = quote;
        } else {
          for (const id of batches[index]) rows.get(id).snapshot = { ...rows.get(id).snapshot, stale: true };
        }
      });
      for (const id of ids) renderQuote(rows.get(id), id);
      renderAvailability();
      status.textContent = '관심종목 시세를 불러오지 못했습니다. 잠시 후 다시 확인합니다.';
    } finally {
      if (request === controller) request = null;
    }
  }

  function syncFavorites() {
    request?.abort();
    request = null;
    closeStream();
    rows = new Map(getFavorites().map((stock) => [stockId(stock), rows.get(stockId(stock)) ?? makeRow(stock)]));
    byId('home-watchlist-rows').replaceChildren(...[...rows.values()].map(({ row }) => row));
    showConnection([]);
    table.hidden = !rows.size;
    renderAvailability();
    status.textContent = rows.size ? '관심종목 시세를 불러오는 중입니다.' : '차트에서 ☆를 누르면 여기에 종목이 표시됩니다.';
    openStream();
    refresh();
  }

  onFavoritesChange(syncFavorites);
  onStockCurrencyChange(() => rows.forEach(renderQuote));
  window.addEventListener('pagehide', closeStream);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) closeStream();
    else {
      openStream();
      refresh();
    }
  });
  setInterval(refresh, 5_000);
  syncFavorites();
}
