# ChartReview 프로젝트 복습 노트

ChartReview는 한국·미국 주식의 시세와 시장 정보를 보여주고, 등록 종목의 목표 거래일 상승·하락 확률을 계산하는 웹앱이다. 종목을 검색하고 차트를 열면 **프론트엔드 → 백엔드 → MySQL 또는 외부 시세**의 흐름을 볼 수 있다. 예측을 조회하면 **수정주가 → 모델 추론 → MySQL 기록 → 실제 결과 확정**까지 이어진다.

본문을 노션에 붙여 넣고, 아래 두 PNG를 원하는 위치에 첨부하면 된다. 경로는 프로젝트 루트 기준이다. VS Code에서 빠른 열기 단축키를 누르고 `frontend/app.js:203`처럼 입력하면 해당 위치로 갈 수 있다.

## 화면 와이어프레임

![ChartReview 홈과 차트의 데스크톱 와이어프레임](./chartreview-wireframe.png)

홈은 **뉴스 → 전일 거래량 순위 → 주요 시장 지표 → 국내장 당일 수급** 순서다. 상단에서 종목을 검색하거나 순위를 누르면 차트 화면에 해당 종목이 열린다. 차트 화면은 왼쪽의 가격·거래량·기술 지표, 오른쪽의 날짜별 방향 예측, 아래의 예측 기록·성능 평가로 구성된다. 와이어프레임의 차트와 수치는 화면 구성 설명용이다.

## 코드 연결 구조도

![ChartReview 요청과 응답, 데이터 수집, 모델 학습 및 예측 판정 구조도](./chartreview-code-flow.png)

| 계층 | 역할 | 처음 열어 볼 코드 |
| --- | --- | --- |
| 프론트엔드 | 요소 배치, 사용자 입력, API 호출, 차트와 표 렌더링 | `frontend/home.html`, `frontend/index.html`, `frontend/home.js`, `frontend/app.js` |
| 백엔드 | 페이지·API 응답, 파라미터 검증, DB 질의, 모델 추론 | `backend/server.js:185`, `backend/forecast.js:119` |
| 데이터베이스 | 종목, 시간봉, 예측과 실제 결과 저장 | `database/migrations/001_create_stocks_and_candles.sql`, `database/migrations/002_create_forecast_predictions.sql` |
| 딥러닝 | 과거 수정주가로 학습·검증하고 모델 가중치를 JSON으로 내보냄 | `ml/train_next_day_forecast.py:70`, `ml/train_date_forecast.py:74` |
| 실행 환경 | 같은 Docker 이미지로 웹 API와 수집기 프로세스 실행 | `Dockerfile`, `compose.yaml:20` |

## 프론트엔드

### 홈과 차트는 어떻게 분리되어 있나

`backend/server.js:21`의 `assets` 맵이 `/` 요청에는 `frontend/home.html`, `/chart` 요청에는 `frontend/index.html`을 보낸다. 두 페이지에는 공통 스타일 `styles.css`와 종목 검색 모듈 `stock-search.js`가 쓰인다. 홈 전용 스타일은 `home.css`에 있다.

HTML이 요소의 위치와 접근성 이름을 잡고, JavaScript가 `fetch()`로 JSON을 받아 요소의 내용을 채운다. 주가 차트는 `<canvas>`에서 그린다. `GET`은 데이터를 읽을 때, `POST`는 예측 기록을 남길 때 쓰인다.

| 화면에서 하는 일 | 프론트엔드 코드 | 호출 API와 결과 |
| --- | --- | --- |
| 홈에서 뉴스 분류 선택 | `home.js:59`의 `renderNews()` | `GET /api/home/news` 응답의 `articles`를 분류해 표시한다. 분류 버튼은 받아둔 목록을 화면에서 필터링한다. |
| 국내·미국 거래량 순위 보기 | `home.js:121`의 `renderMarkets()` | `GET /api/home/volume`의 `markets`에 종목, 전일 종가, 등락, 거래량, 집계 범위가 들어 있다. |
| 국채금리·달러인덱스·비트코인 보기 | `home.js:153`의 `renderMacroQuote()` | `GET /api/home/macro`의 `quotes`를 표시한다. 국채금리는 bp, DXY와 BTC는 %로 변환한다. BTC 비교값은 UTC 일봉 종가다. |
| 국내장 수급 보기 | `home.js:217`의 `refreshInvestorFlows()` | `GET /api/home/investor-flows`의 `markets`와 `total`로 한국 시간 기준 당일의 시장별 수급과 합계를 표시한다. |
| 종목 코드·이름 검색 | `stock-search.js:50`의 `lookup()` | `GET /api/stocks/search?q=…`의 `results`를 목록으로 보여준다. |
| 봉 종류를 바꾸거나 차트 열기 | `app.js:88`의 `selectInterval()`, `app.js:248`의 `loadCandles()` | `GET /api/stocks/{exchange}/{symbol}/candles`에서 `candles`를 받아 `state.candles`에 저장한다. |
| 예측 기록과 평가를 열기 | `evaluation.js:84`의 `startForecastEvaluation()` | `/api/forecast-predictions`, `/api/forecast-evaluation`, `/api/forecast-backtest`를 읽어 각각 표로 그린다. |

### 종목 검색에서 캔들이 그려지기까지

1. `stock-search.js`가 짧은 입력 대기 후 검색한다. 입력이 바뀌면 이전 요청을 `AbortController`로 취소한다.
2. 홈에서 검색 결과를 고르거나 순위에서 종목을 누르면 `stockChartPath()`가 `/chart?exchange=KRX&symbol=005930` 같은 주소를 만든다.
3. 차트 화면의 `refreshDashboard()`(`app.js:287`)가 URL의 거래소·종목을 해석한다. 차트 상단에서 직접 고르면 `selectStock()`(`app.js:81`)가 현재 종목을 바꾼다.
4. `loadCandles()`가 현재 종목·봉 종류로 API를 호출한다. `drawChart()`(`app.js:640`)가 각 OHLC 가격을 화면 좌표로 변환해 캔들, 거래량, 이동평균선, 볼린저밴드 및 하단 지표를 그린다.
5. `chart-viewport.js:6`의 `chartWindow()`와 `zoomChartWindow()`는 이미 받아 둔 배열에서 화면에 보이는 범위를 계산한다. **봉 종류 변경**은 새 API 요청을 보내고, **확대·축소와 좌우 이동**은 표시 범위를 바꾼다.

`syncForecastStocks()`(`app.js:145`)는 차트에서 검색한 종목을 예측란의 기본값으로 맞춘다. 검색 가능한 종목의 범위가 예측 가능한 범위보다 넓다. MySQL에 등록되지 않은 종목은 차트를 열 수 있어도 예측란에서 지원 여부가 표시된다.

## 백엔드

### 서버가 요청을 처리하는 방식

`backend/server.js:185`에서 Node.js의 `node:http`로 요청을 받는다. URL이 화면이나 JS·CSS 경로면 정적 파일을 보내고, API 경로면 담당 함수를 호출한다. DB를 사용하는 요청은 `db.js:4`의 `createDatabase()`가 만든 `mysql2/promise` 연결 풀을 재사용한다.

**예제 요청** `GET /api/stocks/KRX/005930/candles?interval=1d&indicators=1&limit=132`

1. `listCandles()`(`server.js:111`)가 봉 종류와 개수를 검사하고 `stocks`에서 `stock_id`를 찾는다.
2. 등록 종목은 MySQL의 `candles`를 읽는다. 검색 목록에만 있는 종목은 `catalog-charts.js:95`의 `catalogCandles()`를 통해 수집기에 요청한다.
3. `calculateIndicators()`(`indicators.js:55`)에 오래된 순서부터 정렬된 종가를 전달한다. 충분한 기록으로 지표를 계산한 뒤 응답 개수에 맞춰 자른다.
4. `date`, `open`, `high`, `low`, `close`, `volume`, `indicators`가 들어 있는 JSON을 돌려준다. 프론트엔드는 그 값을 그린다.

| 차트 지표 | 계산과 해석 |
| --- | --- |
| SMA 5·10·20·50·100·200 | 최근 N개 봉의 종가 산술평균이다. 일봉이면 20일선, 5분봉이면 20개의 5분봉 평균이다. |
| 볼린저밴드 | 20개 봉 종가의 평균에서 표준편차 두 배를 더하고 뺀 폭이다. |
| RSI | 최근 14개 봉의 상승폭과 하락폭을 비교한다. |
| MACD | 12·26개 봉의 지수이동평균 차이다. 시그널은 MACD의 9개 봉 지수이동평균이다. |

차트에 표시되는 지표와 모델 입력은 각 코드에서 따로 정한다. 다음 거래일 GRU는 7거래일 수익률과 변동성을 사용한다. 여러 거래일 GRU는 RSI와 볼린저밴드 관련 값을 사용한다. 홈의 매크로 시세와 뉴스는 화면용 데이터다.

### 홈 API가 연결하는 데이터 출처

| API | 연결 코드 | 필요한 데이터 |
| --- | --- | --- |
| `/api/home/news` | `news-feeds.js:107`의 `getMarketNews()` | 등록한 RSS·Atom 피드의 제목, 발행 시각과 원문 링크를 모아서 보여준다. |
| `/api/home/volume` | `home-market.js:164`의 `homeMarketVolumes()` | 기본 연결은 토스증권의 국내·미국 거래량 상위 후보를 전일 일봉으로 다시 정렬한다. 미국은 전일 종가와 발행주식수 또는 ETF 좌수로 추정한 규모가 10억 달러 이상인 종목만 포함한다. 화면에 순위 집계 범위를 표시한다. |
| `/api/home/macro` | `macro-quotes.js:55`의 `homeMacroQuotes()` | Yahoo Finance의 `^TNX`·`DX-Y.NYB`와 Coinbase의 `BTC-USD` 시세를 조회한다. |
| `/api/home/investor-flows` | `home-market.js:217` → `catalog-charts.js`의 내부 `/investor-flows` → `sync-toss.js`의 `investorTrading()` | 토스증권이 제공하는 당일 코스피·코스닥 투자자별 매수대금에서 매도대금을 뺀다. 두 시장의 값이 모두 있으면 합계를 계산한다. |

## MySQL과 수집기

### 데이터 구조

| 테이블 | 저장 대상 | 키와 관계 |
| --- | --- | --- |
| `stocks` | 거래소, 종목 코드, 종목명 | 기본키 `id`, 고유키 `(exchange, symbol)` |
| `candles` | 각 봉의 시작·끝 시각, 시가·고가·저가·종가·거래량 | 복합 기본키 `(stock_id, candle_interval, open_time_utc)`, `stock_id`는 `stocks.id` 참조 |
| `forecast_predictions` | 예측 시각, 기준일·목표일, 확률, 모델 버전, 목표 가격, 실제 결과 | 기본키 `id`, `stock_id`는 `stocks.id` 참조, `(actual_direction, target_date)`로 대기 기록 조회 |

종목 하나는 여러 가격 봉과 여러 예측에 연결된다. `stock_id` 외래키가 각 데이터가 어느 종목의 것인지 이어 준다. `path_absolute_error`는 실제 목표 종가와 예상 목표 종가가 채워지면 MySQL이 계산하는 생성 열이다.

### 시세가 DB로 들어가는 흐름

1. `backend/sync-toss.js:36`의 `createTossClient()`가 서버 쪽에서 인증하고 토스증권 시세를 읽는다.
2. `sync()`(`sync-toss.js:225`)가 MySQL의 수집 대상 종목을 읽고, 1분봉과 일봉을 가져온다.
3. `buildCandles()`(`sync-toss.js:197`)가 1분봉을 5분·30분으로 묶고, 일봉을 주봉·월봉으로 묶는다. 봉 시각은 UTC로 저장하고 거래일 구분에는 거래소의 현지 시각을 쓴다.
4. 한 종목의 5개 봉 종류를 하나의 트랜잭션으로 기록한다. `candles-store.js:1`의 `saveBars()`는 복합 기본키가 같은 봉을 받으면 기존 행을 업데이트한다. 수집을 반복해도 같은 봉이 새 행으로 쌓이지 않는다.

### 가격이 들어 있는 세 가지 저장 위치

| 저장 위치 | 내용 | 읽는 코드 |
| --- | --- | --- |
| MySQL `candles` | 차트에 보여주는 실제 OHLCV, 예측 가격을 만들 때 쓸 기준일 실제 종가 | `server.js`의 `listCandles()`, `forecastPrices()` |
| `ml/.data/forecast-daily.json` | 종목별 최근 확정 수정종가. 수집기가 거래소 현지 날짜별로 갱신 | `forecast-cache.js`가 읽고 쓰며 `getForecast()`와 `settlePredictions()`가 사용 |
| `ml/.data/toss-adjusted-daily.json` | 과거 수정 OHLCV와 RSI·볼린저밴드 등 학습용 스냅샷 | `ml/fetch-toss-history.js`가 생성하고 Python 학습 코드가 읽음. 최근 예측용 데이터가 비었거나 더 오래된 경우 서버도 스냅샷을 확인함 |

수정주가는 액면분할 같은 기업행동이 수익률에 주는 왜곡을 줄이는 데 쓰인다. 예측 화면의 가격 경로와 일봉은 예측한 **변화율**을 실제 시세에 적용하므로 현재 차트의 가격 단위와 이어진다.

## 딥러닝 모델

### 실습 노트북에서 웹 서비스까지

| 학습 순서 | 파일 | 공부할 내용 |
| --- | --- | --- |
| 신호 샘플 만들기 | `notebooks/01_rsi_bollinger_10d.ipynb` | RSI 30 이하이고 종가가 볼린저밴드 하단 이하인 날을 골라 10거래일 뒤 수익률과 짝짓는다. |
| 검증 표본 확대 | `notebooks/02_rsi_bollinger_expanded.ipynb` | 장기 수정주가로 신호를 늘리고, 시간 순서대로 분리해 모델을 비교한다. |
| 목표 날짜별 예측 | `notebooks/03_date_forecast.ipynb`, `ml/train_date_forecast.py` | 기준일 이후 여러 거래일에 대한 상승확률을 학습·보정한다. |
| 다음 거래일 일봉 학습 | `ml/train_next_day_forecast.py` | 최근 7거래일 수익률과 변동성에서 다음 일봉의 가격과 방향을 함께 예측한다. |

### 다음 거래일 CNN과 GRU가 받는 입력과 내는 값

`ml/train_next_day_forecast.py`의 `dataset()`에서 확정 종가 **8개**로 일간 로그 수익률 **7개**를 계산한다. 각 거래일에 수익률·수익률의 절댓값·7개 수익률의 표준편차를 넣으므로, 한 입력의 크기는 `7 × 3`이다. 상승 분류의 기준은 다음 거래일 수정종가가 기준일 수정종가보다 높은지다. 보합은 방향 분류 학습과 평가에서 제외하되, 가격 학습에는 사용한다.

- `NextDayCNN`은 12개 필터를 연속 3거래일에 적용하면서 하루씩 옮겨 총 5개 구간을 읽는다. 그 결과인 60개 특징을 `Linear(60, 5)`로 전달한다.
- `NextDayGRU`는 7개 시점의 정보를 읽어 은닉 상태를 갱신한다. `nn.GRU(3, 12)`의 마지막 은닉 상태를 `Linear(12, 5)`로 전달한다.

두 모델의 출력은 **시가 변화, 종가 변화, 위꼬리 크기, 아래꼬리 크기, 방향 점수(logit)** 다. 꼬리 크기로 고가와 저가가 캔들 몸통을 감싸도록 계산한다. 방향 점수는 별도 기간으로 보정한 뒤 상승확률로 변환한다.

학습 코드는 시간 순서대로 **학습 → 검증 → 확률 보정 → 최종 테스트** 구간을 나눈다. 학습 구간의 평균과 표준편차로 입력을 표준화하고, 검증 구간으로 가중치를 고른다. 최종 테스트는 모델을 고르는 데 쓰지 않는다.

### Python과 Node.js의 연결

- Python의 `train()`이 학습한 가중치, 정규화 값, 확률 보정 계수, 검증 결과를 CNN은 `next-day-cnn-model.json`, GRU는 `next-day-forecast-model.json`으로 내보낸다. 차트에서는 파일이 준비된 모델을 선택할 수 있고 CNN을 먼저 표시한다.
- `backend/forecast.js`의 `getForecast()`가 거래소 일정으로 목표일의 거래일 수를 계산한다. 기준일에서 1거래일 뒤면 `nextDayForecast()`가 선택한 모델의 JSON을 읽고, `recentVolatilityWindow()`가 Python과 같은 입력을 만든다.
- `cnnLogits()`와 `gruLogits()`가 각 JSON의 가중치로 모델 계산을 재현한다. 학습은 Python에서 하고, 웹 요청의 추론은 Node.js 안에서 끝난다.
- 2~30거래일 목표는 `date-forecast-model.json`을 쓴다. 이 모델의 GRU 실험은 지표가 만들어진 최근 60개 거래일의 RSI, 밴드 내 위치, 일간 수익률, 밴드 폭을 입력으로 쓴다. 현재 로컬 학습 결과에서 GRU 혼합 비중은 0이므로 이 기간의 기본 화면에는 과거 상승 빈도가 사용된다. GRU 실험 옵션은 그 기간의 GRU 확률을 별도로 볼 때 쓴다.

### 현재 저장된 다음 거래일 모델의 평가

| 항목 | 검증 결과 |
| --- | --- |
| 학습 샘플 | 40,689개 |
| 최종 테스트 기간 | 기준일 2023년 1월 2일부터 마지막 목표일 2026년 11월 27일까지 |
| 테스트 표본 | 일봉 8,866개, 보합을 제외한 방향 8,797개 |
| 방향 정확도 | CNN 48.2%, GRU 49.5%, 학습 구간에서 다수였던 상승을 항상 택하는 기준선 53.3% |
| 브라이어 점수 | CNN 0.2505, GRU 0.2504 |
| 목표 종가 수익률 평균 절대오차 | CNN과 GRU 모두 약 2.17%p |

방향 정확도는 상승·하락을 얼마나 맞혔는지를 본다. 브라이어 점수는 상승확률과 실제 상승 여부의 차이를 제곱해 평균한 값이라 작을수록 좋다. 종가 수익률 오차는 예측 수익률과 실제 수익률의 차이를 보므로 원화·달러 단위 가격 오차와 구분해 해석한다. 이번 테스트의 방향 성능은 기준선을 밑돌았다.

## 예측 버튼에서 실제 결과 확정까지

1. **예측 날짜 열기** · `frontend/app.js`의 `prepareForecast()`가 날짜 없이 `GET /api/stocks/{exchange}/{symbol}/forecast`를 보낸다. 응답의 `targets`로 목표일 범위를 지정하고 `nextDayModels`로 다음 거래일 모델 목록을 채운다.
2. **예측 요청 보내기** · `submitForecast()`가 같은 경로에 `date`와 `method`를 붙여 `POST`한다. 요청 헤더 `X-ChartReview-Action: record-forecast`는 저장 동작을 명시한다.
3. **종목·날짜 검증과 추론** · `forecastStock()`(`server.js:151`)가 등록 종목인지 확인하고 `getForecast()`를 호출한다. 기준일은 최근 확정 수정종가 날짜다. 거래소 휴장일이나 허용 범위를 벗어난 목표일은 거절한다.
4. **화면 가격 복원과 저장** · `forecastPrices()`가 MySQL에서 실제 시세를 읽는다. 다음 거래일은 모델에서 나온 네 가격의 변화율에 기준일 실제 종가를 곱해 `chart.candle`을 만든다. 서버는 `recordForecast()`(`forecast-predictions.js:8`)로 확률과 모델 버전, 예상 **목표 종가**를 저장하고 `predictionId`를 응답에 포함한다. 응답의 예상 OHLC는 화면에서 캔들을 그리는 데 쓰인다.
5. **장 이후 실제 결과 확정** · 수집기가 `settlePredictions()`(`forecast-predictions.js:60`)를 호출한다. 거래소 현지 날짜가 지난 뒤 기준일·목표일의 수정종가와 목표일 실제 종가가 모두 준비되면 실제 수익률과 `UP`·`DOWN`·`FLAT`을 업데이트한다.
6. **평가 표 읽기** · `forecast-evaluation.js:32`의 `evaluationSummary()`가 `database/queries/002_evaluate_forecast_predictions.sql`을 실행한다. 동일 조건을 여러 번 조회한 경우 첫 예측을 집계한다. 보합은 방향 정확도와 브라이어 점수에서 제외한다.

다음 거래일은 CNN 또는 GRU가 계산한 **예상 일봉 하나**를 보여준다. 2~30거래일 목표의 `estimateCandlePath()`는 최근 7거래일과 비슷했던 과거 구간을 고른다. 과거 상승·하락 사례의 목표일까지 수익률 중간값을 확률로 섞어 예상 목표 종가를 계산하고, 여기에 맞춰 선택한 구간의 가격을 조정한다. `renderForecastChart()`는 `chart.candles`의 예상 일봉을 거래일별로 그린다. 사용자는 **일봉 상세 날짜**에서 각 시가·고가·저가·종가를 확인할 수 있다.

예측 화면의 **기준일**, **목표일**, **거래일 수**를 함께 봐야 한다. 수집이 늦으면 기준일이 뒤로 밀려 사용자가 생각한 ‘내일’도 모델 기준으로는 2거래일 이상일 수 있다. 브라우저를 닫아도 수집기가 실행 중이고 데이터가 확보되면 실제 판정이 진행된다.

### 연결되는 코드 발췌

`frontend/app.js:216`에서 목표일과 예측 방식을 URL에 붙여 요청한다.

```js
const result = await getJson(`${endpoint}?${new URLSearchParams({ date, method })}`, request.signal, {
  method: 'POST', headers: { 'X-ChartReview-Action': 'record-forecast' },
});
```

`backend/server.js:161`은 같은 `date`와 `method`를 모델 함수에 전달한다. 저장이 필요한 요청에서는 `server.js:176`이 예측 결과를 DB에 기록한다.

```js
const result = await getForecast(stock, date, url.searchParams.get('method') ?? 'selected', issuedAt);
// 차트 가격 계산 이후, POST 요청을 처리하는 블록
result.predictionId = await recordForecast(pool, stock.id, issuedAt, result);
```

`ml/train_next_day_forecast.py`의 `train()`이 만든 JSON을 `backend/forecast.js:92`가 읽는다. `window.features`는 `recentVolatilityWindow()`로 만든 최근 7거래일의 입력이다.

```js
const [open, close, upper, lower, direction] = gruLogits(model, window.features);
```

## Docker와 파일 공유

| 구성 | 역할 |
| --- | --- |
| `api` 서비스 | `Dockerfile`의 기본 실행 명령으로 `backend/server.js`를 실행한다. 로컬 브라우저는 호스트의 8765 포트로 접근한다. |
| `collector` 서비스 | 같은 이미지로 `node backend/sync-toss.js --watch`를 실행한다. 내부의 8770 포트에서 검색 종목 시세와 홈용 수급 등을 API에 제공한다. |
| MySQL | 기본 구성에서는 Mac에 설치된 MySQL을 컨테이너가 `host.docker.internal`로 접근한다. Compose의 `standalone-db` 프로필은 별도 개발용 MySQL 서비스다. |
| `ml/.data` 마운트 | 호스트의 모델·거래소 일정·캐시 파일을 두 서비스가 공유한다. `api`는 읽기 전용으로 접근하고 `collector`는 수집 캐시를 쓸 수 있다. |

`GET /api/health`는 MySQL 테이블 접근 상태를 확인한다. `GET /api/collector/status`는 마지막 수집·판정 시각과 지연 이유를 보여준다. 학습 모델과 데이터, 실제 접속 정보가 든 `.env`는 로컬 파일로 관리한다. 문서와 프로젝트를 공유할 때는 `.env.example`의 변수 이름을 참고하면 된다.

## 복습 실습

### 한 번의 요청을 직접 따라가기

1. 브라우저 개발자 도구의 **Network** 탭을 연다. 홈에서 삼성전자를 검색하고 차트에서 일봉을 고른 뒤 `stocks/search`와 `candles`의 URL, 상태 코드, 응답 JSON을 확인한다.
2. 차트에서 5분봉으로 바꿔 `interval`이 달라지는지, 확대·축소만 했을 때 새 봉 요청이 필요한지 비교한다.
3. 아직 마감하지 않은 목표 거래일이 있으면 예측을 조회한다. 요청의 `date`, 응답의 `anchorDate`·`tradingDays`·`predictionId`를 읽고, 예측 기록에 대응하는 행을 찾는다. 조회 버튼을 누르면 새 기록이 저장된다.
4. 노트북에서 신호 당시 종가와 10거래일 뒤 종가로 수익률을 손으로 계산해 레이블과 비교한다. 다음 거래일 모델은 확정 종가 8개로 수익률 7개를 만들어 입력 크기를 대조한다.

### DB에서 삼성전자 일봉을 읽어보기

```sql
SELECT s.symbol, c.open_time_utc,
       c.open_price, c.high_price, c.low_price, c.close_price, c.volume
FROM stocks AS s
JOIN candles AS c ON c.stock_id = s.id
WHERE s.exchange = 'KRX'
  AND s.symbol = '005930'
  AND c.candle_interval = '1d'
ORDER BY c.open_time_utc DESC
LIMIT 5;
```

이 SQL은 MySQL에 저장된 일봉을 최근 날짜부터 5개 읽는다. API는 이 데이터를 오래된 순으로 정렬해 화면이 시간 순서대로 그릴 수 있게 한다.

### 스스로 설명해 보기

- **검색은 되는데 예측이 지원되지 않는 이유**는 무엇인가? `stock-catalog.js`와 `server.js`의 `forecastStock()`을 비교해 본다.
- **같은 종목·봉을 다시 수집해도 DB에 중복이 생기지 않는 이유**는 무엇인가? `candles`의 복합 기본키와 `saveBars()`를 찾아본다.
- **예측의 상승 확률과 일봉 몸통의 방향이 다를 수 있는 이유**는 무엇인가? 확률은 다음 종가와 **전일 종가**를 비교하고, 캔들 몸통은 다음 날의 **시가와 종가**를 비교한다.
- **브라우저에 Python 서버가 없어도 결과가 나오는 이유**는 무엇인가? Python의 JSON 내보내기와 Node.js의 `gruLogits()`를 연결해 설명해 본다.
