# ChartReview

Node.js 22 이상과 MySQL 8을 사용합니다. 웹 화면과 API는 `127.0.0.1`의 같은 포트에서 실행됩니다.

1. `npm ci`로 MySQL 드라이버를 설치합니다.
2. `cp -n .env.example .env`로 설정 파일을 준비합니다. 기존 Workbench 연결은 `DB_HOST=127.0.0.1`, `DB_PORT=3306`, `DB_NAME=stockmarket`을 사용합니다.
3. `.env`의 `DB_USER`와 `DB_PASSWORD`에 두 테이블을 조회할 수 있는 계정 정보를 입력합니다. 전용 계정이 없으면 Workbench의 관리자 세션에서 [읽기 전용 계정 생성 SQL](database/setup/create_local_reader.sql)을 실행하고 반환된 비밀번호를 `.env`에 입력합니다.
4. `npm start`로 실행하고 [대시보드](http://127.0.0.1:8765/)를 엽니다. [종목 목록 API](http://127.0.0.1:8765/api/stocks)에서 DB 연결을 확인할 수 있습니다.

`GET /api/stocks/NASDAQ/NVDA/candles?interval=1d`는 지정한 종목의 캔들을 시간순으로 반환합니다. `interval`은 `5m`, `30m`, `1d`, `1w`, `1mo` 중 하나이며, `limit`은 기본 132개, 최대 1,000개입니다.

대시보드는 15초마다 DB를 다시 조회합니다. 차트에 표시되는 데이터는 해당 봉으로 MySQL에 저장된 데이터이며, 시세 수집은 별도 프로세스로 실행합니다.

## Docker Desktop에서 실행

Compose의 `api`는 대시보드와 API를 제공하고, `collector`는 토스증권 시세 수집과 목표일 결과 확정을 담당합니다. Docker Desktop에서 `host.docker.internal`로 Mac에 설치된 MySQL을 사용합니다. `ml/.data`의 모델·거래소 일정·수정주가 파일은 두 서비스가 공유합니다. API는 해당 디렉터리를 읽기 전용으로 사용합니다.

1. 기존 `.env`의 `DB_NAME`, `DB_USER`, `DB_PASSWORD` 및 토스증권 키를 사용합니다. `DB_PORT` 기본값은 `3306`입니다. `ml/.data`가 있는지 확인하고, `id -u`와 `id -g`가 `501`, `20`과 다르면 `.env`의 `CONTAINER_UID`, `CONTAINER_GID`를 맞춥니다.
2. 로컬 MySQL의 공개 CA를 저장합니다. 서버 `127.0.0.1`에서 인증서 체인을 읽고 검증합니다. 기본 `openssl`이 `-starttls mysql`을 지원하지 않으면 OpenSSL 3의 경로를 `OPENSSL_BIN`에 지정합니다. 관리자가 준 CA가 있으면 `.env`에서 `DB_TLS_CA_PATH`로 그 파일을 지정할 수 있습니다.

   ```sh
   sh database/setup/trust-local-mysql.sh 3306
   ```

   MySQL이 자동 생성한 CA로 서버 인증서 체인을 검증합니다. 호스트 이름이 인증서에 있는 환경에서는 `DB_TLS_VERIFY_IDENTITY=1`로 이름도 검사합니다.
3. 직접 실행 중인 `npm start`와 `npm run toss:sync -- --watch`를 종료하고 Compose를 실행합니다. API가 MySQL 테이블을 읽을 수 있을 때 수집기가 시작됩니다.

   ```sh
   docker compose up -d --build --wait
   docker compose ps
   docker compose logs --tail=30 collector
   ```

4. [대시보드](http://127.0.0.1:8765/) 또는 [MySQL 연결 상태](http://127.0.0.1:8765/api/health)를 엽니다. `docker compose down`으로 두 서비스를 중지합니다. `COMPOSE_APP_PORT`로 브라우저에서 접속할 포트를 바꿀 수 있습니다.

Compose의 `mysql` 서비스는 별도 개발 DB가 필요할 때 `docker compose --profile standalone-db up -d mysql`로 실행하는 선택 사항입니다. 이 경우 `MYSQL_*` 설정과 비어 있는 호스트 포트가 필요합니다.

### 날짜별 상승·하락 확률

대시보드에서 종목과 거래일을 선택하면, 확보한 최신 확정 수정주가 종가 대비 상승·하락 확률을 볼 수 있습니다. 대상은 기준일부터 최대 30거래일 뒤이며, 두 확률은 보합을 제외한 방향에 대한 추정치입니다. 화면에는 기준일과 사용한 방법이 표시됩니다.

- [날짜 예측 노트북](notebooks/03_date_forecast.ipynb)에서 학습과 평가를 다시 실행할 수 있습니다. 유효한 로컬 수정주가 스냅샷(`ml/.data/toss-adjusted-daily.json`)이 필요합니다.
- 거래소 휴장일 정보를 갱신하려면 Python 환경에 `exchange-calendars`를 설치하고 `python ml/build_trading_calendar.py`를 실행합니다.
- `npm run toss:sync -- --watch`는 날짜 예측에 쓰는 수정주가 일봉도 거래소 현지 날짜마다 갱신합니다. 최근 일봉을 아직 얻지 못한 경우 화면에 실제로 사용하는 기준일이 표시됩니다.

#### 새 환경에서 모델 만들기

토스증권 시세 스냅샷과 생성한 모델 파일은 로컬 `ml/.data`에 저장합니다. MySQL에 [종목](database/seeds/002_tracked_stocks.sql)을 등록하고 `.env`에 앱 계정과 토스증권 키를 설정한 뒤, Python 가상환경에서 아래 순서로 실행합니다. 장기 스냅샷을 수집하는 동안에는 토스증권 상시 수집기를 일시 중지합니다.

```sh
python -m pip install numpy pandas torch scikit-learn exchange-calendars
node --env-file=.env ml/fetch-toss-history.js
python ml/build_trading_calendar.py
python ml/train_date_forecast.py
python ml/evaluate_date_forecast.py
```

#### 예측 기록과 실제 결과

MySQL 관리자 세션에서 `StockMarket` 스키마를 선택하고 [예측 테이블 마이그레이션](database/migrations/002_create_forecast_predictions.sql)을 실행합니다. `.env`의 애플리케이션 계정에는 새 테이블에 대해 `SELECT`, `INSERT`, 그리고 `settled_at_utc`, `actual_adjusted_anchor_close`, `actual_adjusted_target_close`, `actual_target_close`, `actual_return`, `actual_direction` 열에 `UPDATE` 권한을 부여합니다.

- 화면에서 **조회**를 누르면 당시의 기준일·종가, 목표일, 확률, 모델 버전, 점선의 목표 가격이 `forecast_predictions`에 저장됩니다.
- 토스증권 상시 수집기가 목표 거래소의 현지 날짜가 지난 뒤 해당 날짜의 수정주가와 실제 종가를 확보하면 결과를 자동으로 기록합니다. 수집 데이터가 이미 준비된 경우 `npm run forecasts:settle`로 즉시 처리할 수 있습니다.
- 기준일과 목표일의 수정주가로 `actual_return`을 계산합니다. 상승은 `UP`(1), 하락은 `DOWN`(0), 같은 가격은 `FLAT`으로 저장합니다. 실제 수익률 0.03은 3%입니다.
- [예측 평가 SQL](database/queries/002_evaluate_forecast_predictions.sql)에서 모델·거래일 수·통화별 방향 정확도, 브라이어 점수, 목표 종가 평균 절대 오차를 확인할 수 있습니다. 방향 점수의 표본 수에는 확정된 `UP`·`DOWN`만 들어갑니다.
- 대시보드의 **예측 기록**은 각 조회를 표시합니다. **성능 평가**에서는 종목·기준일·목표일·모델 버전·예측 방식이 같은 기록 중 처음 발행한 예측만 집계합니다.
- **과거 구간 검증**은 같은 최종 테스트 데이터로 GRU와 과거 상승 빈도를 비교합니다. 학습에 사용한 Python 환경에서 `python ml/evaluate_date_forecast.py`를 실행하면 현재 모델의 전체·거래일 수·종목·기준일 연도별 검증 결과를 다시 생성합니다.

### 토스증권 시세 수집

1. 프로젝트의 로컬 `.env`에 `TOSS_CLIENT_ID`와 `TOSS_CLIENT_SECRET`을 넣고 토스증권에서 실행 컴퓨터의 IP를 허용합니다. 기존 MySQL 계정에는 `stocks` 조회와 `candles` 조회·저장 권한이 필요합니다.
2. `npm run toss:sync`를 실행하면 국내·미국 종목의 데이터를 한 번 수집합니다.
3. 이후 `npm run toss:sync -- --watch`로 최근 봉을 기본 60초 간격으로 다시 수집합니다. 대시보드 서버인 `npm start`는 별도 터미널에서 실행합니다. 같은 종목에 Nasdaq과 토스증권 수집기를 동시에 실행하면 공급원 데이터가 섞일 수 있으므로 한 가지만 실행하세요.

토스증권이 반환한 1분봉에서 5분봉·30분봉을, 일봉에서 주봉·월봉을 집계합니다. 조회 범위 맨 앞의 집계 봉은 일부 데이터만 포함할 수 있어 저장하지 않습니다. 최신 집계 봉은 진행 중일 수 있으며 다음 수집에서 갱신됩니다. `close_time_utc`는 봉 구간의 종료 경계입니다. 토스증권 시세의 사용 범위는 [오픈 API 서비스 이용 약관](https://home.tossinvest.com/ko/terms/v2?id=752)을 따릅니다.

### Nasdaq Data Link 수집

1. 로컬 수집 계정이 없다면 VS Code 터미널에서 `npm run db:provision-nasdaq`를 실행하고 MySQL 관리자 비밀번호를 입력합니다. 이 명령은 `.env`에 설정된 로컬 사용자를 새로 만들고 `stocks` 조회 및 `candles` 조회·저장 권한을 부여합니다. 기존 계정 비밀번호는 변경하지 않습니다.
2. 로컬 `.env`의 `NASDAQ_API_KEY`에 [Nasdaq Basic](https://data.nasdaq.com/databases/NB/documentation?anchor=nasdaq-cloud-data-service-api)의 `XNDQ/BARS` 권한이 있는 키를 입력합니다. 기본 모드는 `delayed`이며, 실시간 권한이 있는 경우 `NASDAQ_OFFSET=realtime`을 사용합니다.
3. 최초 수집은 `npm run nasdaq:sync`를 실행합니다. 이후 별도 터미널에서 `npm run nasdaq:sync -- --watch`를 실행하면 분봉을 기본 15분마다, 일봉·주봉·월봉은 약 1시간마다 갱신합니다. `NASDAQ_POLL_SECONDS`로 조회 주기를 변경할 수 있습니다.

수집기는 `stocks`에 등록된 NASDAQ·NYSE 종목에 대해 5분봉, 30분봉, 일봉, 주봉, 월봉을 저장합니다. 같은 종목, 봉 종류, 시작 시각의 데이터가 다시 도착하면 기존 봉을 갱신합니다. Nasdaq Basic의 미국 주식 API에는 KRX 종목이 포함되지 않습니다. Nasdaq이 봉 종료 시각을 반환하지 않으므로 `close_time_utc`에는 봉 구간의 종료 경계를 저장합니다.
