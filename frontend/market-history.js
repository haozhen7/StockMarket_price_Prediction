import { drawSeries, prepareCanvas } from './chart-drawing.js';
import { animatePopup } from './section-help.js';
import { loadingWave } from './site-shell.js';

const number = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });
const yieldNumber = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const usd = new Intl.NumberFormat('ko-KR', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

function formatValue(id, value) {
  if (id === 'treasury') return `${yieldNumber.format(value)}%`;
  if (id === 'bitcoin') return usd.format(value);
  if (id === 'usd-krw') return `${number.format(value)}원`;
  if (id === 'fear-greed') return `${number.format(value)}점`;
  return number.format(value);
}

function windowStart(lastDate, months) {
  const date = new Date(lastDate);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() - months, 1);
  const monthEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, monthEnd));
  return date.toISOString().slice(0, 10);
}

export function startMarketHistory(getJson) {
  const dialog = document.getElementById('market-history');
  const closeButton = dialog.querySelector('.market-history-close');
  const heading = document.getElementById('market-history-title');
  const canvas = document.getElementById('market-history-chart');
  const figure = document.getElementById('market-history-figure');
  const loading = document.getElementById('market-history-loading');
  const status = document.getElementById('market-history-status');
  const readout = document.getElementById('market-history-point');
  const readoutDate = readout.querySelector('time');
  const readoutValue = readout.querySelector('strong');
  const source = document.getElementById('market-history-source');
  const ranges = document.getElementById('market-history-ranges');
  const wave = loadingWave();
  loading.prepend(wave);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  let trigger;
  let animation;
  let closing = false;
  let indicator;
  let request;
  let months = 3;
  let history = [];
  let points = [];
  let xPositions = [];
  let selected = 0;

  function draw() {
    if (!dialog.open || figure.hidden || !points.length) return;
    const drawing = prepareCanvas(canvas);
    if (!drawing) return;
    const { context, width, height } = drawing;
    const style = getComputedStyle(document.documentElement);
    const color = (token) => style.getPropertyValue(`--${token}`).trim();
    const values = points.map(({ value }) => value);
    const minimum = Math.min(...values);
    const maximum = Math.max(...values);
    const margin = Math.max((maximum - minimum) * .1, Math.abs(maximum) * .00015, .001);
    const low = indicator === 'fear-greed' ? 0 : minimum - margin;
    const high = indicator === 'fear-greed' ? 100 : maximum + margin;
    const ticks = Array.from({ length: 5 }, (_, i) => high - (high - low) * i / 4);
    const tickLabels = ticks.map((value) => formatValue(indicator, value));
    const labelWidth = Math.max(...tickLabels.map((label) => context.measureText(label).width));
    const left = 8, right = width - labelWidth - 12, top = 12, bottom = height - 26;
    const y = (value) => top + (high - value) / (high - low) * (bottom - top);
    const start = Date.parse(points[0].date);
    const duration = Date.parse(points.at(-1).date) - start;
    xPositions = points.map(({ date }) => duration ? left + (Date.parse(date) - start) / duration * (right - left) : right);

    context.strokeStyle = color('chart-grid');
    context.fillStyle = color('muted');
    ticks.forEach((level, i) => {
      context.beginPath();
      context.moveTo(left, y(level));
      context.lineTo(right, y(level));
      context.stroke();
      context.fillText(tickLabels[i], right + 7, y(level));
    });
    const dateTicks = Math.min(points.length, width < 440 ? 3 : 5);
    for (let i = 0; i < dateTicks; i++) {
      const index = Math.round(i * (points.length - 1) / Math.max(1, dateTicks - 1));
      context.textAlign = i === 0 ? 'left' : i === dateTicks - 1 ? 'right' : 'center';
      context.fillText(points[index].date.slice(5).replace('-', '.'), xPositions[index], bottom + 15);
    }
    context.textAlign = 'left';
    drawSeries(context, values, (index) => xPositions[index], y, color('blue'), 1.8);

    const marker = xPositions[selected];
    context.strokeStyle = color('chart-pointer');
    context.setLineDash([3, 4]);
    context.beginPath();
    context.moveTo(marker, top);
    context.lineTo(marker, bottom);
    context.stroke();
    context.setLineDash([]);
    context.beginPath();
    context.arc(marker, y(values[selected]), 4, 0, 2 * Math.PI);
    context.fillStyle = color('blue');
    context.fill();
  }

  function selectPoint(index) {
    selected = index;
    const { date, value } = points[index];
    readoutDate.dateTime = date;
    readoutDate.textContent = date.replaceAll('-', '.');
    readoutValue.textContent = formatValue(indicator, value);
    draw();
  }

  function selectRange(nextMonths) {
    months = nextMonths;
    for (const button of ranges.querySelectorAll('button')) button.setAttribute('aria-pressed', String(Number(button.dataset.months) === months));
    if (!history.length) return;
    const start = windowStart(history.at(-1).date, months);
    points = history.filter(({ date }) => date >= start);
    selectPoint(points.length - 1);
  }

  function setAnimationOrigin() {
    const anchor = trigger.getBoundingClientRect();
    const box = dialog.getBoundingClientRect();
    dialog.style.transformOrigin = `${anchor.left + anchor.width / 2 - box.left}px ${anchor.top + anchor.height / 2 - box.top}px`;
  }

  function closeChart() {
    if (!dialog.open || closing) return;
    closing = true;
    request?.abort();
    if (!animation || reducedMotion.matches) {
      dialog.close();
      return;
    }
    if (animation.playState === 'finished') setAnimationOrigin();
    animation.reverse();
  }

  async function openChart(button) {
    if (dialog.open) return;
    request?.abort();
    animation?.cancel();
    closing = false;
    trigger = button;
    const controller = new AbortController();
    request = controller;
    indicator = button.dataset.marketHistory;
    heading.textContent = `${button.textContent.trim()} 추이`;
    canvas.setAttribute('aria-label', `${button.textContent.trim()} 일별 차트`);
    history = [];
    points = [];
    figure.hidden = readout.hidden = true;
    loading.hidden = wave.hidden = false;
    status.textContent = '일별 시세를 불러오는 중입니다.';
    selectRange(3);
    dialog.showModal();
    setAnimationOrigin();
    const opening = animatePopup(dialog);
    animation = opening;
    if (opening) {
      opening.onfinish = () => {
        if (closing) dialog.close();
      };
    }

    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]);
      const result = await getJson(`/api/market-indicators/${indicator}/history`, signal);
      // Canvas measurement uses the rendered bounds, so wait until the dialog reaches full size.
      await opening?.finished;
      if (controller.signal.aborted) return;
      history = result.points;
      source.textContent = `${result.source} · 일별 데이터${indicator === 'bitcoin' ? ' · UTC 기준' : ''}${result.stale ? ' · 갱신 지연' : ''}`;
      loading.hidden = true;
      figure.hidden = readout.hidden = false;
      selectRange(months);
    } catch (error) {
      if (controller.signal.aborted) return;
      wave.hidden = true;
      status.textContent = error.name === 'TimeoutError' ? '시세 조회 시간이 초과됐습니다. 잠시 후 다시 열어 주세요.' : '일별 시세를 불러오지 못했습니다. 잠시 후 다시 열어 주세요.';
    }
  }

  for (const button of document.querySelectorAll('.market-history-open')) button.addEventListener('click', () => openChart(button));
  ranges.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-months]');
    if (button) selectRange(Number(button.dataset.months));
  });
  function selectPointerPoint({ clientX }) {
    if (xPositions.length !== points.length || !points.length) return;
    const x = clientX - canvas.getBoundingClientRect().left;
    const index = xPositions.reduce((nearest, position, i) => Math.abs(position - x) < Math.abs(xPositions[nearest] - x) ? i : nearest, 0);
    if (index !== selected) selectPoint(index);
  }
  canvas.addEventListener('pointermove', selectPointerPoint);
  canvas.addEventListener('pointerdown', selectPointerPoint);
  canvas.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || !points.length) return;
    event.preventDefault();
    const index = Math.max(0, Math.min(points.length - 1, selected + (event.key === 'ArrowLeft' ? -1 : 1)));
    if (index !== selected) selectPoint(index);
  });
  closeButton.addEventListener('click', closeChart);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeChart();
  });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) closeChart(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    request?.abort();
    animation?.cancel();
    animation = null;
  });
  new ResizeObserver(draw).observe(canvas);
  document.addEventListener('chartreview:theme-change', draw);
}
