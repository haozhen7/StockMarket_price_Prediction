import { minUsMarketValue, readClosedVolume } from './volume-leaders.js';

const markets = ['KR', 'US'];
const investorMarkets = ['KOSPI', 'KOSDAQ'];
const investors = ['foreigner', 'individual', 'institution'];
const lastRankings = new Map();

async function providerJson(url, timeout) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export async function homeMarketVolumes(now = Date.now()) {
  return Promise.all(markets.map(async (country) => {
    try {
      const url = new URL('/volume-leaders', process.env.COLLECTOR_URL || 'http://127.0.0.1:8770');
      url.searchParams.set('country', country);
      const result = await providerJson(url, 45_000);
      lastRankings.set(country, result);
      return result;
    } catch {
      const saved = [lastRankings.get(country), await readClosedVolume(country).catch(() => null)]
        .find((result) => result?.stocks.length && now < result.nextOpen);
      if (saved) {
        const phase = saved.phase === 'open' && now >= saved.close ? 'closing' : saved.phase;
        return { ...saved, phase, stale: phase !== 'closed' };
      }
      return { country, phase: 'unavailable', date: null, stocks: [],
        minimumMarketValueUsd: country === 'US' ? minUsMarketValue : null };
    }
  }));
}

function netBuy(group) {
  const buy = group?.buyAmount;
  const sell = group?.sellAmount;
  if (!/^\d+$/.test(buy ?? '') || !/^\d+$/.test(sell ?? '')) return null;
  const amounts = [Number(buy), Number(sell)];
  return amounts.every(Number.isSafeInteger) ? amounts[0] - amounts[1] : null;
}

export async function tossInvestorFlows(client, date) {
  const records = await Promise.allSettled(investorMarkets.map((market) => client.investorTrading(market, date)));
  const markets = records.map((result, index) => {
    const record = result.status === 'fulfilled' && result.value?.date === date ? result.value : null;
    return {
      market: investorMarkets[index],
      updatedAt: Number.isFinite(Date.parse(record?.updatedAt)) ? record.updatedAt : null,
      net: Object.fromEntries(investors.map((investor) => [investor, netBuy(record?.[investor])])),
      unavailable: result.status === 'rejected',
    };
  });
  const total = Object.fromEntries(investors.map((investor) => {
    const [kospi, kosdaq] = markets.map(({ net }) => net[investor]);
    return [investor, kospi !== null && kosdaq !== null ? kospi + kosdaq : null];
  }));
  return { date, total, markets };
}

export async function homeInvestorFlows() {
  const url = new URL('/investor-flows', process.env.COLLECTOR_URL || 'http://127.0.0.1:8770');
  try {
    return await providerJson(url, 18_000);
  } catch {
    throw Object.assign(new Error('국내장 투자자별 수급을 불러오지 못했습니다.'), { status: 503 });
  }
}
