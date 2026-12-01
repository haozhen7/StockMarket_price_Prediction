import { mkdir, writeFile, rename } from 'node:fs/promises';
import { createDatabase } from '../backend/db.js';
import { createTossClient } from '../backend/sync-toss.js';
import { calculateIndicators } from '../backend/indicators.js';

const asOf = new Date(process.argv[2] ?? Date.now());
const limit = 30_000;
const directory = new URL('./.data/', import.meta.url);
const output = new URL('toss-adjusted-daily.json', directory);
const temporary = new URL('toss-adjusted-daily.json.tmp', directory);
const dates = Object.fromEntries(['Asia/Seoul', 'America/New_York'].map((timeZone) => [timeZone,
  new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })]));

async function main() {
  const id = process.env.TOSS_CLIENT_ID?.trim();
  const secret = process.env.TOSS_CLIENT_SECRET?.trim();
  if (!id || !secret) throw new Error('로컬 .env에 토스증권 키를 입력하세요.');
  if (!Number.isFinite(asOf.getTime()) || asOf > new Date()) throw new Error('현재까지의 과거 기준 시각을 사용하세요.');
  const database = createDatabase();
  if (!database) throw new Error('로컬 MySQL 접속 정보를 확인하세요.');
  let stocks;
  try {
    [stocks] = await database.query("SELECT exchange, symbol, name FROM stocks WHERE exchange IN ('KRX', 'NASDAQ', 'NYSE') ORDER BY exchange, symbol");
  } finally {
    await database.end();
  }
  if (!stocks.length) throw new Error('수집할 등록 종목이 없습니다.');

  const client = createTossClient(id, secret);
  const snapshot = { source: 'Toss Securities adjusted 1d', asOfUtc: asOf.toISOString(), limit, stocks: [] };
  for (const stock of stocks) {
    const formatter = dates[stock.exchange === 'KRX' ? 'Asia/Seoul' : 'America/New_York'];
    const boundary = formatter.format(asOf);
    const candles = await client.candles(stock, '1d', limit, { before: asOf.toISOString(), adjusted: true });
    const finalized = candles.map((bar) => ({ ...bar, date: formatter.format(bar.start) })).filter(({ date }) => date < boundary);
    if (!finalized.length) throw new Error(`${stock.symbol}: 완료된 일봉이 없습니다.`);
    if (finalized.some(({ close }) => close <= 0)) throw new Error(`${stock.symbol}: 거래 기준 가격이 0 이하인 행이 있습니다.`);
    const indicators = calculateIndicators(finalized.map(({ close }) => close));
    const bars = finalized.map(({ date, open, high, low, close, volume }, index) => {
      const { rsi, bands } = indicators[index];
      return { date, open, high, low, close, volume, rsi, bb_lower: bands?.lower ?? null, bb_upper: bands?.upper ?? null };
    });
    snapshot.stocks.push({ ...stock, bars });
    console.log(`${stock.symbol}: ${bars.length}행 · ${bars[0].date} ~ ${bars.at(-1).date}`);
  }
  await mkdir(directory, { recursive: true });
  await writeFile(temporary, JSON.stringify(snapshot), { mode: 0o600 });
  await rename(temporary, output);
  console.log(`저장 완료: ${snapshot.stocks.length}개 종목, ${snapshot.stocks.reduce((sum, stock) => sum + stock.bars.length, 0)}행`);
}

main().catch((error) => {
  console.error(error.code || error.message);
  process.exitCode = 1;
});
