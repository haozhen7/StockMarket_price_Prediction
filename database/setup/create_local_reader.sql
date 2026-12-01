-- 기존 StockMarket에 읽기 전용 웹 계정이 없는 경우, 관리자 세션에서 한 번 실행합니다.
-- CREATE USER가 반환하는 비밀번호는 로컬 .env의 DB_PASSWORD에만 복사하세요.
CREATE USER 'stock_app'@'127.0.0.1' IDENTIFIED BY RANDOM PASSWORD;

GRANT SELECT ON `stockmarket`.`stocks` TO 'stock_app'@'127.0.0.1';
GRANT SELECT ON `stockmarket`.`candles` TO 'stock_app'@'127.0.0.1';
