import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { priorQuarter, withQuarterChanges } from './investor-changes.js';

const managers = new Map([
  ['ackman', '0002026053-pershing-square-inc'],
  ['druckenmiller', '0001536411-duquesne-family-office-llc'],
  ['wood', '0001697748-ark-investment-management-llc'],
  ['dalio', '0001350694-bridgewater-associates-lp'],
  ['burry', '0001649339-scion-asset-management-llc'],
]);
const funds = new Map([
  ['lynch', 'https://stockanalysis.com/quote/mutf/FMAGX/holdings/'],
  ['bogle', 'https://stockanalysis.com/etf/voo/holdings/'],
]);
const snapshot = new URL('./investor-snapshot.json', import.meta.url);

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(9000) });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.text();
}

function plain(value) {
  return value.replace(/<[^>]*>/g, '').replaceAll('&amp;', '&').replaceAll('&#39;', "'").trim();
}

export function quarterlyReports(html) {
  const reports = new Map();
  const additions = new Map();
  // Rows are newest first. Combine later additions with the most recent full
  // filing for a quarter, never with a different quarter or an older restatement.
  for (const [row] of html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(match => plain(match[1]));
    const kind = cells[4];
    if (!['13F-HR', 'RESTATEMENT', 'NEW HOLDINGS'].includes(kind)) continue;
    const date = /data-order="(\d{4}-\d{2}-\d{2})"/.exec(row)?.[1];
    const path = /href="(\/13f\/(\d{18})-[a-z0-9-]+)"/.exec(row);
    if (!date || !path || path[2] !== cells[6]) throw new Error('13F 목록 형식 오류');
    if (reports.has(date)) continue;
    const item = { date, accession: path[2], source: 'https://13f.info' + path[1], count: Number(cells[1].replaceAll(',', '')) };
    if (kind === 'NEW HOLDINGS') {
      if (!additions.has(date)) additions.set(date, []);
      additions.get(date).push(item);
      continue;
    }
    reports.set(date, { ...item, additions: additions.get(date) ?? [] });
    if (reports.size === 2) break;
  }
  const current = reports.values().next().value;
  if (!current) throw new Error('13F 보고서를 찾을 수 없습니다.');
  return [current, reports.get(priorQuarter(current.date))];
}

export function latestReport(html) {
  return quarterlyReports(html)[0];
}

export function filingHoldings(report, entries) {
  if (!entries.length || entries.length !== report.count) throw new Error('13F 항목 수 불일치');
  const securities = new Map();
  const options = [];
  for (const [symbol, issuer, type, cusip, value, , shares, , option] of entries) {
    if (!issuer || !cusip || !Number.isFinite(value) || value < 0 || !Number.isFinite(shares) || shares < 0) throw new Error('13F 형식 오류');
    const ticker = symbol || cusip;
    if (option) {
      if (!['call', 'put'].includes(option)) throw new Error('옵션 유형 오류');
      options.push({ ticker, option });
    } else {
      if (!shares) continue;
      const existing = securities.get(cusip);
      if (existing) {
        existing.shares += shares;
        existing.value += value;
      } else {
        securities.set(cusip, { cusip, ticker, name: issuer + (symbol ? '' : ' ' + type), shares, value });
      }
    }
  }
  const holdings = [...securities.values()];
  // 13f.info reports thousands of dollars. Options reference notional amounts.
  const total = holdings.reduce((sum, item) => sum + item.value, 0);
  if (!total) throw new Error('13F 평가액 누락');
  for (const item of holdings) item.weight = item.value * 100 / total;
  holdings.sort((a, b) => b.weight - a.weight);
  return { date: report.date, source: report.source, holdings, options };
}

export function fundHoldings(source, html) {
  const dateText = /Top 25 Holdings\s+(?:As of|Updated) ([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(
    html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  )?.[1];
  if (!dateText) throw new Error('펀드 기준일 누락');
  const date = new Date(dateText + ' UTC').toISOString().slice(0, 10);
  const holdings = [];
  for (const [row] of html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
    const [rank, ticker, name, percent, units] = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m => plain(m[1]));
    if (Number(rank) !== holdings.length + 1) continue;
    const weight = Number(percent?.replace('%', ''));
    const shares = Number(units?.replaceAll(',', ''));
    if (!ticker || !name || !percent?.endsWith('%') || !(weight > 0) || !(shares > 0)) throw new Error('펀드 비중 오류');
    holdings.push({ ticker, name, weight, shares });
    if (holdings.length === 25) break;
  }
  // Keep the fund weights as published. The top 25 are only part of the fund.
  if (holdings.length !== 25 || holdings.reduce((sum, h) => sum + h.weight, 0) > 100) throw new Error('펀드 자료 불완전');
  return { date, source, holdings };
}

async function readQuarter(report, saved) {
  if (!report) return null;
  const additions = report.additions.map(item => item.source);
  if (saved?.source === report.source && saved.holdings[0]?.cusip &&
      JSON.stringify(saved.additions) === JSON.stringify(additions)) {
    const { previousQuarter, checkedAt, retryAt, ...unchanged } = saved;
    return unchanged;
  }
  const entries = [];
  for (const item of [report, ...report.additions]) {
    const { data } = JSON.parse(await download('https://13f.info/data/13f/' + item.accession));
    if (!Array.isArray(data) || data.length !== item.count) throw new Error('13F 항목 수 불일치');
    entries.push(...data);
  }
  const count = report.count + report.additions.reduce((n, item) => n + item.count, 0);
  return { ...filingHoldings({ ...report, count }, entries), additions };
}

async function fetchPortfolio(id, previous) {
  let result;
  if (funds.has(id)) {
    const url = funds.get(id);
    result = fundHoldings(url, await download(url));
  } else {
    const [current, prior] = quarterlyReports(await download('https://13f.info/manager/' + managers.get(id)));
    result = await readQuarter(current, previous);
    result.previousQuarter = await readQuarter(prior, previous?.date === prior?.date ? previous : previous?.previousQuarter);
  }
  if (previous && result.date < previous.date) throw new Error('이전 자료 수신');
  return { ...result, checkedAt: Date.now() };
}

const cache = new Map();
const pending = new Map();
let saved;

async function cachedPortfolio(id) {
  if (!managers.has(id) && !funds.has(id)) return null;
  saved ??= JSON.parse(await readFile(snapshot, 'utf8'));
  const data = cache.get(id) ?? saved[id];
  if (Date.now() < (data.retryAt ?? data.checkedAt + 86400000)) return data;
  if (!pending.has(id)) {
    const task = fetchPortfolio(id, data)
      .catch(() => ({ ...data, retryAt: Date.now() + 3600000 }))
      .then(next => { cache.set(id, next); return next; })
      .finally(() => pending.delete(id));
    pending.set(id, task);
  }
  // Don't hold up the page when a provider is slow.
  return Promise.race([pending.get(id), new Promise(resolve => setTimeout(resolve, 1200, data))]);
}

export async function investorPortfolio(id) {
  const portfolio = await cachedPortfolio(id);
  return portfolio && withQuarterChanges(id, portfolio);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const next = {};
  for (const id of [...managers.keys(), ...funds.keys()]) {
    next[id] = await fetchPortfolio(id);
    console.log(id, next[id].date, next[id].holdings.length, next[id].holdings[0].ticker);
  }
  await writeFile(snapshot, JSON.stringify(next, null, 2) + '\n');
}
