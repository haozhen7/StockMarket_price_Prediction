import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import WebSocket from 'ws';
import { quoteSessionDate } from './session-dates.js';

export const maxLiveStocks = 100;
const maxStreams = 64;
const tossSocket = 'wss://openapi-ws.tossinvest.com/ws/v1';
const topicFor = ({ exchange, symbol }) => `trade:${exchange === 'KRX' ? 'kr' : 'us'}:${symbol}`;
const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

function openEvents(response) {
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  });
  response.write('retry: 4000\n\n');
}

function write(response, frame) {
  if (response.writableEnded || response.destroyed) return;
  if (response.writableNeedDrain) response.destroy();
  else response.write(frame);
}

function openTossSocket(token) {
  return new WebSocket(tossSocket, { headers: { Authorization: `Bearer ${token}` },
    handshakeTimeout: 8_000, maxPayload: 64_000, perMessageDeflate: false });
}

export function createWatchlistStream(authenticate, connect = openTossSocket) {
  const subscribers = new Set();
  const trades = new Map();
  let active = new Set();
  let connection, opening, updateTimer, ackTimer, keepAlive;
  let disposed = false;
  let sequence = 0;
  let declaration = '';
  let retryMs = 1_000;

  function sendState(subscriber) {
    const ids = subscriber.stocks.filter(({ topic }) => active.has(topic)).map(({ id }) => id);
    write(subscriber.response, event('state', { ids }));
  }

  function sendTrade(subscriber, topic, trade) {
    for (const stock of subscriber.stocks) {
      if (stock.topic !== topic) continue;
      write(subscriber.response, event('trade', { id: stock.id, currency: stock.currency,
        price: trade.value, timestamp: new Date(trade.time).toISOString(), date: quoteSessionDate(trade.time, stock.exchange) }));
    }
  }

  function queueUpdate(ms = 250) {
    if (disposed || updateTimer) return;
    updateTimer = setTimeout(() => {
      updateTimer = null;
      updateSubscriptions();
    }, ms);
  }

  function retry() {
    queueUpdate(retryMs);
    retryMs = Math.min(retryMs * 2, 30_000);
  }

  async function start() {
    try {
      const token = await authenticate();
      if (disposed || !subscribers.size) return;
      const socket = connect(token);
      connection = socket;
      let lastPong = Date.now();
      socket.on('open', () => {
        queueUpdate(0);
        keepAlive = setInterval(() => {
          if (Date.now() - lastPong > 65_000) socket.terminate();
          else socket.send('PING');
        }, 45_000);
      });
      socket.on('message', (raw) => {
        let frame;
        try { frame = JSON.parse(raw.toString()); } catch { return; }
        if (frame?.type === 'pong') lastPong = Date.now();
        if (frame?.type === 'subscriptions' && frame.id === String(sequence) && Array.isArray(frame.subscribed)) {
          clearTimeout(ackTimer);
          retryMs = 1_000;
          active = new Set(frame.subscribed);
          for (const subscriber of subscribers) sendState(subscriber);
        }
        if (frame?.type === 'message' && active.has(frame.topic)) {
          const value = Number(frame.data?.price);
          const time = Date.parse(frame.data?.timestamp);
          const currency = frame.topic.startsWith('trade:kr:') ? 'KRW' : 'USD';
          const previous = trades.get(frame.topic);
          if (frame.data?.currency !== currency || !(value > 0) || !Number.isFinite(value) ||
              !(time > 0 && time <= Date.now() + 30_000) || (previous && time < previous.time) ||
              (time === previous?.time && value === previous.value)) return;
          const trade = { value, time };
          trades.set(frame.topic, trade);
          for (const subscriber of subscribers) sendTrade(subscriber, frame.topic, trade);
        }
        if (frame?.type === 'error' && frame.error?.code !== 'rate-limit-exceeded') socket.terminate();
        if (frame?.type === 'error' && frame.error?.code === 'rate-limit-exceeded') {
          clearTimeout(ackTimer);
          declaration = '';
          clearTimeout(updateTimer);
          updateTimer = null;
          queueUpdate(1_000);
        }
      });
      socket.on('error', () => { /* The close handler reconnects without logging authorization headers. */ });
      socket.on('close', () => {
        clearInterval(keepAlive);
        clearTimeout(ackTimer);
        connection = null;
        declaration = '';
        active = new Set();
        for (const subscriber of subscribers) sendState(subscriber);
        if (subscribers.size) retry();
      });
    } catch {
      if (subscribers.size) retry();
    }
  }

  function updateSubscriptions() {
    const topics = new Set();
    for (const { stocks } of subscribers) {
      for (const { topic } of stocks) if (topics.size < maxLiveStocks) topics.add(topic);
    }
    for (const topic of trades.keys()) if (!topics.has(topic)) trades.delete(topic);
    if (!topics.size) {
      connection?.close();
      return;
    }
    if (!connection && !opening) {
      opening = start().finally(() => { opening = null; });
      return;
    }
    if (connection?.readyState !== WebSocket.OPEN) return;
    const next = [...topics].join(',');
    if (next === declaration) return;
    declaration = next;
    const subscriptions = ['trade:kr', 'trade:us'].map((type) => ({ type,
      codes: [...topics].filter((topic) => topic.startsWith(`${type}:`)).map((topic) => topic.slice(type.length + 1)),
    })).filter(({ codes }) => codes.length);
    clearTimeout(ackTimer);
    ackTimer = setTimeout(() => connection?.terminate(), 8_000);
    connection.send(JSON.stringify([{ id: String(++sequence) }, ...subscriptions]));
  }

  const heartbeat = setInterval(() => {
    for (const { response } of subscribers) write(response, ': heartbeat\n\n');
  }, 15_000);
  heartbeat.unref();

  return {
    serve(response, stocks) {
      openEvents(response);
      if (subscribers.size >= maxStreams) return response.end();
      const subscriber = { response, stocks: stocks.filter(({ symbol }) => /^[A-Z0-9.-]+$/.test(symbol))
        .map((stock) => ({ ...stock, topic: topicFor(stock) })) };
      subscribers.add(subscriber);
      response.once('close', () => {
        subscribers.delete(subscriber);
        queueUpdate();
      });
      sendState(subscriber);
      for (const { topic } of subscriber.stocks) {
        if (active.has(topic) && trades.has(topic)) sendTrade(subscriber, topic, trades.get(topic));
      }
      queueUpdate(0);
    },
    close() {
      disposed = true;
      clearInterval(heartbeat);
      clearInterval(keepAlive);
      clearTimeout(updateTimer);
      clearTimeout(ackTimer);
      for (const { response } of subscribers) response.end();
      connection?.terminate();
    },
  };
}

const proxies = new Set();

export async function proxyWatchlistStream(response, stocks) {
  openEvents(response);
  if (proxies.size >= maxStreams) return response.end();
  const controller = new AbortController();
  proxies.add(controller);
  const disconnect = () => controller.abort();
  response.once('close', disconnect);
  const timeout = setTimeout(disconnect, 4_000);
  try {
    const url = new URL('/stock-prices/live', process.env.COLLECTOR_URL || 'http://127.0.0.1:8770');
    url.searchParams.set('stocks', stocks.map(({ id }) => id).join(','));
    const upstream = await fetch(url, { redirect: 'error', signal: controller.signal });
    clearTimeout(timeout);
    if (!upstream.ok || !upstream.headers.get('content-type')?.startsWith('text/event-stream')) {
      await upstream.body?.cancel();
      return;
    }
    await pipeline(Readable.fromWeb(upstream.body), response, { signal: controller.signal });
  } catch {
    // A disconnected client or collector will reconnect and use snapshots while waiting.
  } finally {
    clearTimeout(timeout);
    proxies.delete(controller);
    response.off('close', disconnect);
    if (!response.writableEnded) response.end();
  }
}

export function closeWatchlistProxies() {
  for (const controller of proxies) controller.abort();
}
