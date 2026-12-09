const translatorUrl = 'https://translate.googleapis.com/translate_a/single';
const koreanText = /\p{Script=Hangul}/u;
const requests = new Map();
const requestLanes = Array(4).fill(Promise.resolve());
let nextLane = 0;
let retryAt = 0;

async function fetchTranslation(title) {
  if (Date.now() < retryAt) return null;
  try {
    const url = new URL(translatorUrl);
    url.search = new URLSearchParams({ client: 'gtx', sl: 'auto', tl: 'ko', dt: 't', q: title });
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3500) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const [segments, , detectedLanguage] = await response.json();
    if (detectedLanguage !== 'en' || !Array.isArray(segments)) return null;
    const translated = segments.map((part) => typeof part?.[0] === 'string' ? part[0] : '').join('').trim();
    return koreanText.test(translated) ? translated : null;
  } catch {
    retryAt = Date.now() + 60_000;
    return null;
  }
}

export function translateEnglishTitle(title) {
  if (!/[a-z]{2}/i.test(title) || koreanText.test(title)) return null;
  const existingRequest = requests.get(title);
  if (existingRequest) return existingRequest;

  const lane = nextLane;
  nextLane = (nextLane + 1) % requestLanes.length;
  const request = requestLanes[lane].then(() => fetchTranslation(title)).finally(() => requests.delete(title));
  requestLanes[lane] = request;
  requests.set(title, request);
  return request;
}
