export const newsTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const newsCategories = { all: '전체', domestic: '국내 뉴스', international: '해외 뉴스', market: '주식시장', macro: '매크로' };

export function newsUrl(category, page = 1) {
  const query = new URLSearchParams();
  if (category !== 'all') query.set('category', category);
  if (page > 1) query.set('page', page);
  return `/news${query.size ? `?${query}` : ''}`;
}

function textNode(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export function newsLink(article) {
  const link = document.createElement('a');
  link.className = 'news-article';
  link.href = article.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const title = textNode('strong', 'news-title', article.titleKo || article.title);
  if (article.titleKo) {
    title.lang = 'ko';
    title.title = article.title;
  }
  const type = textNode('span', 'news-category', [newsCategories[article.region], newsCategories[article.category]].filter(Boolean).join(' · '));
  const time = textNode('time', '', `${newsTime.format(new Date(article.publishedAt))} KST`);
  time.dateTime = article.publishedAt;
  const meta = document.createElement('span');
  meta.className = 'news-meta';
  meta.append(textNode('span', '', article.source), time);
  link.append(type, title, meta);
  return link;
}

export function startMarketNews(getJson) {
  const panel = document.getElementById('news-panel');
  const position = document.getElementById('news-position');
  const filters = document.getElementById('news-filters');
  const more = document.getElementById('news-more');
  const status = document.getElementById('news-status');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let news;
  let category = 'all';
  let slides = [];
  let active = 0;
  let timer = null;
  let reading = false;

  function showPosition() {
    position.hidden = slides.length < 2;
    position.textContent = slides.length ? `${active + 1} / ${slides.length}` : '';
  }

  function makeSlide(article) {
    const slide = document.createElement('div');
    slide.className = 'news-slide';
    if (article.imageUrl) {
      const backdrop = document.createElement('div');
      backdrop.className = 'news-backdrop';
      backdrop.setAttribute('aria-hidden', 'true');
      const image = document.createElement('img');
      image.alt = '';
      image.decoding = 'async';
      image.referrerPolicy = 'no-referrer';
      image.hidden = true;
      image.addEventListener('load', () => { image.hidden = false; }, { once: true });
      image.src = article.imageUrl;
      backdrop.append(image);
      slide.append(backdrop);
    }
    const lead = document.createElement('div');
    lead.className = 'news-lead';
    lead.append(newsLink(article));
    slide.append(lead);
    return slide;
  }

  function renderSlide(sweep = false) {
    const article = slides[active];
    panel.hidden = !article;
    showPosition();
    if (!article) {
      panel.replaceChildren();
      return;
    }

    const previous = panel.lastElementChild;
    const incoming = makeSlide(article);
    if (!sweep || !previous || reducedMotion.matches) {
      panel.replaceChildren(incoming);
      return;
    }

    previous.inert = true;
    panel.append(incoming);
    const options = { duration: 520, easing: 'cubic-bezier(.32, .07, .27, 1)' };
    const leaving = previous.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-100%)' }], options);
    incoming.animate([{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }], options);
    const removePrevious = () => previous.remove();
    leaving.finished.then(removePrevious, removePrevious);
  }

  function syncRotation(reset = false) {
    const allowed = slides.length > 1 && !reading && !document.hidden;
    if (timer !== null && (!allowed || reset)) {
      clearInterval(timer);
      timer = null;
    }
    if (allowed && timer === null) {
      timer = setInterval(() => {
        active = (active + 1) % slides.length;
        renderSlide(true);
      }, 5000);
    }
  }

  function updateSlides(reset = false) {
    const previous = slides[active];
    slides = (news?.articles ?? []).filter((article) => category === 'all' || article.region === category || article.category === category).slice(0, 6);
    active = reset ? 0 : Math.max(0, slides.findIndex(({ url }) => url === previous?.url));
    const current = slides[active];
    if (reset || current?.url !== previous?.url || current?.imageUrl !== previous?.imageUrl ||
        current?.title !== previous?.title || current?.titleKo !== previous?.titleKo) {
      renderSlide();
    } else {
      showPosition();
    }
    syncRotation(reset);
  }

  function showStatus() {
    if (!slides.length) {
      status.textContent = news ? '표시할 뉴스가 없습니다.' : '최신 뉴스를 불러오는 중입니다.';
      return;
    }
    const updatedAt = news.sources.map(({ checkedAt }) => checkedAt).filter(Boolean).sort().at(-1);
    const unavailable = news.sources.some((source) => source.unavailable);
    status.textContent = `${news.pollSeconds}초마다 수집${updatedAt ? ` · 마지막 확인 ${newsTime.format(new Date(updatedAt))} KST` : ''}${unavailable ? ' · 일부 출처 갱신 지연' : ''}`;
  }

  async function refreshNews() {
    try {
      news = await getJson('/api/home/news');
      updateSlides();
      showStatus();
    } catch {
      status.textContent = news?.articles.length ? '뉴스 갱신이 지연되고 있습니다.' : '지금은 뉴스를 불러올 수 없습니다.';
    } finally {
      setTimeout(refreshNews, (news?.pollSeconds ?? 60) * 1000);
    }
  }

  panel.addEventListener('focusin', () => { reading = true; syncRotation(); });
  panel.addEventListener('focusout', () => { reading = false; syncRotation(); });
  document.addEventListener('visibilitychange', () => syncRotation());
  filters.addEventListener('click', (event) => {
    const selected = event.target.closest('button[data-category]');
    if (!selected || category === selected.dataset.category) return;
    category = selected.dataset.category;
    for (const button of filters.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button === selected));
    more.href = newsUrl(category);
    updateSlides(true);
    showStatus();
  });
  refreshNews();
}
