# ChartReview

Node.js 22 이상과 MySQL 8을 사용합니다. 웹 화면과 API는 `127.0.0.1`의 같은 포트에서 실행됩니다.

1. `npm ci`로 MySQL 드라이버를 설치합니다.
2. `cp -n .env.example .env`로 설정 파일을 준비합니다. 기존 Workbench 연결은 `DB_HOST=127.0.0.1`, `DB_PORT=3306`, `DB_NAME=stockmarket`을 사용합니다.
3. `.env`의 `DB_USER`와 `DB_PASSWORD`에 두 테이블을 조회할 수 있는 계정 정보를 입력합니다. 전용 계정이 없으면 Workbench의 관리자 세션에서 [읽기 전용 계정 생성 SQL](database/setup/create_local_reader.sql)을 실행하고 반환된 비밀번호를 `.env`에 입력합니다.
4. `npm start`로 실행하고 [첫 화면](http://127.0.0.1:8765/)을 엽니다. [종목 목록 API](http://127.0.0.1:8765/api/stocks)에서 DB 연결을 확인할 수 있습니다.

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

4. [첫 화면](http://127.0.0.1:8765/) 또는 [MySQL 연결 상태](http://127.0.0.1:8765/api/health)를 엽니다. `docker compose down`으로 두 서비스를 중지합니다. `COMPOSE_APP_PORT`로 브라우저에서 접속할 포트를 바꿀 수 있습니다.

Compose의 `mysql` 서비스는 별도 개발 DB가 필요할 때 `docker compose --profile standalone-db up -d mysql`로 실행하는 선택 사항입니다. 이 경우 `MYSQL_*` 설정과 비어 있는 호스트 포트가 필요합니다.

### 시장 홈과 차트

- `/`에서 소개 문구가 표시된 다음 **Click to Continue**를 누르면 시장 홈(`/home`)으로 이동합니다.
- 시장 홈은 각 시장의 정규장 누적 거래량 상위 3개 종목을 보여줍니다. 토스증권 장 캘린더에서 국내·미국 시장의 정규장 시작·종료 시각을 확인합니다. 장중에는 정규장에 완전히 포함되는 완료 1분봉의 거래량을 더하고, 마감 뒤에는 최근 정규장 순위를 다음 정규장 개장까지 유지합니다. 종목명을 누르면 `/chart`로 이동합니다.
- 토스증권 거래량 상위 후보를 정규장 거래량으로 다시 정렬합니다. 장중에는 실시간 상위 후보를 추가로 확인합니다. 미국 순위는 정규장 가격과 발행주식수 또는 ETF 발행 좌수로 추정한 규모가 10억 달러 이상인 종목을 표시합니다. [토스증권 Open API](https://developers.tossinvest.com/docs/market-data)
- 홈은 15초 간격으로 새 순위를 요청하고 수집기는 최소 30초 간격으로 결과를 계산합니다. 기준 시각은 실제 분봉 시각입니다. 마감 순위는 `ml/.data/volume-KR.json`과 `ml/.data/volume-US.json`에 저장됩니다. 시각이 마감 경계에 걸친 분봉은 정규장과 시간외 거래를 나누기 어려워 집계에서 제외합니다.
- 국내장 당일 수급은 기존 토스증권 연결을 사용해 코스피·코스닥의 외국인·개인·기관 순매수 금액(매수대금 − 매도대금)을 표시합니다. 기준은 한국 날짜이며 장중 수치는 잠정치입니다. 두 시장 값이 모두 도착하면 합계를 계산합니다.
- 홈의 주요 시장 지표는 화면이 열려 있는 동안 5초마다 확인합니다. Yahoo Finance의 미국 10년물 국채금리(`^TNX`)는 전일 금리 대비 차이를 bp로, 달러인덱스(`DX-Y.NYB`)와 Coinbase의 비트코인(`BTC-USD`)은 전일 종가 대비 등락률을 %로 표시합니다. 비트코인의 전일 종가는 UTC 일봉을 기준으로 합니다. 마지막 조회 시각과 제공처의 시세 기준 시각은 각각 한국시간으로 표시합니다. 실제 값이 바뀌는 속도는 제공처의 배포 주기에 따라 다릅니다.
- 미국 증시 공포·탐욕 지수는 CNN Business 공개 데이터에서 0~100점의 지수, 심리 상태, 전일 지수 대비 점수 변화를 가져옵니다. [CNN 공포·탐욕 지수](https://www.cnn.com/markets/fear-and-greed)
- 상단 **$ / 원** 스위치는 홈과 차트의 미국 종목 가격 표시를 전환합니다. 비트코인 옆에 표시한 최신 USD/KRW 환율을 과거 차트와 예상 가격에도 동일하게 적용합니다. 스위치 선택은 브라우저에 저장합니다. [Yahoo Finance USD/KRW](https://finance.yahoo.com/quote/KRW%3DX/)

- 홈 관심종목은 토스증권의 실시간 체결을 구독합니다. 화면에서 최신 체결가와 전일 종가 대비 변동을 즉시 표시하고, 체결 시각과 시세 출처를 함께 보여줍니다. 홈이 열려 있는 탭들이 수집기의 웹소켓을 공유합니다. 연결이 끊기거나 실시간 구독 한도를 넘은 종목은 5초마다 현재가를 조회합니다. [토스증권 실시간 체결](https://developers.tossinvest.com/docs/trade)

#### 자동 뉴스 등록

연합뉴스 마켓+, 한국은행, Nasdaq, CNBC, 미국 연방준비제도, 미국 노동통계국, 유럽중앙은행의 공개 RSS·Atom 피드를 서버에서 기본 60초마다 확인합니다. 제목·출처·발행 시각·원문 링크를 표시하며, 같은 링크는 한 번만 표시합니다. 국내 뉴스와 해외 뉴스는 홈과 뉴스 페이지에서 분류별로 볼 수 있습니다. 조회가 실패한 출처는 마지막으로 받은 항목을 유지하고 화면에 갱신 지연을 표시합니다. 뉴스가 올라오는 시점은 제공처의 피드 발행 시각과 조회 주기에 따라 달라집니다.

홈은 선택한 분류의 최신 기사 최대 6개를 5초마다 번갈아 보여줍니다. 제공처의 기사 사진이 확인되면 흐릿한 배경으로 표시합니다. **뉴스 더보기**(`/news`)에서 수집한 전체 목록을 최신순으로 볼 수 있습니다. 기사 목록은 Docker에서 `news_data` 볼륨에, Node.js로 직접 실행할 때는 `.news-data/articles.json`에 저장됩니다.

홈에 노출되는 영문 제목과 뉴스 목록에서 조회한 영문 제목은 Google 번역의 공개 웹 요청으로 한국어로 바꿉니다. 번역은 원제목과 함께 저장하며, 번역 서비스 응답이 없으면 원제목을 표시합니다. 제목에 마우스를 올리면 영문 원제목을 볼 수 있고, 클릭하면 출처의 원문 기사가 열립니다.

1. 출처가 제공하는 RSS·Atom HTTPS 주소와 제목·링크 표시 조건을 확인하세요.
2. [뉴스 피드 설정](backend/news-feeds.js)의 `sources`에 `{ name: '표시 이름', category: 'market', region: 'international', url: 'https://제공처/피드' }`를 추가하세요. 매크로는 `category: 'macro'`, 국내 뉴스는 `region: 'domestic'`을 사용합니다.
3. `docker compose up -d --build api`로 반영하세요. `/api/home/news` 응답의 `sources`에서 출처별 연결 상태를 확인할 수 있습니다. 간격은 `.env`의 `NEWS_POLL_SECONDS`로 조정합니다(기본 60초, 30~3600초).

연합뉴스 RSS는 개인용 로컬 실행에 기본 연결됩니다. 상업적으로 제공하려면 사전 서면 허가가 필요하며 `.env`의 `NEWS_YONHAP_ENABLED=0`으로 끌 수 있습니다. 별도의 뉴스 API를 연동하는 경우 이용 권한·요청 한도·기사 표시 조건을 확인하고 API 키는 서버 `.env`에 보관하세요. [연합뉴스 RSS 이용 조건](https://www.yna.co.kr/rss/index) · [한국은행 RSS](https://www.bok.or.kr/static/view/popup/rss_popup.html) · [연준 RSS](https://www.federalreserve.gov/feeds/feeds.htm) · [미국 노동통계국 RSS](https://www.bls.gov/feed/)

### 투자 대가들

[투자 대가들](http://127.0.0.1:8765/investors)에서 이름이나 좌우 화살표로 인물을 선택합니다. `/investors?person=wood`처럼 인물별 주소를 공유할 수 있습니다.

- 퍼싱 스퀘어, 듀케인, 아크, 브리지워터, 사이언은 [13F.info](https://13f.info/)의 분기별 전체 공시에서 옵션을 제외한 평가액으로 비중을 계산합니다. 같은 분기의 추가 보유 공시는 전체 공시에 합산하고, 정정된 전체 공시가 있으면 해당 공시를 우선합니다. 달리오는 설립한 운용사의 자료, 버리는 마지막으로 확인한 과거 공시입니다.
- 린치와 보글 페이지는 각각 [FMAGX](https://stockanalysis.com/quote/mutf/FMAGX/holdings/)와 [VOO](https://stockanalysis.com/etf/voo/holdings/)의 상위 25개 종목을 보여줍니다. 비중의 분모는 펀드 전체 순자산입니다. 개인의 현재 보유 종목을 추정하지 않습니다.
- **전 분기 대비 변동**은 연속한 두 분기 말의 보유 종목을 비교합니다. 한 분기에만 나타나는 종목은 신규 매수 또는 전량 매도로 추정합니다. 공시 생략, 종목 변경, 합병 등에 따른 차이가 포함될 수 있습니다. 두 분기 모두 보유하면 반올림 전 비중 차이(%p)로 확대와 축소를 구분합니다. 주가만 변해도 비중은 달라집니다.
- `GET /api/investors/:id`는 마지막 확인 후 24시간이 지난 첫 요청에서 운용사의 두 분기 공시 또는 펀드의 월별 상위 25개를 조회합니다. 응답이 늦으면 저장된 자료를 먼저 반환하며, 오류가 나면 한 시간 뒤부터 재시도합니다. 서버에서 갱신한 자료는 메모리에 유지합니다. 배포에 포함할 초기 자료는 프로젝트 루트에서 `node backend/investor-portfolios.js`로 다시 만들 수 있습니다.
- 두 펀드의 **분기 비교 자료**는 별도로 관리합니다. [마젤란 6월](https://www.sec.gov/Archives/edgar/data/61397/000003540226005477/QTLY_21_20260630.htm)과 [9월](https://www.sec.gov/Archives/edgar/data/61397/000006139726000124/filing13570.htm), [뱅가드 6월](https://www.sec.gov/Archives/edgar/data/36405/000110465926102240/tm2620528d8_ncsrs.htm)과 [9월](https://www.sec.gov/Archives/edgar/data/36405/000003640526000657/vg_500index.htm)의 보통주 명세를 사용하며 조건부 가치 수령권(CVR)은 제외합니다. 다음 분기에는 `backend/fund-quarters.json`에 각 펀드의 직전 분기와 새 분기를 시간순으로 넣습니다. `equities` 행은 티커, 종목명, 주식 수, 평가액 순이며 평가액은 해당 명세의 순자산(`netAssets`)과 같은 단위를 사용합니다.
- 에크먼, 우드, 달리오, 보글의 사진은 Wikimedia Commons에서 제공하며, 나머지 사진은 Forbes와 Catholic Schools Foundation에서 불러옵니다. 각 사진 아래에 원본 링크와 출처를 표시합니다.

### 전체 종목 검색

상단 검색창에서 토스증권 Open API가 제공하는 국내·미국 종목을 코드나 종목명으로 검색할 수 있습니다. 수집기가 거래소별 활성 종목 목록을 하루 단위로 갱신하고, 제공되는 영문명도 검색에 사용합니다. 로컬 목록은 `ml/.data/stock-catalog.json`에 저장되며, 입력할 때마다 토스증권에 요청하지 않습니다. [토스증권 OpenAPI 명세](https://openapi.tossinvest.com/openapi-docs/latest/openapi.json)

상시 수집 종목의 차트는 MySQL에서 불러옵니다. 검색으로 찾은 다른 종목은 선택한 봉의 시세를 토스증권에서 요청합니다. 날짜별 상승·하락 예측은 검색 가능한 종목에서 필요한 확정 일봉을 확보한 경우 제공됩니다. Docker에서 API는 내부 네트워크의 수집기에 시세 요청을 보냅니다. Docker 없이 두 프로세스를 실행하면 같은 컴퓨터의 `127.0.0.1:8770`으로 연결됩니다.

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
python ml/train_next_day_forecast.py --architecture gru
python ml/train_next_day_forecast.py --architecture cnn
```

기준일 바로 다음 거래일에는 차트의 **다음 거래일 예측 모델**에서 CNN 또는 GRU를 선택할 수 있습니다. 학습한 CNN 파일(`ml/.data/next-day-cnn-model.json`)이 있으면 CNN이 기본으로 선택됩니다. 두 모델은 최근 확정 종가 8개로 계산한 7개 일간 로그 수익률, 그 절댓값, 7개 수익률의 표준편차를 입력받습니다. CNN은 연속 3거래일마다 같은 필터를 적용해 총 다섯 구간의 특징을 요약합니다. 두 모델 모두 예상 시가·고가·저가·종가와 상승·하락 확률을 출력하며, 같은 테스트 기간으로 정확도와 OHLC 평균 절대 오차를 평가합니다.

2~30거래일을 선택하면 거래일마다 예상 일봉을 보여줍니다. 최근 7거래일 수익률 흐름과 비슷한 과거 구간의 시가·고가·저가·종가를 사용하고, 목표일 예상 종가에 맞도록 경로를 조정한 참고 시나리오입니다. **일봉 상세 날짜**에서 원하는 날의 예상 가격을 확인할 수 있습니다.

#### 예측 기록과 실제 결과

차트 바로 아래 **날짜별 예측·실제 비교**는 상시 수집기가 검색 목록의 국내·미국 종목을 순차적으로 처리한 기록입니다. 거래소 현지 시간 20:15 이후 최근 확정 일봉을 확인해 다음 거래일의 방향과 종가를 7거래일 변동성 CNN으로 예측합니다. 개장 전에 저장된 예측을 실제 수정종가 수익률과 비교하며, 보합과 예측 확률 동률은 방향 판정에서 제외합니다. 종목마다 새 기록을 한 행씩 쌓고, 마감 뒤 일봉이 확인되면 같은 행에 실제값을 채웁니다. 휴장일은 거래소 일정에 따라 건너뜁니다.

자동 비교 기록은 `ml/.data/daily-forecasts.sqlite`에 저장됩니다. Compose는 API와 수집기가 이미 공유하는 `ml/.data` 폴더를 사용합니다. 컨테이너를 재시작하면 아직 처리하지 않은 종목부터 이어집니다. 데이터가 늦게 오면 다음 수집 주기에 재시도하며, 아직 학습 입력에 필요한 연속 일봉이 없는 경우 표에 상태를 표시합니다. 전체 순회는 토스증권의 종목별 일봉 요청 시간을 따릅니다.

MySQL 관리자 세션에서 `StockMarket` 스키마를 선택하고 [예측 테이블 마이그레이션](database/migrations/002_create_forecast_predictions.sql)을 실행합니다. `.env`의 애플리케이션 계정에는 새 테이블에 대해 `SELECT`, `INSERT`, 그리고 `settled_at_utc`, `actual_adjusted_anchor_close`, `actual_adjusted_target_close`, `actual_target_close`, `actual_return`, `actual_direction` 열에 `UPDATE` 권한을 부여합니다.

- MySQL 상시 수집 종목에서 **조회**를 누르면 당시의 기준일·종가, 목표일, 확률, 모델 버전, 목표일 예상 종가가 `forecast_predictions`에 저장됩니다.
- 토스증권 상시 수집기가 목표 거래소의 현지 날짜가 지난 뒤 해당 날짜의 수정주가와 실제 종가를 확보하면 결과를 자동으로 기록합니다. 수집 데이터가 이미 준비된 경우 `npm run forecasts:settle`로 즉시 처리할 수 있습니다.
- 기준일과 목표일의 수정주가로 `actual_return`을 계산합니다. 상승은 `UP`(1), 하락은 `DOWN`(0), 같은 가격은 `FLAT`으로 저장합니다. 실제 수익률 0.03은 3%입니다.
- [예측 평가 SQL](database/queries/002_evaluate_forecast_predictions.sql)에서 모델·거래일 수·통화별 방향 정확도, 브라이어 점수, 목표 종가 평균 절대 오차를 확인할 수 있습니다. 방향 점수의 표본 수에는 확정된 `UP`·`DOWN`만 들어갑니다.
- 대시보드의 **예측 기록**은 각 조회를 표시합니다. **성능 평가**에서는 종목·기준일·목표일·모델 버전·예측 방식이 같은 기록 중 처음 발행한 예측만 집계합니다.
- **예측 기록**의 그래프는 선택한 조회의 예상 종가와 실제 종가를 비교합니다. **다음 거래일 모델 성능**에서는 CNN·GRU와 단순 기준선의 방향 정확도와 종가 수익률 평균 절대 오차를 비교합니다. 다른 과거 테스트에서 나온 모델은 각 테스트 기간과 기준선을 표시합니다.
- **과거 구간 검증**은 같은 최종 테스트 데이터로 GRU와 과거 상승 빈도를 비교합니다. 학습에 사용한 Python 환경에서 `python ml/evaluate_date_forecast.py`를 실행하면 현재 모델의 전체·거래일 수·종목·기준일 연도별 검증 결과를 다시 생성합니다.

### 토스증권 시세 수집

1. 프로젝트의 로컬 `.env`에 `TOSS_CLIENT_ID`와 `TOSS_CLIENT_SECRET`을 넣고 토스증권에서 실행 컴퓨터의 IP를 허용합니다. 기존 MySQL 계정에는 `stocks` 조회와 `candles` 조회·저장 권한이 필요합니다.
2. `npm run toss:sync`를 실행하면 국내·미국 종목의 데이터를 한 번 수집합니다.
3. 이후 `npm run toss:sync -- --watch`로 최근 봉을 기본 60초 간격으로 다시 수집합니다. 대시보드 서버인 `npm start`는 별도 터미널에서 실행합니다. 같은 종목에 Nasdaq과 토스증권 수집기를 동시에 실행하면 공급원 데이터가 섞일 수 있으므로 한 가지만 실행하세요.

토스증권이 반환한 1분봉에서 5분봉·30분봉을, 일봉에서 주봉·월봉을 집계합니다. 조회 범위 맨 앞의 집계 봉은 일부 데이터만 포함할 수 있어 저장하지 않습니다. 최신 집계 봉은 진행 중일 수 있으며 다음 수집에서 갱신됩니다. `close_time_utc`는 봉 구간의 종료 경계입니다. 토스증권 시세의 사용 범위는 [오픈 API 서비스 이용 약관](https://home.tossinvest.com/ko/terms/v2?id=752)을 따릅니다.

#### 수집 상태 API

`GET /api/collector/status`는 상시 수집기의 마지막 활동 시각과 수집·판정 오류 코드, 종목별 마지막 저장 성공 시각, 최신 실제·수정주가 확정 일봉 날짜를 반환합니다. `expectedDailyDate`는 거래소 현지 날짜 기준의 직전 거래일입니다. 상태는 공유 디렉터리의 `ml/.data/collector-status.json`에 기록합니다. 마지막 활동 이후 수집 간격의 세 배 또는 120초 중 큰 값이 지나면 `stale`로 표시합니다.

대기 기록의 `reason`은 `TARGET_DATE_NOT_FINAL`(거래소 현지 목표일이 아직 지나지 않음), `MISSING_ADJUSTED_ANCHOR`·`MISSING_ADJUSTED_TARGET`(해당 날짜의 수정주가 누락), `MISSING_RAW_TARGET`(목표일 실제 확정 종가 누락), `READY_FOR_SETTLEMENT`(판정에 필요한 데이터 준비 완료)입니다. 같은 종목·기준일·목표일은 한 항목으로 묶고, 목표일이 지난 항목을 먼저 최대 100개 보여줍니다. `hasMore`가 참이면 추가 항목이 있습니다. `/api/health`는 Compose 시작 조건인 DB 준비 상태를 계속 확인합니다.

### Nasdaq Data Link 수집

1. 로컬 수집 계정이 없다면 VS Code 터미널에서 `npm run db:provision-nasdaq`를 실행하고 MySQL 관리자 비밀번호를 입력합니다. 이 명령은 `.env`에 설정된 로컬 사용자를 새로 만들고 `stocks` 조회 및 `candles` 조회·저장 권한을 부여합니다. 기존 계정 비밀번호는 변경하지 않습니다.
2. 로컬 `.env`의 `NASDAQ_API_KEY`에 [Nasdaq Basic](https://data.nasdaq.com/databases/NB/documentation?anchor=nasdaq-cloud-data-service-api)의 `XNDQ/BARS` 권한이 있는 키를 입력합니다. 기본 모드는 `delayed`이며, 실시간 권한이 있는 경우 `NASDAQ_OFFSET=realtime`을 사용합니다.
3. 최초 수집은 `npm run nasdaq:sync`를 실행합니다. 이후 별도 터미널에서 `npm run nasdaq:sync -- --watch`를 실행하면 분봉을 기본 15분마다, 일봉·주봉·월봉은 약 1시간마다 갱신합니다. `NASDAQ_POLL_SECONDS`로 조회 주기를 변경할 수 있습니다.

수집기는 `stocks`에 등록된 NASDAQ·NYSE 종목에 대해 5분봉, 30분봉, 일봉, 주봉, 월봉을 저장합니다. 같은 종목, 봉 종류, 시작 시각의 데이터가 다시 도착하면 기존 봉을 갱신합니다. Nasdaq Basic의 미국 주식 API에는 KRX 종목이 포함되지 않습니다. Nasdaq이 봉 종료 시각을 반환하지 않으므로 `close_time_utc`에는 봉 구간의 종료 경계를 저장합니다.
