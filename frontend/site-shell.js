if (performance.getEntriesByType('navigation')[0]?.type === 'reload') {
  location.replace('/');
}

const pages = new Map([
  ['/home', '홈'],
  ['/news', '뉴스'],
  ['/watchlist', '관심종목'],
  ['/crypto', '가상화폐'],
  ['/investors', '투자 대가들'],
  ['/help', '도움말'],
]);
const normalizePath = (path) => path.replace(/\/$/, '') || '/';
const navigation = document.querySelector('[data-site-menu]');

if (navigation) {
  const current = normalizePath(location.pathname);
  for (const [path, label] of pages) {
    const link = document.createElement('a');
    link.href = path;
    link.textContent = label;
    if (path === current) link.setAttribute('aria-current', 'page');
    navigation.append(link);
  }
}

export function loadingWave() {
  const wave = document.createElement('span');
  wave.className = 'loading-wave';
  wave.setAttribute('aria-hidden', 'true');
  wave.append(...Array.from({ length: 5 }, () => document.createElement('i')));
  return wave;
}

let overlay;

export function navigateTo(href) {
  if (overlay) return;
  const url = new URL(href, location.href);
  if (url.pathname === location.pathname && url.search === location.search) {
    location.assign(url.href);
    return;
  }
  overlay = document.createElement('div');
  overlay.className = 'page-loader';
  overlay.setAttribute('role', 'status');
  const label = document.createElement('strong');
  label.textContent = '로딩 중';
  overlay.append(loadingWave(), label);
  document.body.append(overlay);
  setTimeout(() => location.assign(url.href), 200);
}

document.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest('a[href]');
  if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
  const url = new URL(link.href);
  const path = normalizePath(url.pathname);
  if (url.origin !== location.origin || (!pages.has(path) && path !== '/chart')) return;
  if (url.pathname === location.pathname && url.search === location.search) return;
  event.preventDefault();
  navigateTo(url.href);
});

window.addEventListener('pageshow', ({ persisted }) => {
  if (persisted) {
    overlay?.remove();
    overlay = null;
  }
});
