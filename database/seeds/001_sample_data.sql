USE `StockMarket`;

-- 아래 종목과 가격은 개발용 가상 데이터입니다.
START TRANSACTION;

INSERT INTO stocks (exchange, symbol, name)
VALUES ('DEMO', 'DEMO001', '테스트 종목')
ON DUPLICATE KEY UPDATE id = stocks.id;

INSERT INTO candles (
    stock_id, candle_interval, open_time_utc, close_time_utc,
    open_price, high_price, low_price, close_price, volume
)
SELECT
    stocks.id, '1d', sample.open_time_utc, sample.close_time_utc,
    sample.open_price, sample.high_price, sample.low_price, sample.close_price, sample.volume
FROM stocks
CROSS JOIN (
    SELECT '2026-11-23 00:00:00' AS open_time_utc, '2026-11-23 06:30:00' AS close_time_utc,
           10000 AS open_price, 10400 AS high_price, 9900 AS low_price, 10300 AS close_price, 12000 AS volume
    UNION ALL SELECT '2026-11-24 00:00:00', '2026-11-24 06:30:00', 10300, 10600, 10200, 10500, 14600
    UNION ALL SELECT '2026-11-25 00:00:00', '2026-11-25 06:30:00', 10500, 10700, 10300, 10400, 13200
    UNION ALL SELECT '2026-11-26 00:00:00', '2026-11-26 06:30:00', 10400, 10800, 10350, 10700, 15800
    UNION ALL SELECT '2026-11-27 00:00:00', '2026-11-27 06:30:00', 10700, 11000, 10600, 10900, 17400
) AS sample
WHERE stocks.exchange = 'DEMO' AND stocks.symbol = 'DEMO001'
ON DUPLICATE KEY UPDATE stock_id = candles.stock_id;

COMMIT;
