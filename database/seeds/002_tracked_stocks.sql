USE `StockMarket`;

-- 사용자가 지정한 차트 분석 대상입니다. 가격 데이터는 별도로 수집합니다.
INSERT INTO stocks (exchange, symbol, name)
VALUES
    ('NYSE', 'ORCL', 'Oracle'),
    ('NASDAQ', 'TSLA', 'Tesla'),
    ('NASDAQ', 'SPCX', 'SpaceX'),
    ('NASDAQ', 'SOXX', 'iShares Semiconductor ETF'),
    ('NASDAQ', 'QQQ', 'Invesco QQQ Trust'),
    ('NASDAQ', 'PLTR', 'Palantir Technologies'),
    ('KRX', '005930', '삼성전자'),
    ('KRX', '000660', 'SK하이닉스'),
    ('NASDAQ', 'NVDA', 'NVIDIA'),
    ('NASDAQ', 'CRWD', 'CrowdStrike') AS incoming
ON DUPLICATE KEY UPDATE name = incoming.name;
