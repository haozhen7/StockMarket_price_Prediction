import { stockLogo } from './stock-logo.js';

export function stockChartPath({ exchange, symbol }) {
  return `/chart?${new URLSearchParams(exchange ? { exchange, symbol } : { symbol })}`;
}

// US portfolio disclosures give a ticker but no listing exchange.
export function portfolioStock(results, ticker) {
  const normalize = value => value.toUpperCase().replace(/[._-]/g, '.');
  const matches = results.filter(stock => stock.exchange !== 'KRX' &&
    normalize(stock.symbol) === normalize(ticker));
  const exact = matches.filter(stock => stock.symbol.toUpperCase() === ticker.toUpperCase());
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  return matches.length === 1 ? matches[0] : null;
}

const historyKey = 'chartreview-stock-search-history';
const historyLimit = 15;
const stockKey = ({ exchange, symbol }) => `${exchange}:${symbol}`.toUpperCase();
let recentStocks = [];
let useMemoryHistory = false;

function readRecentStocks() {
  if (useMemoryHistory) return recentStocks;
  try {
    const saved = JSON.parse(localStorage.getItem(historyKey) ?? '[]');
    if (Array.isArray(saved)) return saved.filter((stock) => typeof stock?.name === 'string' &&
      typeof stock.exchange === 'string' && /^[a-z0-9_-]{1,16}$/i.test(stock.exchange) &&
      typeof stock.symbol === 'string' && /^[a-z0-9._-]{1,32}$/i.test(stock.symbol)).slice(0, historyLimit);
  } catch { /* Use this page's history when browser storage is unavailable. */ }
  return recentStocks;
}

function recordStock(stock) {
  const { exchange, symbol, name, market, englishName, tracked } = stock;
  const key = stockKey(stock);
  recentStocks = [{ exchange, symbol, name, market, englishName, tracked },
    ...readRecentStocks().filter((item) => stockKey(item) !== key)].slice(0, historyLimit);
  try { localStorage.setItem(historyKey, JSON.stringify(recentStocks)); } catch { useMemoryHistory = true; }
}

export function startStockSearch(getJson, select) {
  const shell = document.getElementById('search-shell');
  const form = document.getElementById('search-form');
  const input = document.getElementById('search');
  const menu = document.getElementById('search-menu');
  const status = document.getElementById('search-status');
  const list = document.getElementById('stock-suggestions');
  let request;
  let timer;
  let results = [];
  let active = -1;

  function show(message) {
    status.textContent = message;
    status.hidden = !message;
    menu.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  function cancelLookup() {
    clearTimeout(timer);
    request?.abort();
  }

  function close() {
    cancelLookup();
    menu.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function choose(index) {
    const stock = results[index];
    if (!stock) return;
    recordStock(stock);
    input.value = stock.symbol;
    close();
    select(stock);
  }

  function highlight(index) {
    list.children[active]?.setAttribute('aria-selected', 'false');
    active = index;
    const row = list.children[active];
    if (row) {
      row.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', row.id);
      row.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function render(stocks, message, label = '종목 검색 결과') {
    results = stocks;
    list.setAttribute('aria-label', label);
    list.replaceChildren(...results.map((stock, index) => {
      const row = document.createElement('li');
      row.id = `stock-option-${index}`;
      row.dataset.index = index;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      const name = document.createElement('strong');
      name.textContent = `${stock.name} · ${stock.symbol}`;
      const detail = document.createElement('small');
      detail.textContent = [stock.market ?? stock.exchange, stock.englishName].filter(Boolean).join(' · ');
      const lines = document.createElement('span');
      lines.className = 'stock-label-lines';
      lines.append(name, detail);
      row.append(stockLogo(stock), lines);
      return row;
    }));
    highlight(-1);
    show(message);
  }

  async function lookup(query, chooseFirst = false) {
    cancelLookup();
    const current = new AbortController();
    request = current;
    try {
      const data = await getJson(`/api/stocks/search?${new URLSearchParams({ q: query })}`, current.signal);
      if (current.signal.aborted) return;
      render(data.results, data.results.length ? '' : data.catalogReady ? '검색 결과가 없습니다.' : '전체 종목 목록을 불러오는 중입니다. 잠시 뒤 다시 검색하세요.');
      if (chooseFirst && results.length) return choose(0);
    } catch (error) {
      if (!current.signal.aborted) show(error.message);
    }
  }

  function showRecentStocks() {
    cancelLookup();
    const recent = readRecentStocks();
    if (recent.length) render(recent, '최근 검색한 종목', '최근 검색한 종목');
    else {
      render([], '종목을 불러오는 중입니다.');
      lookup('');
    }
  }

  function open() {
    if (!menu.hidden) return;
    showRecentStocks();
    input.select();
  }

  function queueLookup() {
    const query = input.value.trim();
    if (!query) return showRecentStocks();
    cancelLookup();
    render([], '종목을 찾는 중입니다.');
    timer = setTimeout(() => lookup(query), 170);
  }

  input.addEventListener('focus', open);
  input.addEventListener('click', open);
  form.addEventListener('click', (event) => { if (event.target !== input) input.focus(); });
  input.addEventListener('input', (event) => { if (!event.isComposing) queueLookup(); });
  input.addEventListener('compositionend', queueLookup);
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open();
      if (results.length) {
        const next = event.key === 'ArrowDown' ? active + 1 : active < 0 ? results.length - 1 : active - 1;
        highlight(Math.min(Math.max(next, 0), results.length - 1));
      }
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!menu.hidden && results.length) choose(active < 0 ? 0 : active);
    else if (input.value.trim()) lookup(input.value.trim(), true);
    else open();
  });
  list.addEventListener('pointerdown', (event) => event.preventDefault());
  list.addEventListener('click', (event) => {
    const option = event.target.closest('[data-index]');
    if (option) choose(Number(option.dataset.index));
  });
  shell.addEventListener('focusout', (event) => { if (!shell.contains(event.relatedTarget)) close(); });
  document.addEventListener('pointerdown', (event) => { if (!shell.contains(event.target)) close(); });
}
