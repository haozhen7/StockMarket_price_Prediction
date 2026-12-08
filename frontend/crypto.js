import { loadingWave } from './site-shell.js';

const price = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 });
const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 2, minimumFractionDigits: 2 });
const timestamp = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const loading = document.getElementById('crypto-loading');
const status = document.getElementById('crypto-status');
loading.prepend(loadingWave());
let updating = false;

function quoteRow(quote) {
  const row = document.createElement('tr');
  const heading = document.createElement('th');
  heading.scope = 'row';
  heading.textContent = quote.name;
  const symbol = document.createElement('small');
  symbol.textContent = `${quote.symbol} / USD`;
  heading.append(symbol);
  row.append(heading);
  row.insertCell().textContent = Number.isFinite(quote.value) ? price.format(quote.value) : '—';
  const change = row.insertCell();
  change.textContent = Number.isFinite(quote.changeRate) ? percent.format(quote.changeRate) : '—';
  change.classList.toggle('positive', quote.changeRate > 0);
  change.classList.toggle('negative', quote.changeRate < 0);
  const asOf = row.insertCell();
  if (quote.timestamp) {
    const time = document.createElement('time');
    time.dateTime = quote.timestamp;
    time.textContent = timestamp.format(new Date(quote.timestamp));
    asOf.append(time, ...(quote.stale ? [' · 갱신 지연'] : []));
  } else asOf.textContent = '미제공';
  return row;
}

async function refreshQuotes() {
  if (updating || document.hidden) return;
  updating = true;
  try {
    const response = await fetch('/api/crypto', { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error('시세 조회 실패');
    const { quotes } = await response.json();
    document.getElementById('crypto-quotes').replaceChildren(...quotes.map(quoteRow));
    document.getElementById('crypto-table').hidden = false;
    status.hidden = true;
  } catch {
    status.textContent = '가상화폐 시세를 갱신하지 못했습니다. 잠시 후 다시 확인합니다.';
    status.hidden = false;
  } finally {
    loading.hidden = true;
    updating = false;
  }
}

refreshQuotes();
setInterval(refreshQuotes, 5000);
document.addEventListener('visibilitychange', refreshQuotes);
