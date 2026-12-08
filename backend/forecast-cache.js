import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { sessionDate } from './session-dates.js';

const location = new URL('../ml/.data/', import.meta.url);
const destination = new URL('forecast-daily.json', location);
const temporary = new URL('forecast-daily.tmp', location);

export async function readForecastCache() {
  try { return JSON.parse(await readFile(destination, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return {};
}

export async function createForecastCache() {
  let cache = await readForecastCache();
  return async (stock, client) => {
    const key = `${stock.exchange}:${stock.symbol}`;
    const today = sessionDate(Date.now(), stock.exchange);
    if (cache[key]?.checkedDate === today) return false;
    const bars = await client.candles(stock, '1d', 360, { adjusted: true });
    const finalized = bars.map(({ start, close }) => ({ date: sessionDate(start, stock.exchange), close }))
      .filter(({ date }) => date < today);
    if (!finalized.length) throw new Error('확정 수정주가 일봉이 없습니다.');
    const next = { ...cache, [key]: { checkedDate: today, bars: finalized } };
    await mkdir(location, { recursive: true });
    await writeFile(temporary, JSON.stringify(next), { mode: 0o600 });
    await rename(temporary, destination);
    cache = next;
    return true;
  };
}
