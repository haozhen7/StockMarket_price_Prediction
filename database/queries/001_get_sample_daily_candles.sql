SELECT
    s.exchange,
    s.symbol,
    c.open_time_utc,
    c.open_price,
    c.high_price,
    c.low_price,
    c.close_price,
    c.volume
FROM stocks AS s
JOIN candles AS c ON c.stock_id = s.id
WHERE s.exchange = 'DEMO'
  AND s.symbol = 'DEMO001'
  AND c.candle_interval = '1d'
ORDER BY c.open_time_utc ASC;
