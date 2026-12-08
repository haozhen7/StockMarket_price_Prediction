import { readFile } from 'node:fs/promises';

const zone = (exchange) => exchange === 'KRX' ? 'Asia/Seoul' : 'America/New_York';
const zones = ['Asia/Seoul', 'America/New_York'];
const formatters = Object.fromEntries(zones.map((timeZone) => [timeZone,
  new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })]));
const offsets = Object.fromEntries(zones.map((timeZone) => [timeZone,
  new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })]));
const newYorkHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' });

export function sessionDate(timestamp, exchange) {
  return formatters[zone(exchange)].format(timestamp);
}

export function quoteSessionDate(timestamp, exchange) {
  // The US overnight session starts at 20:00 ET and belongs to the following session.
  const overnight = exchange !== 'KRX' && Number(newYorkHour.format(timestamp)) >= 20;
  return sessionDate(overnight ? timestamp + 4 * 60 * 60_000 : timestamp, exchange);
}

function sessionTime(session, exchange, time) {
  const close = Date.parse(session.close);
  const offset = offsets[zone(exchange)].formatToParts(close).find(({ type }) => type === 'timeZoneName').value;
  return Date.parse(`${session.date}T${time}${offset.slice(3)}`);
}

export function sessionOpen(session, exchange) {
  return session.open ? Date.parse(session.open) : sessionTime(session, exchange, exchange === 'KRX' ? '09:00' : '09:30');
}

export function dailyBarReadyAt(session, exchange) {
  // Give the provider time to publish the daily bar after evening trading.
  return Math.max(sessionTime(session, exchange, '20:15'), Date.parse(session.close) + 15 * 60_000);
}

export async function readTradingCalendar() {
  return JSON.parse(await readFile(new URL('../ml/.data/trading-sessions.json', import.meta.url), 'utf8'));
}
