import json
from hashlib import sha256

import numpy as np
import torch

from train_date_forecast import DATA, HORIZONS, LOOKBACK, DateGRU, dataset, evaluate


def compare(actual, historical, gru):
    count = int(np.isfinite(actual).sum())
    empty = {'count': 0, 'accuracy': None, 'brier': None}
    return {
        'count': count,
        'historical': evaluate(actual, historical) if count else empty,
        'gru': evaluate(actual, gru) if count else empty,
    }


def backtest():
    snapshot = json.loads((DATA / 'toss-adjusted-daily.json').read_text(encoding='utf-8'))
    model_bytes = (DATA / 'date-forecast-model.json').read_bytes()
    artifact = json.loads(model_bytes)
    report = artifact['report']
    if snapshot['asOfUtc'] != report['sourceAsOf'] or (artifact['maxHorizon'], artifact['lookback']) != (HORIZONS, LOOKBACK):
        raise ValueError('저장된 모델과 같은 학습 데이터 및 입력 범위가 필요합니다.')

    windows, labels, starts, ends, symbols = dataset(snapshot)
    start, end = np.array([report['testStart'], report['testEnd']], dtype='datetime64[D]')
    held_out = (starts >= start) & (ends <= end)
    actual, symbols = labels[held_out], symbols[held_out]
    anchors = starts[held_out]
    valid_count = int(np.isfinite(actual).sum())
    if not valid_count or valid_count != report['test']['count']:
        raise ValueError('저장된 모델과 동일한 최종 테스트 표본을 찾지 못했습니다.')

    torch.set_num_threads(2)
    model = DateGRU()
    model.load_state_dict({name: torch.tensor(weights) for name, weights in artifact['weights'].items()})
    model.eval()
    mean = np.array(artifact['mean'], dtype=np.float32)
    std = np.array(artifact['std'], dtype=np.float32)
    features = torch.from_numpy(np.clip((windows[held_out] - mean) / std, -10, 10))
    with torch.no_grad():
        logits = model(features).numpy()
    calibrated = np.clip(logits * artifact['scales'] + artifact['offsets'], -40, 40)
    gru = 1 / (1 + np.exp(-calibrated))
    historical = np.array([artifact['priorBySymbol'].get(symbol, artifact['globalPrior']) for symbol in symbols])
    overall = compare(actual, historical, gru)
    if any(not np.isclose(overall['gru'][key], report['gruTest'][key]) for key in ('accuracy', 'brier')):
        raise ValueError('저장된 GRU 테스트 결과를 재현하지 못했습니다.')

    names = {f"{stock['exchange']}:{stock['symbol']}": stock.get('name') for stock in snapshot['stocks']}
    years = anchors.astype('datetime64[Y]').astype(str)

    def grouped(values):
        for value in np.unique(values):
            mask = values == value
            yield str(value), compare(actual[mask], historical[mask], gru[mask])

    result = {
        'modelVersion': artifact['version'], 'modelSha256': sha256(model_bytes).hexdigest(), 'sourceAsOf': report['sourceAsOf'],
        'testStart': str(start), 'testEnd': str(end), 'anchorCount': len(anchors),
        'overall': overall,
        'byHorizon': [{'tradingDays': i + 1, **compare(actual[:, i], historical[:, i], gru[:, i])}
                      for i in range(HORIZONS)],
        'bySymbol': [{'key': key, 'name': names[key], **metrics} for key, metrics in grouped(symbols)],
        'byYear': [{'year': year, **metrics} for year, metrics in grouped(years)],
    }
    temporary = DATA / 'date-forecast-evaluation.tmp'
    temporary.write_text(json.dumps(result, ensure_ascii=False, allow_nan=False), encoding='utf-8')
    temporary.replace(DATA / 'date-forecast-evaluation.json')
    return result


if __name__ == '__main__':
    result = backtest()
    print(json.dumps({key: result[key] for key in ('testStart', 'testEnd', 'anchorCount', 'overall')}, ensure_ascii=False))
