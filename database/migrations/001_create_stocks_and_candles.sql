USE `StockMarket`;

CREATE TABLE IF NOT EXISTS stocks (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    exchange VARCHAR(16) NOT NULL,
    symbol VARCHAR(32) NOT NULL,
    name VARCHAR(255) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_stocks_exchange_symbol (exchange, symbol)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS candles (
    stock_id BIGINT UNSIGNED NOT NULL,
    candle_interval ENUM('5m', '30m', '1d', '1w', '1mo') NOT NULL,
    -- 수집 코드에서 거래소 시간대를 UTC로 변환해 저장합니다.
    open_time_utc DATETIME NOT NULL,
    close_time_utc DATETIME NOT NULL,
    open_price DECIMAL(20, 8) NOT NULL,
    high_price DECIMAL(20, 8) NOT NULL,
    low_price DECIMAL(20, 8) NOT NULL,
    close_price DECIMAL(20, 8) NOT NULL,
    volume BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (stock_id, candle_interval, open_time_utc),
    CONSTRAINT fk_candles_stock FOREIGN KEY (stock_id) REFERENCES stocks (id),
    CONSTRAINT chk_candles_interval CHECK (candle_interval <> ''),
    CONSTRAINT chk_candles_time CHECK (close_time_utc > open_time_utc),
    CONSTRAINT chk_candles_prices CHECK (
        low_price >= 0 AND
        low_price <= LEAST(open_price, close_price) AND
        high_price >= GREATEST(open_price, close_price)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
