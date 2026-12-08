function logoSymbols(stock) {
  const symbol = stock?.symbol?.toUpperCase();
  if (!symbol || !/^[A-Z0-9][A-Z0-9.-]{0,31}$/.test(symbol)) return [];
  if (stock.exchange === 'KRX') {
    if (stock.market === 'KOSDAQ') return [`${symbol}.KQ`];
    if (stock.market === 'KOSPI') return [`${symbol}.KS`];
    return [`${symbol}.KS`, `${symbol}.KQ`];
  }
  return [...new Set([symbol, symbol.replaceAll('.', '-')])];
}

export function setStockLogo(icon, stock) {
  const symbols = logoSymbols(stock);
  const fallback = (stock?.exchange === 'KRX' ? stock.name ?? stock.symbol : stock?.symbol)?.slice(0, 2) || '—';
  const key = JSON.stringify([symbols, fallback]);
  if (icon.dataset.logoKey === key) return;
  icon.dataset.logoKey = key;
  icon.classList.add('symbol-icon');
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = fallback;
  if (!symbols.length) return;

  const image = document.createElement('img');
  image.alt = '';
  image.decoding = 'async';
  image.addEventListener('load', () => image.classList.add('is-loaded'));
  let index = 0;
  image.addEventListener('error', () => {
    if (image.parentNode !== icon) return;
    if (++index < symbols.length) image.src = `/stock-logos/${symbols[index]}.png`;
    else image.remove();
  });
  icon.append(image);
  image.src = `/stock-logos/${symbols[index]}.png`;
}

export function stockLogo(stock) {
  const icon = document.createElement('span');
  setStockLogo(icon, stock);
  return icon;
}
