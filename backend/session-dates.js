const formatters = Object.fromEntries(['Asia/Seoul', 'America/New_York'].map((timeZone) => [timeZone,
  new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })]));

export function sessionDate(timestamp, exchange) {
  return formatters[exchange === 'KRX' ? 'Asia/Seoul' : 'America/New_York'].format(timestamp);
}
