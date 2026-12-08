import { getFavorites, isFavorite, onFavoritesChange, setFavorite } from './favorites.js';
import { startStockSearch, stockChartPath } from './stock-search.js';
import { stockLogo } from './stock-logo.js';

const list = document.getElementById('watchlist');
const status = document.getElementById('watchlist-status');
const search = document.getElementById('search');

function showStatus(text) {
  status.textContent = text;
  status.hidden = !text;
}

function renderWatchlist() {
  const stocks = getFavorites();
  list.hidden = !stocks.length;
  showStatus(stocks.length ? '' : '저장된 관심종목이 없습니다. 종목을 검색하거나 차트에서 별을 눌러 추가하세요.');
  list.replaceChildren(...stocks.map((stock) => {
    const row = document.createElement('li');
    const link = document.createElement('a');
    const name = document.createElement('strong');
    name.textContent = stock.name;
    const detail = document.createElement('small');
    detail.textContent = `${stock.symbol} · ${stock.exchange}`;
    link.href = stockChartPath(stock);
    link.className = 'stock-with-logo';
    const lines = document.createElement('span');
    lines.className = 'stock-label-lines';
    lines.append(name, detail);
    link.append(stockLogo(stock), lines);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '삭제';
    remove.setAttribute('aria-label', `${stock.name} 관심종목에서 삭제`);
    remove.addEventListener('click', () => {
      setFavorite(stock, false);
      showStatus(`${stock.name}을(를) 관심종목에서 삭제했습니다.`);
      search.focus();
    });
    row.append(link, remove);
    return row;
  }));
}

startStockSearch(async (path, signal) => {
  const response = await fetch(path, { signal });
  if (!response.ok) throw new Error('종목 검색에 실패했습니다.');
  return response.json();
}, (stock) => {
  if (isFavorite(stock)) {
    showStatus(`${stock.name}은(는) 이미 관심종목에 있습니다.`);
    return;
  }
  setFavorite(stock, true);
  search.value = '';
  showStatus(`${stock.name}을(를) 관심종목에 추가했습니다.`);
});
onFavoritesChange(renderWatchlist);
renderWatchlist();
