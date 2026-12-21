import { loadingWave } from './site-shell.js';
import { stockChartPath } from './stock-search.js';

const people = [
  {
    id: 'ackman', name: '빌 에크먼', english: 'Bill Ackman',
    strategy: '집중 투자와 주주 행동주의',
    description: '사업을 이해하기 쉽고 경쟁 우위가 오래가는 기업을 소수만 고릅니다. 필요할 때는 경영진에게 사업 구조나 자본 배분을 바꾸도록 제안합니다.',
    portfolio: '퍼싱 스퀘어', note: 'Pershing Square Inc.가 함께 신고한 운용사들의 보유분을 포함합니다.',
    credit: 'Senate Democrats', file: 'Valeant_Pharmaceuticals%27_Business_Model_(headshot).jpg', license: 'by/2.0',
  },
  {
    id: 'druckenmiller', name: '스탠리 드라켄밀러', english: 'Stanley Druckenmiller',
    strategy: '글로벌 매크로 투자',
    description: '금리와 환율, 시중에 풀린 돈의 흐름을 살펴 경기 변화를 예상합니다. 확신이 큰 기회에 집중하고, 전망이 달라지면 빠르게 비중을 조절합니다.',
    portfolio: '듀케인 패밀리 오피스', note: 'Duquesne Family Office의 공시입니다. 통화와 금리 거래 등은 이 차트에 포함되지 않습니다.',
    image: 'https://imageio.forbes.com/specials-images/imageserve/5d8a9ea218444200084e6e8b/0x0.jpg?format=jpg&crop=2663,2661,x1229,y6,safe&height=416&width=416&fit=bounds',
    credit: 'Forbes', link: 'https://www.forbes.com/profile/stanley-druckenmiller/',
  },
  {
    id: 'wood', name: '캐시 우드', english: 'Cathie Wood',
    strategy: '혁신 기술 성장주 투자',
    description: '인공지능과 로봇, 유전체 기술처럼 산업을 바꿀 기술을 연구합니다. 지금의 이익보다 앞으로 시장이 얼마나 커질지에 주목합니다.',
    portfolio: '아크 인베스트', note: 'ARK Investment Management가 여러 펀드에 걸쳐 보유한 종목을 합산한 분기 공시입니다.',
    credit: 'Caroline Wood', file: 'Cathie_Wood_ARK_Invest_Photo.jpg', license: 'by-sa/4.0',
  },
  {
    id: 'dalio', name: '레이 달리오', english: 'Ray Dalio',
    strategy: '경제 사이클과 위험 분산',
    description: '경기가 성장하거나 둔화할 때, 물가가 오르거나 내릴 때 각각 어떤 자산이 유리할지 살핍니다. 한 가지 경제 상황에 의존하지 않도록 위험을 나눕니다.',
    portfolio: '브리지워터 어소시에이츠', scope: '설립한 운용사',
    note: '달리오가 설립하고 운용 일선에서 물러난 뒤의 Bridgewater Associates 공시입니다.',
    credit: 'Web Summit', file: 'Web_Summit_2018_-_Forum_-_Day_2,_November_7_HM1_7481_(44858045925).jpg', license: 'by/2.0',
  },
  {
    id: 'lynch', name: '피터 린치', english: 'Peter Lynch',
    strategy: '생활 속에서 찾는 성장주',
    description: '일상에서 자주 찾게 되는 제품과 서비스에서 투자 아이디어를 얻습니다. 기업의 이익이 실제로 늘고 있는지, 성장에 비해 주가가 비싸지는 않은지 확인합니다.',
    portfolio: '피델리티 마젤란 펀드 · FMAGX', scope: '과거 운용 펀드',
    note: '린치는 1990년에 운용을 마쳤습니다. 아래는 후임 운용진이 구성한 마젤란 펀드입니다.',
    image: 'https://csfboston.sosimplecms2.com/uploads/images/board_of_trustees/peter-lynch.jpg?v=1642088861973',
    credit: 'Catholic Schools Foundation', link: 'https://www.csfboston.org/who-we-are/leadership/board-of-trustees',
  },
  {
    id: 'bogle', name: '존 보글', english: 'John C. Bogle',
    strategy: '저비용 인덱스 장기 투자',
    description: '지수를 따라가는 펀드로 여러 기업에 분산 투자합니다. 거래 비용과 수수료를 줄이고 오랫동안 보유해 시장의 성장을 함께 누리는 방식입니다.',
    portfolio: '뱅가드 S&P 500 ETF · VOO', scope: '투자 철학 참고 펀드',
    note: '2019년 별세한 보글의 투자 철학을 보여주는 예로, 그가 설립한 뱅가드의 지수 펀드를 소개합니다.',
    credit: 'BillCramer', file: 'Photo_of_a_John_C._Bogle_By_Bill_Cramer.jpg', license: 'by-sa/4.0',
  },
  {
    id: 'burry', name: '마이클 버리', english: 'Michael Burry',
    strategy: '역발상 가치 투자',
    description: '시장이 외면한 기업의 재무제표를 읽고 자산과 현금흐름에 비해 저평가된 종목을 찾습니다. 과도한 낙관이 가격에 반영됐다고 보면 하락에 투자하기도 합니다.',
    portfolio: '사이언 자산운용', scope: '과거 공시',
    note: 'Scion Asset Management의 마지막 확인 공시입니다. 이후 보유 여부는 확인할 수 없습니다.',
    image: 'https://imageio.forbes.com/specials-images/dam/imageserve/38497369/0x0.jpg?format=jpg&width=600',
    credit: 'Forbes', link: 'https://www.forbes.com/sites/gurufocus/2019/07/31/dr-michael-burry-of-big-short-likes-asian-stocks/',
  },
];

const names = {
  ICE: '인터컨티넨털 익스체인지', ALC: '알콘', HTZ: '허츠', SEG: '시포트 엔터테인먼트', PSUS: '퍼싱 스퀘어 USA',
  JPM: 'JP모건 체이스', BAC: '뱅크오브아메리카', TSM: 'TSMC', PLTR: '팔란티어', BE: '블룸 에너지', P: '에버퓨어',
  PS: '퍼싱 스퀘어', UBER: '우버', AMZN: '아마존', MSFT: '마이크로소프트', META: '메타', HHH: '하워드 휴즈 홀딩스',
  BN: '브룩필드', QSR: '레스토랑 브랜즈', NFLX: '넷플릭스', MA: '마스터카드', V: '비자', SPGI: 'S&P 글로벌',
  NTRA: '나테라', STX: '시게이트', FOXA: '폭스 A', YPF: 'YPF', U: '유니티 소프트웨어', SE: '씨 리미티드',
  TSLA: '테슬라', SPCX: '스페이스X', TEM: '템퍼스 AI', TWST: '트위스트 바이오사이언스', NVDA: '엔비디아',
  TXG: '텐엑스 지노믹스', COIN: '코인베이스', CRCL: '서클 인터넷 그룹', SPY: 'SPDR S&P 500 ETF',
  IVV: '아이셰어즈 코어 S&P 500 ETF', AVGO: '브로드컴', LRCX: '램리서치', AMD: 'AMD', AMAT: '어플라이드 머티어리얼즈',
  MU: '마이크론', GOOGL: '알파벳 A', GOOG: '알파벳 C', AAPL: '애플', LLY: '일라이 릴리', MOH: '몰리나 헬스케어',
  LULU: '룰루레몬', SLM: '샐리 메이', BRKRP: '브루커 우선주',
};
const $ = selector => document.querySelector(selector);
const query = new URLSearchParams(location.search).get('person');
const index = Math.max(0, people.findIndex(p => p.id === query));
const person = people[index];
const href = p => '/investors?person=' + p.id;
const label = row => names[row.ticker] || row.name;
const percent = n => n === 0 ? '0.00%' : n < 0.01 ? '<0.01%' : n.toFixed(2) + '%';

function showProfile() {
  document.title = person.name + ' · 투자 대가들 · ChartReview';
  $('#position').textContent = (index + 1) + ' / ' + people.length;
  for (const [selector, step, text] of [['#previous', -1, '이전'], ['#next', 1, '다음']]) {
    const target = people[(index + step + people.length) % people.length];
    $(selector).href = href(target);
    $(selector).setAttribute('aria-label', text + ' 투자자 ' + target.name);
  }
  for (const item of people) {
    const a = document.createElement('a');
    a.href = href(item);
    a.textContent = item.name;
    if (item === person) a.setAttribute('aria-current', 'page');
    $('.people').append(a);
  }
  $('#name').textContent = person.name;
  $('#english-name').textContent = person.english;
  $('#portrait').addEventListener('error', () => { $('#portrait').hidden = true; });
  $('#portrait').src = person.image || '/images/investors/' + person.id + '.jpg';
  $('#strategy').textContent = person.strategy;
  $('#description').textContent = person.description;
  $('#credit').textContent = person.credit;
  $('#credit').href = person.link || 'https://commons.wikimedia.org/wiki/File:' + person.file;
  if (person.license) {
    $('#license').hidden = false;
    $('#license').textContent = 'CC ' + person.license.toUpperCase().replace('/', ' ');
    $('#license').href = 'https://creativecommons.org/licenses/' + person.license + '/';
  }
  $('#scope').textContent = person.scope || '운용사 공시';
  $('#portfolio-name').textContent = person.portfolio;
  $('#relationship').textContent = person.note;
}

function chartLink(row) {
  if (!/^[a-z][a-z0-9._-]{0,31}$/i.test(row.ticker ?? '')) return null;
  const link = document.createElement('a');
  link.href = stockChartPath({ symbol: row.ticker });
  link.title = label(row) + ' 차트 보기';
  return link;
}

function showChart(holdings) {
  const colors = ['#3169e8', '#15aba6', '#8770e6', '#efa444', '#e46d82', '#58afea', 'var(--other)'];
  const parts = holdings.slice(0, 6);
  const sum = parts.reduce((total, row) => total + row.weight, 0);
  const allShown = parts.length === holdings.length;
  const title = allShown ? parts[0].ticker : '상위 ' + parts.length + '종목';
  const initialWeight = allShown ? parts[0].weight : sum;
  if (sum < 99.9999) parts.push({ name: '기타', weight: 100 - sum });
  const buttons = [];
  const arcs = [];
  let selected = -1;
  function highlight(i) {
    $('#focus-name').textContent = i < 0 ? title : parts[i].ticker || '기타';
    $('#focus-weight').textContent = percent(i < 0 ? initialWeight : parts[i].weight);
    arcs.forEach((arc, n) => arc.classList.toggle('active', i === n));
    buttons.forEach((button, n) => {
      if (button.tagName === 'BUTTON') button.setAttribute('aria-pressed', String(n === selected));
    });
  }
  let start = 0;
  parts.forEach((row, i) => {
    const arc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    const length = row.weight - Math.min(0.36, row.weight / 4);
    arc.setAttribute('cx', 50);
    arc.setAttribute('cy', 50);
    arc.setAttribute('r', 40);
    arc.setAttribute('pathLength', 100);
    arc.setAttribute('stroke', colors[i]);
    arc.setAttribute('stroke-dasharray', length + ' ' + (100 - length));
    arc.setAttribute('stroke-dashoffset', -start);
    start += row.weight;
    const link = chartLink(row);
    if (link) arc.addEventListener('click', () => link.click());
    $('#slices').append(arc);
    arcs.push(arc);
    const button = link ?? document.createElement('button');
    if (!link) button.type = 'button';
    button.style.setProperty('--swatch', colors[i]);
    const name = document.createElement('span');
    name.textContent = label(row);
    const symbol = document.createElement('small');
    symbol.textContent = row.ticker || '';
    const weight = document.createElement('strong');
    weight.textContent = percent(row.weight);
    button.append(name, symbol, weight);
    $('.legend').append(button);
    buttons.push(button);
    for (const target of [button, arc]) {
      target.addEventListener('pointerenter', () => highlight(i));
      target.addEventListener('pointerleave', () => highlight(selected));
      if (!link) target.addEventListener('click', () => {
        selected = selected === i ? -1 : i;
        highlight(selected);
      });
    }
  });
  highlight(-1);
  $('.visual').hidden = false;
}

const categories = {
  added: '신규 매수', exited: '전량 매도', increased: '비중 확대', decreased: '비중 축소',
};

function matches(row, term) {
  return [row.ticker, row.name, label(row)].some(s => s.toLowerCase().includes(term));
}

function stockCell(tr, row) {
  const name = document.createElement('th');
  name.scope = 'row';
  const link = chartLink(row);
  const content = link ?? name;
  content.textContent = label(row);
  const ticker = document.createElement('small');
  ticker.textContent = link ? row.ticker : '차트 미지원';
  content.append(ticker);
  if (link) {
    link.className = 'stock-chart-link';
    name.append(link);
    tr.classList.add('linked-position');
  }
  tr.append(name);
}

function quarterCell(tr, shares, weight) {
  const td = tr.insertCell();
  td.textContent = shares ? percent(weight) : '—';
  const units = document.createElement('small');
  units.textContent = shares ? shares.toLocaleString('ko-KR') + '주' : '미보유';
  td.append(units);
}

function changeRow(row) {
  const tr = $('#change-table tbody').insertRow();
  stockCell(tr, row);
  quarterCell(tr, row.previousShares, row.previousWeight);
  quarterCell(tr, row.shares, row.weight);
  const td = tr.insertCell();
  td.className = row.delta > 0 ? 'gain' : 'loss';
  const magnitude = Math.abs(row.delta);
  const sign = row.delta > 0 ? '+' : '−';
  td.textContent = magnitude === 0 ? '0.00%p' : sign + (magnitude < 0.01 ? '<0.01' : magnitude.toFixed(2)) + '%p';
  const kind = document.createElement('small');
  kind.textContent = categories[row.kind];
  td.append(kind);
}

function showChanges(comparison, isFund) {
  $('.changes').hidden = false;
  if (!comparison) {
    $('#period').textContent = '연속된 두 분기의 공시를 확보하면 변동 내역을 표시합니다.';
    $('#change-filter').hidden = $('#change-table').hidden = $('.change-notes').hidden = true;
    return;
  }
  const { before, after, changes } = comparison;
  const date = value => value.replaceAll('-', '.');
  $('#period').textContent = date(before.date) + ' → ' + date(after.date) +
    (isFund ? ' · 펀드 분기 말 주식 기준' : ' · 13F 공시 기준, 옵션 제외');
  for (const [quarter, title] of [[before, '전 분기'], [after, '이번 분기']]) {
    quarter.sources.forEach((url, i) => {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = title + (i ? ' 추가 공시 ' + i : ' 공시') + ' ↗';
      $('#quarter-sources').append(a);
    });
  }

  const buttons = new Map();
  let category = '';
  let filtered;
  let shown;
  function appendRows() {
    for (const row of filtered.slice(shown, shown + 6)) {
      changeRow(row);
      shown++;
    }
    $('#more-changes').hidden = shown >= filtered.length;
    $('#more-changes').textContent = '더 보기 (' + shown + ' / ' + filtered.length + ')';
  }
  function filterChanges() {
    const term = $('#change-filter').value.trim().toLowerCase();
    const results = changes.filter(row => matches(row, term));
    for (const [key, button] of buttons) {
      button.setAttribute('aria-pressed', String(key === category));
      button.querySelector('strong').textContent = results.filter(row => row.kind === key).length;
    }
    filtered = category ? results.filter(row => row.kind === category) : results;
    $('#change-table tbody').replaceChildren();
    $('#no-changes').hidden = filtered.length > 0;
    $('#no-changes').textContent = term ? '조건에 맞는 변동 종목이 없습니다.' : '해당 분기에 이 유형의 변동이 없습니다.';
    shown = 0;
    appendRows();
  }
  for (const [key, title] of Object.entries(categories)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = title;
    button.append(document.createElement('strong'));
    button.addEventListener('click', () => {
      category = category === key ? '' : key;
      filterChanges();
    });
    buttons.set(key, button);
    $('#categories').append(button);
  }
  $('#more-changes').addEventListener('click', appendRows);
  $('#change-filter').addEventListener('input', () => {
    category = '';
    filterChanges();
  });
  filterChanges();
}

function showHoldings({ holdings, options }) {
  $('#holdings-title').textContent = options ? '보유 종목 ' + holdings.length + '개' : '상위 25개 보유 종목';
  const list = holdings.map((row, i) => ({ ...row, rank: i + 1 }));
  let filtered = list;
  let shown = 0;
  function appendRows() {
    for (const row of filtered.slice(shown, shown + 10)) {
      const tr = $('.positions tbody').insertRow();
      tr.insertCell().textContent = row.rank;
      stockCell(tr, row);
      tr.insertCell().textContent = row.shares.toLocaleString('ko-KR') + '주';
      tr.insertCell().textContent = percent(row.weight);
      shown++;
    }
    $('#empty').hidden = filtered.length > 0;
    $('#more').hidden = shown >= filtered.length;
    $('#more').textContent = '더 보기  (' + shown + ' / ' + filtered.length + ')';
  }
  $('#more').addEventListener('click', appendRows);
  $('#filter').addEventListener('input', event => {
    const term = event.target.value.trim().toLowerCase();
    filtered = list.filter(row => matches(row, term));
    shown = 0;
    $('.positions tbody').replaceChildren();
    appendRows();
  });
  appendRows();
  if (options?.length) {
    $('#options').hidden = false;
    $('#options').textContent = '비중 계산에서 제외한 옵션  ·  ' +
      options.map(o => o.ticker + (o.option === 'call' ? ' 콜' : ' 풋')).join(', ');
  }
  $('.positions').hidden = false;
}

showProfile();
$('#status').prepend(loadingWave());
try {
  const response = await fetch('/api/investors/' + person.id);
  if (!response.ok) throw new Error('portfolio unavailable');
  const data = await response.json();
  $('#as-of').dateTime = data.date;
  $('#as-of').textContent = data.date.replaceAll('-', '.') + ' 기준';
  $('#source').href = data.source;
  $('#source').textContent = data.options ? '13F.info 공시 ↗' : 'Stock Analysis ↗';
  $('#basis').textContent = (data.options ? '옵션을 제외한 13F 공시 평가액 기준' : '펀드 순자산 기준') +
    (data.retryAt ? ' · 갱신 지연으로 저장된 자료를 표시합니다.' : '');
  showChart(data.holdings);
  showHoldings(data);
  showChanges(data.comparison, !data.options);
  $('.basis').hidden = false;
  $('#status').hidden = true;
} catch {
  $('#status').textContent = '보유 내역을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.';
}
