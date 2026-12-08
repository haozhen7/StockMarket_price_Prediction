import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';

const directory = new URL('../ml/.data/', import.meta.url);
const file = new URL('stock-catalog.json', directory);
const temporary = new URL('stock-catalog.tmp', directory);
const markets = ['KOSPI', 'KOSDAQ', 'NYSE', 'NASDAQ', 'AMEX', 'KR_ETC', 'US_ETC'];
const koreanMarkets = new Set(['KOSPI', 'KOSDAQ', 'KR_ETC']);
const key = (stock) => `${stock.exchange}:${stock.symbol}`;
const normalize = (value) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
let cached;
let lastRefreshAttempt;

export async function readStockCatalog() {
  try {
    const { mtimeMs } = await stat(file);
    if (cached?.mtimeMs !== mtimeMs) {
      const snapshot = JSON.parse(await readFile(file, 'utf8'));
      cached = { ...snapshot, mtimeMs, byKey: new Map(snapshot.stocks.map((stock) => [key(stock), stock])) };
    }
    return cached;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

export async function refreshStockCatalog(client, signal) {
  const now = Date.now();
  if (now - lastRefreshAttempt < 300_000) return;
  const previous = await readStockCatalog();
  if (previous && now - Date.parse(previous.updatedAt) < 86_400_000) return;
  lastRefreshAttempt = now;

  const stocks = new Map();
  for (const market of markets) {
    if (signal.aborted) return;
    const rows = await client.listing(market);
    const exchange = koreanMarkets.has(market) ? 'KRX' : market;
    for (const row of rows) {
      if (typeof row.symbol !== 'string' || !/^[a-z0-9._-]{1,32}$/i.test(row.symbol) ||
          typeof row.name !== 'string' || !row.name.trim()) continue;
      const stock = { exchange, market, symbol: row.symbol.toUpperCase(), name: row.name, securityType: row.securityType ?? null };
      if (!stocks.has(key(stock))) stocks.set(key(stock), stock);
    }
  }
  if (!stocks.size) throw new Error('토스증권 종목 목록이 비어 있습니다.');

  // The listing includes local names. Fetch English aliases in symbol batches.
  const symbols = [...new Set([...stocks.values()].filter((stock) => stock.exchange !== 'KRX').map((stock) => stock.symbol))];
  const aliases = new Map();
  try {
    for (let i = 0; i < symbols.length; i += 200) {
      if (signal.aborted) return;
      for (const row of await client.stockDetails(symbols.slice(i, i + 200))) {
        if (typeof row.symbol === 'string' && typeof row.englishName === 'string' && row.englishName.trim()) {
          aliases.set(row.symbol.toUpperCase(), row.englishName);
        }
      }
    }
  } catch (error) {
    console.error('영문 종목명 일부 수집 실패', error.code || error.message);
  }
  if (signal.aborted) return;
  const rows = [...stocks.values()].map((stock) => ({ ...stock, englishName: aliases.get(stock.symbol) ?? null }));
  await mkdir(directory, { recursive: true });
  await writeFile(temporary, JSON.stringify({ updatedAt: new Date().toISOString(), stocks: rows }), { mode: 0o600 });
  await rename(temporary, file);
  console.log(`토스증권 검색용 종목 ${rows.length}개 수집 완료`);
}

function rank(stock, term) {
  const symbol = normalize(stock.symbol);
  const names = [stock.name, stock.englishName, stock.trackedName].filter(Boolean).map(normalize);
  if (symbol === term) return 0;
  if (names.includes(term)) return 1;
  if (symbol.startsWith(term)) return 2;
  if (names.some((name) => name.startsWith(term))) return 3;
  return [symbol, ...names].some((value) => value.includes(term)) ? 4 : -1;
}

export async function searchStockCatalog(database, query) {
  const [catalog, [trackedRows]] = await Promise.all([
    readStockCatalog(), database.execute('SELECT exchange, symbol, name FROM stocks ORDER BY exchange, symbol'),
  ]);
  const term = normalize(query);
  const tracked = trackedRows.map((stock) => ({ ...stock, ...catalog?.byKey.get(key(stock)), trackedName: stock.name, tracked: true }));
  if (!term) return { results: query ? [] : tracked.slice(0, 15), catalogReady: Boolean(catalog) };
  const stocks = new Map(catalog?.byKey);
  for (const stock of tracked) stocks.set(key(stock), stock);
  const results = [...stocks.values()].map((stock) => ({ stock, score: rank(stock, term) }))
    .filter(({ score }) => score >= 0)
    .sort((a, b) => a.score - b.score || Number(Boolean(b.stock.tracked)) - Number(Boolean(a.stock.tracked)) ||
      a.stock.symbol.localeCompare(b.stock.symbol))
    .slice(0, 15).map(({ stock }) => ({ ...stock, tracked: Boolean(stock.tracked) }));
  return { results, catalogReady: Boolean(catalog) };
}
