import { createDatabase } from '../backend/db.js';
import { calculateIndicators } from '../backend/indicators.js';

const database = createDatabase();
const cutoff = new Date(process.argv[2] ?? Date.now());
const mysqlTime = (date) => date.toISOString().slice(0, 19).replace('T', ' ');
const formatters = ['Asia/Seoul', 'America/New_York'].map((timeZone) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }));

function sessionDate(openTime, exchange) {
  const formatter = formatters[exchange === 'KRX' ? 0 : 1];
  const utc = new Date(openTime.replace(' ', 'T') + 'Z');
  const parts = Object.fromEntries(formatter.formatToParts(utc).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

try {
  if (!database) throw new Error('로컬 .env의 MySQL 접속 설정을 확인하세요.');
  if (!Number.isFinite(cutoff.getTime()) || cutoff > new Date()) throw new Error('현재 시각 이전의 데이터 기준 시각을 사용하세요.');
  // 수집기의 close_time_utc는 거래소 날짜 구간의 종료 경계입니다.
  const [rows] = await database.execute(`
    SELECT s.exchange, s.symbol, s.name, c.open_time_utc, c.close_price
    FROM stocks AS s JOIN candles AS c ON c.stock_id = s.id
    WHERE c.candle_interval = '1d' AND c.close_time_utc <= ?
      AND s.exchange IN ('KRX', 'NASDAQ', 'NYSE')
    ORDER BY s.exchange, s.symbol, c.open_time_utc
  `, [mysqlTime(cutoff)]);

  const groups = new Map();
  for (const row of rows) {
    const key = `${row.exchange}:${row.symbol}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  const data = [];
  for (const group of groups.values()) {
    const closes = group.map(({ close_price }) => Number(close_price));
    if (closes.some((price) => !Number.isFinite(price) || price <= 0)) {
      throw new Error('유효하지 않은 종가가 있어 학습용 추출을 중단했습니다.');
    }
    const indicators = calculateIndicators(closes);
    for (let i = 0; i < group.length; i++) {
      const { exchange, symbol, name, open_time_utc } = group[i];
      const { rsi, bands } = indicators[i];
      data.push({
        exchange, symbol, name,
        date: sessionDate(open_time_utc, exchange),
        close: closes[i], rsi,
        bb_lower: bands?.lower ?? null,
        bb_upper: bands?.upper ?? null,
      });
    }
  }
  process.stdout.write(JSON.stringify({ asOfUtc: cutoff.toISOString(), bars: data }));
} catch (error) {
  console.error(error.code || error.message);
  process.exitCode = 1;
} finally {
  await database?.end();
}
