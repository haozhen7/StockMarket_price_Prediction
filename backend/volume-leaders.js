import { readFile, rename, writeFile } from 'node:fs/promises';
import { sessionDate } from './session-dates.js';
import { readStockCatalog } from './stock-catalog.js';

const minute = 60_000;
const refreshMs = 30_000;
export const minUsMarketValue = 1_000_000_000;
const securityTypes = new Set(['STOCK', 'FOREIGN_STOCK', 'DEPOSITARY_RECEIPT', 'REIT', 'ETF', 'FOREIGN_ETF']);
const symbolPattern = /^[a-z0-9.-]{1,32}$/i;
const volumeFile = (country, suffix = 'json') => new URL(`../ml/.data/volume-${country}.${suffix}`, import.meta.url);

export async function readClosedVolume(country) {
  try {
    const value = JSON.parse(await readFile(volumeFile(country), 'utf8'));
    return value?.country === country && value.phase === 'closed' && value.stocks?.length ? value : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function saveClosedVolume(country, result) {
  const temporary = volumeFile(country, 'tmp');
  await writeFile(temporary, JSON.stringify(result), { mode: 0o600 });
  await rename(temporary, volumeFile(country));
}

export function volumeSession(schedule, country, now) {
  const sessions = Object.values(schedule).flatMap((item) => {
    const regular = country === 'KR' ? item?.integrated?.regularMarket : item?.regularMarket;
    const open = Date.parse(regular?.startTime);
    const close = Date.parse(regular?.endTime);
    return item?.date && open < close ? [{ date: item.date, open, close }] : [];
  }).sort((a, b) => a.open - b.open);
  const current = sessions.findLast(({ open }) => open <= now);
  if (!current) throw new Error('정규장 운영 일정을 확인할 수 없습니다.');
  return { ...current, nextOpen: sessions.find(({ open }) => open > now)?.open ?? null };
}

export function regularMinuteBars(bars, open, through) {
  // Toss labels 1m candles by the end of [timestamp - 1m, timestamp).
  return bars.filter(({ start }) => start > open && start <= through);
}

function priceChange(close, previous) {
  return previous > 0 ? { change: close - previous, changePercent: (close / previous - 1) * 100 } :
    { change: null, changePercent: null };
}

async function candidates(client, country, state, phase) {
  const us = country === 'US';
  const [daily, intraday] = await Promise.all([
    client.volumeCandidates(country, us ? 60 : 12, '1d'),
    phase === 'open' ? client.volumeCandidates(country, us ? 20 : 8, 'realtime').catch(() => []) : [],
  ]);
  const symbols = [...new Set([...daily, ...intraday, ...(state.result?.stocks ?? [])].map(({ symbol }) => symbol)
    .filter((symbol) => typeof symbol === 'string' && symbolPattern.test(symbol)))];
  if (!us) return symbols;

  const missing = symbols.filter((symbol) => !state.details.has(symbol));
  if (missing.length) {
    const details = await client.stockDetails(missing);
    for (const stock of details) {
      const shares = Number(stock.sharesOutstanding);
      const eligible = stock.currency === 'USD' && stock.status === 'ACTIVE' && securityTypes.has(stock.securityType) &&
        Number.isSafeInteger(shares) && shares > 0;
      state.details.set(stock.symbol, eligible ? { ...stock, shares } : null);
    }
  }
  const currentPrices = new Map([...intraday, ...daily].map(({ symbol, price }) => [symbol, Number(price?.lastPrice)]));
  return symbols.filter((symbol) => {
    const shares = state.details.get(symbol)?.shares;
    const price = currentPrices.get(symbol);
    return shares && (!(price > 0) || price * shares >= minUsMarketValue);
  });
}

async function collectStock(client, stock, session, through, state) {
  const { symbol, exchange } = stock;
  const saved = state.totals.get(symbol);
  const since = saved?.asOf ?? session.open;
  if (since >= through) return saved;
  const bars = await client.candles(stock, '1m', Math.ceil((through - since) / minute), {
    before: new Date(through).toISOString(), since,
  });
  const current = regularMinuteBars(bars, since, through);
  const latest = current.at(-1);
  if (!latest) return saved;

  let previous = saved?.previous;
  if (previous === undefined) {
    try {
      const days = await client.candles(stock, '1d', 3, { before: new Date(session.open).toISOString() });
      previous = days.findLast(({ start }) => sessionDate(start, exchange) < session.date)?.close;
    } catch { /* Volume and current price are usable while the reference close is unavailable. */ }
  }
  const next = { close: latest.close, asOf: latest.start, previous,
    volume: current.reduce((sum, bar) => sum + bar.volume, saved?.volume ?? 0) };
  state.totals.set(symbol, next);
  return next;
}

async function collectLeaders(client, country, session, state, phase, now) {
  const through = Math.min(session.close, Math.floor(now / minute) * minute);
  if (through <= session.open) return { stocks: [], asOf: null, incomplete: false };
  const [symbols, catalog] = await Promise.all([candidates(client, country, state, phase), readStockCatalog()]);
  const us = country === 'US';
  const bySymbol = new Map(catalog?.stocks.filter(({ exchange }) => (exchange !== 'KRX') === us).map((stock) => [stock.symbol, stock]));
  const results = await Promise.allSettled(symbols.map(async (symbol) => {
    const detail = state.details.get(symbol);
    const { exchange, name, market } = bySymbol.get(symbol) ?? {
      exchange: us ? detail.market : 'KRX', name: detail?.name ?? symbol, market: detail?.market,
    };
    const stock = { symbol, exchange, name, market };
    const quote = await collectStock(client, stock, session, through, state);
    if (!quote || !(quote.volume > 0) || !(quote.close > 0)) return null;
    const marketValueUsd = us ? quote.close * detail.shares : null;
    if (us && marketValueUsd < minUsMarketValue) return null;
    return { ...stock, close: quote.close, volume: quote.volume, asOf: quote.asOf,
      ...priceChange(quote.close, quote.previous), ...(us && { marketValueUsd }) };
  }));
  const stocks = results.flatMap((result) => result.status === 'fulfilled' && result.value ? [result.value] : [])
    .sort((a, b) => b.volume - a.volume || a.symbol.localeCompare(b.symbol)).slice(0, 3);
  const asOf = stocks.length ? new Date(Math.max(...stocks.map((stock) => stock.asOf))).toISOString() : null;
  return { stocks, asOf, incomplete: results.some((result) => result.status === 'rejected') };
}

export function createVolumeLeaders(client) {
  const calendars = new Map();
  const states = new Map();
  const requests = new Map();

  async function sessionFor(country, now) {
    const localDay = sessionDate(now, country === 'KR' ? 'KRX' : 'US');
    let entry = calendars.get(country);
    if (entry?.localDay !== localDay || now >= entry.expires) {
      const previous = entry?.localDay === localDay ? entry.schedule : null;
      const schedule = await client.marketCalendar(country, localDay).catch((error) => {
        if (previous) return previous;
        throw error;
      });
      entry = { localDay, schedule, expires: now + 3_600_000 };
      calendars.set(country, entry);
    }
    return volumeSession(entry.schedule, country, now);
  }

  async function rankings(country, now) {
    const session = await sessionFor(country, now);
    const phase = now < session.close ? 'open' : now < session.close + minute ? 'closing' : 'closed';
    const meta = { country, ...session, scope: 'candidates', minimumMarketValueUsd: country === 'US' ? minUsMarketValue : null };
    let state = states.get(country);
    if (state?.date !== session.date) {
      const saved = phase === 'closed' ? await readClosedVolume(country).catch(() => null) : null;
      state = { date: session.date, totals: new Map(), details: new Map(), expires: 0, phase: null,
        result: saved?.date === session.date ? { ...saved, ...meta, phase: 'closed' } : null };
      states.set(country, state);
    }
    if (state.result?.phase === 'closed' || (state.phase === phase && now < state.expires)) return state.result;

    let result;
    try {
      const { stocks, asOf, incomplete } = await collectLeaders(client, country, session, state, phase, now);
      const ready = phase === 'closed' && !incomplete && stocks.length === 3 && Date.parse(asOf) >= session.close - minute;
      result = stocks.length ? { ...meta, stocks, asOf,
        phase: ready ? 'closed' : phase === 'open' ? 'open' : 'closing', stale: incomplete } : null;
      if (ready) {
        await saveClosedVolume(country, result).catch((error) => console.warn('마감 거래량 순위 저장 실패', country, error.code || error.name));
      }
    } catch (error) {
      console.warn('정규장 거래량 집계 지연', country, error.code || error.status || error.name);
    }
    state.result = result ?? { ...meta, stocks: [], asOf: null, ...state.result,
      phase: phase === 'open' ? 'open' : 'closing', stale: Boolean(state.result?.stocks.length) };
    state.expires = Date.now() + refreshMs;
    state.phase = phase;
    return state.result;
  }

  return function volumeLeaders(country, now = Date.now()) {
    if (!requests.has(country)) requests.set(country, rankings(country, now).finally(() => requests.delete(country)));
    return requests.get(country);
  };
}
