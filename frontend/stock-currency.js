const preferenceKey = 'chartreview-us-stock-currency';
const amounts = {
  USD: new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  KRW: new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 }),
};
const changes = new EventTarget();
let showWon = false;
let usdKrw = null;

export function stockDisplayCurrency(currency) {
  return currency === 'USD' && showWon && usdKrw !== null ? 'KRW' : currency;
}

export function displayStockAmount(value, currency) {
  return currency === 'USD' && stockDisplayCurrency(currency) === 'KRW' ? value * usdKrw : value;
}

export function formatStockPrice(value, currency) {
  return Number.isFinite(value) ? amounts[stockDisplayCurrency(currency)].format(displayStockAmount(value, currency)) : '—';
}

export function onStockCurrencyChange(listener) {
  changes.addEventListener('change', listener);
}

export function startStockCurrencySwitch(button) {
  const readPreference = () => {
    try { return localStorage.getItem(preferenceKey) === 'KRW'; } catch { return showWon; }
  };
  showWon = readPreference();
  const currentRate = () => stockDisplayCurrency('USD') === 'KRW' ? usdKrw : null;

  function update(previousRate, unavailable = false) {
    const rate = currentRate();
    button.disabled = usdKrw === null;
    button.setAttribute('aria-checked', String(rate !== null));
    button.title = usdKrw === null ? unavailable ? '원·달러 환율을 불러오지 못했습니다.' : '원·달러 환율을 불러오는 중입니다.'
      : '미국 종목 표시 통화를 바꿉니다.';
    if (previousRate !== rate) changes.dispatchEvent(new Event('change'));
  }

  button.addEventListener('click', () => {
    const previous = currentRate();
    showWon = !showWon;
    try { localStorage.setItem(preferenceKey, showWon ? 'KRW' : 'USD'); } catch { /* Keep the current tab setting. */ }
    update(previous);
  });
  function syncPreference() {
    const previous = currentRate();
    showWon = readPreference();
    update(previous);
  }
  window.addEventListener('storage', ({ key }) => { if (key === preferenceKey || key === null) syncPreference(); });
  window.addEventListener('pageshow', ({ persisted }) => { if (persisted) syncPreference(); });
  update(currentRate());

  return (quote) => {
    const previous = currentRate();
    const valid = Number.isFinite(quote?.value) && quote.value > 0;
    if (valid) usdKrw = quote.value;
    update(previous, !valid);
  };
}
