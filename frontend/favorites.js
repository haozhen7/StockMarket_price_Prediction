const key = 'chartreview-watchlist';
const changes = new EventTarget();
let memory = [];
let usingMemory = false;

function sameStock(left, right) {
  return left.exchange === right.exchange && left.symbol === right.symbol;
}

export function getFavorites() {
  if (usingMemory) return memory;
  try {
    const items = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(items) ? items.filter((item) => typeof item?.name === 'string' &&
      typeof item.symbol === 'string' && /^[a-z0-9._-]{1,32}$/i.test(item.symbol) &&
      typeof item.exchange === 'string' && /^[a-z0-9_-]{1,16}$/i.test(item.exchange)) : [];
  } catch {
    return memory;
  }
}

export function isFavorite(stock) {
  return getFavorites().some((item) => sameStock(item, stock));
}

export function setFavorite(stock, enabled) {
  const previous = getFavorites();
  if (enabled === previous.some((item) => sameStock(item, stock))) return;
  const { exchange, symbol, name } = stock;
  memory = enabled ? [...previous, { exchange, symbol, name }] : previous.filter((item) => !sameStock(item, stock));
  try { localStorage.setItem(key, JSON.stringify(memory)); } catch { usingMemory = true; }
  changes.dispatchEvent(new Event('change'));
}

export function onFavoritesChange(listener) {
  changes.addEventListener('change', listener);
}

window.addEventListener('storage', (event) => {
  if (event.key === key || event.key === null) changes.dispatchEvent(new Event('change'));
});
window.addEventListener('pageshow', ({ persisted }) => {
  if (persisted) changes.dispatchEvent(new Event('change'));
});
