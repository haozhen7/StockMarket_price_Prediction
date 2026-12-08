import { newsCategories, newsLink, newsUrl } from './market-news.js';
import { loadingWave } from './site-shell.js';

const params = new URLSearchParams(location.search);
const selected = params.get('category');
const category = Object.hasOwn(newsCategories, selected) ? selected : 'all';
const page = Number(params.get('page'));
const status = document.getElementById('archive-status');
const loading = document.getElementById('archive-loading');
loading.prepend(loadingWave());

for (const link of document.querySelectorAll('#archive-filters a')) {
  if (link.dataset.category === category) link.setAttribute('aria-current', 'page');
}

async function showArchive() {
  try {
    const path = newsUrl(category, Number.isSafeInteger(page) ? page : 1);
    const response = await fetch(`/api${path}`);
    if (!response.ok) throw new Error('뉴스 조회 실패');
    const { articles, page: current, pageCount, total } = await response.json();
    const list = document.getElementById('archive-articles');
    list.replaceChildren(...articles.map((article) => {
      const item = document.createElement('li');
      item.append(newsLink(article));
      return item;
    }));
    list.hidden = !articles.length;
    status.textContent = total ? `수집한 뉴스 ${total.toLocaleString('ko-KR')}건 · 최신순` : '수집한 뉴스가 아직 없습니다.';
    document.getElementById('archive-pagination').hidden = pageCount <= 1;
    document.getElementById('archive-page').textContent = `${current} / ${pageCount}`;
    const previous = document.getElementById('archive-previous');
    const next = document.getElementById('archive-next');
    previous.href = newsUrl(category, current - 1);
    next.href = newsUrl(category, current + 1);
    previous.hidden = current <= 1;
    next.hidden = current >= pageCount;
  } catch {
    status.textContent = '뉴스 목록을 불러오지 못했습니다.';
  } finally {
    loading.hidden = true;
  }
}

showArchive();
