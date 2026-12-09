import sax from 'sax';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { translateEnglishTitle } from './news-translation.js';

// 새 출처는 공개 RSS/Atom HTTPS 주소와 화면에 표시할 이름, 주제와 지역을 등록합니다.
const sources = [
  { name: '연합뉴스', category: 'market', region: 'domestic', url: 'https://www.yna.co.kr/rss/market.xml', imageDomains: ['yna.co.kr'],
    enabled: process.env.NEWS_YONHAP_ENABLED !== '0' },
  { name: '한국은행 경제통계', category: 'macro', region: 'domestic', url: 'https://www.bok.or.kr/portal/bbs/B0000501/news.rss?menuNo=201264' },
  { name: '한국은행 통화정책', category: 'macro', region: 'domestic', url: 'https://www.bok.or.kr/portal/bbs/P0000559/news.rss?menuNo=200690' },
  { name: 'Nasdaq', category: 'market', region: 'international', url: 'https://www.nasdaq.com/feed/rssoutbound?category=Markets',
    imageDomains: ['nasdaq.com', 'nasdaqcdn.com'] },
  { name: 'CNBC', category: 'market', region: 'international', url: 'https://www.cnbc.com/id/10000664/device/rss/rss.html',
    imageDomains: ['cnbc.com', 'cnbcfm.com'] },
  { name: '미국 연방준비제도', category: 'macro', region: 'international', url: 'https://www.federalreserve.gov/feeds/press_monetary.xml' },
  { name: '미국 노동통계국', category: 'macro', region: 'international', url: 'https://www.bls.gov/feed/cpi.rss' },
  { name: '유럽중앙은행', category: 'macro', region: 'international', url: 'https://www.ecb.europa.eu/rss/press.html' },
].filter(({ enabled }) => enabled !== false);

const newsFilters = ['domestic', 'international', 'market', 'macro'];
const matchesFilter = (item, filter) => filter === 'all' || item.region === filter || item.category === filter;

function articleRegion(source, title) {
  // 연합뉴스 마켓+는 국내외 기사 혼합 피드입니다. 해외 시장·국가가 제목 앞에 명시된 기사를 분류합니다.
  const overseas = /^(?:\[)?(?:뉴욕\s*(?:증시|유가|채권|환시)|유럽\s*증시|아시아\s*증시|해외\s*(?:주식|증시)|나스닥|월가|닛케이|(?:미국|중국|일본|유럽|인도|영국|글로벌)(?=[\s,·:])|[美中日英獨佛](?=[\s,·:]))/u;
  return source.name === '연합뉴스' && overseas.test(title) ? 'international' : source.region;
}

const configuredSeconds = Number(process.env.NEWS_POLL_SECONDS || 60);
export const newsPollSeconds = Number.isInteger(configuredSeconds) && configuredSeconds >= 30 && configuredSeconds <= 3600
  ? configuredSeconds : 60;
const cache = new Map();
const archiveDir = new URL('../.news-data/', import.meta.url);
const archiveFile = new URL('articles.json', archiveDir);
const archiveTemp = new URL('articles.tmp', archiveDir);
const activeSources = new Map(sources.map((source) => [source.name, source]));
const rssHeaders = { 'User-Agent': 'Mozilla/5.0 (compatible; ChartReview RSS reader)' };
let archiveRequest;
let archiveDirty = false;
let archiveWrite;
let refreshRequest;
let nextCheck = 0;

function articleUrl(value, base) {
  try {
    const url = new URL(value, base);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) {
      url.hash = '';
      return url.href;
    }
  } catch { return null; }
  return null;
}

function publisherImage(value, base, source) {
  if (!value) return null;
  const address = articleUrl(value, base);
  if (!address) return null;
  const url = new URL(address);
  const domains = source.imageDomains ?? [new URL(source.url).hostname];
  if (url.protocol !== 'https:' || url.port || !domains.some((domain) =>
    url.hostname === domain || url.hostname.endsWith(`.${domain}`))) return null;
  if (url.hostname === 'r.yna.co.kr' && url.pathname.startsWith('/global/home/')) return null;
  return url.href;
}

export function parseNewsFeed(xml, source) {
  const parser = sax.parser(true);
  const articles = [];
  let depth = 0;
  let itemDepth = 0;
  let item;
  let field;
  const fields = new Set(['title', 'link', 'pubdate', 'date', 'published', 'updated']);
  const tagName = ({ name }) => name.toLowerCase().split(':').at(-1);
  parser.ondoctype = () => { throw new Error('RSS 문서 형식 오류'); };
  parser.onopentag = (tag) => {
    depth++;
    const name = tagName(tag);
    if (!item && (name === 'item' || name === 'entry')) {
      item = {};
      itemDepth = depth;
    } else if (item && depth === itemDepth + 1 && fields.has(name)) {
      const { href, rel, type } = tag.attributes;
      if (name === 'link' && href) {
        if (!rel || rel === 'alternate') item.link ||= href;
        if (rel === 'enclosure' && type?.startsWith('image/')) item.imageUrl ||= publisherImage(href, source.url, source);
      } else {
        field = name;
        item[field] = '';
      }
    } else if (item && depth > itemDepth) {
      const { type, medium, url, href } = tag.attributes;
      const mediaTag = tag.name.toLowerCase();
      if (mediaTag === 'media:thumbnail' || ((name === 'enclosure' || mediaTag === 'media:content') &&
          (type?.startsWith('image/') || medium === 'image'))) {
        item.imageUrl ||= publisherImage(url ?? href, source.url, source);
      }
    }
  };
  parser.ontext = parser.oncdata = (value) => {
    if (field) item[field] += value;
  };
  parser.onclosetag = () => {
    if (item && depth === itemDepth) {
      const title = item.title?.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 350);
      const link = item.link?.trim();
      const url = link && articleUrl(link, source.url);
      const published = Date.parse(item.pubdate || item.published || item.date || item.updated);
      if (title && url && Number.isFinite(published)) {
        articles.push({ title, url, publishedAt: new Date(published).toISOString(), source: source.name, category: source.category,
          region: articleRegion(source, title), imageUrl: item.imageUrl ?? null });
      }
      item = null;
    }
    if (depth === itemDepth + 1) field = null;
    depth--;
  };
  parser.write(xml).close();
  return articles.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 20);
}

async function refreshFeed(source) {
  const saved = cache.get(source.url);
  try {
    const headers = { ...rssHeaders };
    if (saved?.etag) headers['If-None-Match'] = saved.etag;
    if (saved?.lastModified) headers['If-Modified-Since'] = saved.lastModified;
    const response = await fetch(source.url, { headers, redirect: 'error', signal: AbortSignal.timeout(6500) });
    const checkedAt = new Date().toISOString();
    if (response.status === 304 && saved) {
      cache.set(source.url, { ...saved, checkedAt, unavailable: false });
      return;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const decoder = new TextDecoder();
    let length = 0;
    let xml = '';
    for await (const chunk of response.body) {
      length += chunk.byteLength;
      if (length > 1_000_000) throw new Error('RSS 크기 제한 초과');
      xml += decoder.decode(chunk, { stream: true });
    }
    const articles = parseNewsFeed(xml + decoder.decode(), source);
    if (!articles.length) throw new Error('뉴스 항목 미제공');
    cache.set(source.url, { articles, checkedAt, unavailable: false,
      etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified') });
  } catch {
    cache.set(source.url, { ...saved, unavailable: true });
  }
}

function readArchive() {
  archiveRequest ??= readFile(archiveFile, 'utf8').then((text) => new Map(JSON.parse(text).map((item) => {
    const source = activeSources.get(item.source);
    const article = source && !item.region ? { ...item, region: articleRegion(source, item.title) } : item;
    return [item.url, article];
  })))
    .catch((error) => {
      if (error.code === 'ENOENT') return new Map();
      archiveRequest = null;
      throw error;
    });
  return archiveRequest;
}

const newestFirst = (a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.url.localeCompare(b.url);
const activeArticles = (archive) => [...archive.values()].filter(({ source }) => activeSources.has(source)).sort(newestFirst);
const homeArticles = (articles, count) => [...new Set(newsFilters.flatMap((filter) =>
  articles.filter((item) => matchesFilter(item, filter)).slice(0, count)))].sort(newestFirst);

async function discoverImage(article) {
  const publisher = activeSources.get(article.source);
  const url = new URL(article.url);
  // Fetch metadata only from the configured publisher, never from arbitrary feed links or redirects.
  if (url.protocol !== 'https:' || url.port || url.hostname !== new URL(publisher.url).hostname) return null;
  const response = await fetch(url, { headers: rssHeaders, redirect: 'error', signal: AbortSignal.timeout(4000) });
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return null;

  const decoder = new TextDecoder();
  let head = '';
  for await (const chunk of response.body) {
    head += decoder.decode(chunk, { stream: true });
    if (/<\/head\s*>/i.test(head) || head.length >= 192_000) break;
  }
  for (const tag of head.split(/<\/head\s*>/i, 1)[0].match(/<meta\b[^>]*>/gi) ?? []) {
    const attributes = Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)]
      .map(([, key, , value]) => [key.toLowerCase(), value]));
    if (['og:image', 'twitter:image'].includes(attributes.property ?? attributes.name)) {
      const image = publisherImage(attributes.content?.replaceAll('&amp;', '&'), article.url, publisher);
      if (image) return image;
    }
  }
  return null;
}

async function refreshArchive(archive) {
  await Promise.all(sources.map(refreshFeed));
  for (const { articles = [] } of cache.values()) {
    for (const item of articles) {
      const previous = archive.get(item.url);
      const next = { ...previous, ...item, imageUrl: item.imageUrl ?? previous?.imageUrl ?? null };
      if (previous?.title !== item.title) delete next.titleKo;
      if (!previous || ['title', 'publishedAt', 'source', 'category', 'region', 'imageUrl'].some((field) => next[field] !== previous[field])) {
        archive.set(item.url, next);
        archiveDirty = true;
      }
    }
  }

  const featured = homeArticles(activeArticles(archive), 6);
  await Promise.all(featured.filter((item) => !item.imageUrl && !item.imageChecked).map(async (item) => {
    try {
      item.imageUrl = await discoverImage(item);
      item.imageChecked = true;
      archiveDirty = true;
    } catch { /* Keep the gradient when publisher metadata is unavailable. */ }
  }));

  await saveArchive(archive);
}

async function saveArchive(archive) {
  while (archiveWrite) await archiveWrite;
  if (!archiveDirty) return;

  const snapshot = JSON.stringify([...archive.values()]);
  archiveDirty = false;
  archiveWrite = (async () => {
    try {
      await mkdir(archiveDir, { recursive: true });
      await writeFile(archiveTemp, snapshot, { mode: 0o600 });
      await rename(archiveTemp, archiveFile);
    } catch (error) {
      archiveDirty = true;
      console.error('뉴스 목록 저장 실패', error.code || error.name);
    }
  })().finally(() => { archiveWrite = null; });
  await archiveWrite;
}

async function collectedNews() {
  const archive = await readArchive();
  if (!refreshRequest && Date.now() >= nextCheck) {
    nextCheck = Date.now() + newsPollSeconds * 1000;
    refreshRequest = refreshArchive(archive).finally(() => { refreshRequest = null; });
  }
  await refreshRequest;
  return archive;
}

async function translateArticles(articles, archive) {
  await Promise.all(articles.map(async ({ title, titleKo, url }) => {
    if (titleKo) return;
    const translated = await translateEnglishTitle(title);
    const current = archive.get(url);
    if (translated && current?.title === title && !current.titleKo) {
      current.titleKo = translated;
      archiveDirty = true;
    }
  }));
  await saveArchive(archive);
}

const displayArticle = (archive, item) => {
  const { imageChecked, ...article } = archive.get(item.url) ?? item;
  return article;
};

export async function getMarketNews() {
  const archive = await collectedNews();
  const articles = activeArticles(archive);
  await translateArticles(homeArticles(articles, 6), archive);
  return {
    articles: homeArticles(articles, 20).map((item) => displayArticle(archive, item)),
    sources: sources.map(({ name, category, region, url }) => ({ name, category, region, checkedAt: cache.get(url)?.checkedAt ?? null,
      unavailable: cache.get(url)?.unavailable ?? false })),
    pollSeconds: newsPollSeconds,
  };
}

export async function newsArchive(category = 'all', page = 1) {
  const pageSize = 20;
  if (!(category === 'all' || newsFilters.includes(category)) || !Number.isSafeInteger(page) || page < 1) {
    throw Object.assign(new Error('뉴스 분류 또는 페이지 번호를 확인하세요.'), { status: 400 });
  }
  const archive = await collectedNews();
  const articles = activeArticles(archive).filter((item) => matchesFilter(item, category));
  const pageCount = Math.max(1, Math.ceil(articles.length / pageSize));
  const current = Math.min(page, pageCount);
  const visible = articles.slice((current - 1) * pageSize, current * pageSize);
  await translateArticles(visible, archive);
  return { articles: visible.map((item) => displayArticle(archive, item)),
    page: current, pageCount, total: articles.length };
}
