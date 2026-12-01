import json
from copy import deepcopy
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from sklearn.linear_model import LogisticRegression
from torch import nn

DATA = Path(__file__).resolve().parent / '.data'
HORIZONS = 30
LOOKBACK = 60
FEATURES = ['rsi_scaled', 'percent_b', 'return_1d', 'bandwidth']


def dataset(snapshot):
    windows, labels, start_dates, end_dates, symbols = [], [], [], [], []
    horizons = np.arange(1, HORIZONS + 1)
    for item in snapshot['stocks']:
        bars = pd.DataFrame(item['bars'])
        close = bars['close']
        width = bars['bb_upper'] - bars['bb_lower']
        days = pd.to_datetime(bars['date']).to_numpy(dtype='datetime64[D]')
        if not (bars['date'].is_unique and bars['date'].is_monotonic_increasing):
            raise ValueError(f"중복 또는 정렬 오류: {item['symbol']}")
        features = np.column_stack((
            bars['rsi'] / 100, (close - bars['bb_lower']) / width.where(width > 0),
            close.pct_change(), width / ((bars['bb_upper'] + bars['bb_lower']) / 2),
        )).astype(np.float32)
        prices = close.to_numpy()
        # 한 거래일 이동한 창이 지나치게 많이 겹치지 않도록 5거래일 간격으로 추출합니다.
        for i in range(LOOKBACK - 1, len(bars) - HORIZONS, 5):
            window = features[i - LOOKBACK + 1:i + 1]
            end = days[i + horizons]
            if not np.isfinite(window).all() or (end[-1] - days[i]).astype(int) > 65:
                continue
            change = prices[i + horizons] - prices[i]
            windows.append(window)
            labels.append(np.where(change == 0, np.nan, change > 0))
            start_dates.append(days[i])
            end_dates.append(end[-1])
            symbols.append(f"{item['exchange']}:{item['symbol']}")
    return np.stack(windows), np.stack(labels).astype(np.float32), np.array(start_dates), np.array(end_dates), np.array(symbols)


class DateGRU(nn.Module):
    def __init__(self):
        super().__init__()
        self.encoder = nn.GRU(len(FEATURES), 8, batch_first=True)
        self.output = nn.Linear(8, HORIZONS)

    def forward(self, batch):
        _, hidden = self.encoder(batch)
        return self.output(hidden[-1])


def masked_loss(logits, labels):
    included = torch.isfinite(labels)
    return nn.functional.binary_cross_entropy_with_logits(logits[included], labels[included])


def evaluate(y, probability):
    included = np.isfinite(y)
    actual = y[included]
    pred = probability[included]
    return {
        'count': int(included.sum()),
        'accuracy': float(np.mean((pred >= 0.5) == actual)),
        'brier': float(np.mean((actual - pred) ** 2)),
    }


def train():
    snapshot = json.loads((DATA / 'toss-adjusted-daily.json').read_text())
    X, y, starts, ends, symbols = dataset(snapshot)
    tune_start, calibration_start, test_start = np.array(['2019-01-01', '2021-01-01', '2023-01-01'], dtype='datetime64[D]')
    train_mask = ends < tune_start
    tune_mask = (starts >= tune_start) & (ends < calibration_start)
    selection_start = np.datetime64('2022-01-01')
    calibration_mask = (starts >= calibration_start) & (ends < selection_start)
    selection_mask = (starts >= selection_start) & (ends < test_start)
    test_mask = starts >= test_start
    partitions = [train_mask, tune_mask, calibration_mask, selection_mask, test_mask]
    assert all(mask.any() for mask in partitions) and np.stack(partitions).sum(0).max() == 1

    train_x = X[train_mask]
    mean = train_x.mean(axis=(0, 1))
    std = np.maximum(train_x.std(axis=(0, 1)), 1e-6)
    features = torch.as_tensor(np.clip((X - mean) / std, -10, 10))
    labels = torch.as_tensor(y)

    torch.manual_seed(42)
    torch.set_num_threads(2)
    model = DateGRU()
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.004, weight_decay=0.005)
    train_indices = torch.from_numpy(np.flatnonzero(train_mask))
    best_loss, checkpoint, best_epoch = float('inf'), None, 0
    for epoch in range(1, 21):
        model.train()
        for indices in train_indices[torch.randperm(len(train_indices))].split(256):
            optimizer.zero_grad()
            masked_loss(model(features[indices]), labels[indices]).backward()
            optimizer.step()
        model.eval()
        with torch.no_grad():
            loss = masked_loss(model(features[tune_mask]), labels[tune_mask]).item()
        if loss < best_loss:
            best_loss, checkpoint, best_epoch = loss, deepcopy(model.state_dict()), epoch
        if epoch - best_epoch >= 4:
            break
    if checkpoint is None:
        raise ValueError('학습 가중치를 만들지 못했습니다.')
    model.load_state_dict(checkpoint)
    model.eval()

    with torch.no_grad():
        calibration_logits = model(features[calibration_mask]).numpy()
        test_logits = model(features[test_mask]).numpy()
    scales, offsets = [], []
    for i in range(HORIZONS):
        actual = y[calibration_mask, i]
        included = np.isfinite(actual)
        adjust = LogisticRegression(C=0.3)
        adjust.fit(calibration_logits[included, i, None], actual[included])
        scales.append(float(adjust.coef_[0, 0]))
        offsets.append(float(adjust.intercept_[0]))

    calibrate = lambda logits: 1 / (1 + np.exp(-np.clip(logits * scales + offsets, -40, 40)))
    global_prior = np.nanmean(y[train_mask], axis=0)
    priors = {}
    for symbol in np.unique(symbols[train_mask]):
        subset = y[train_mask & (symbols == symbol)]
        priors[symbol] = (np.nansum(subset, axis=0) + 120 * global_prior) / (np.isfinite(subset).sum(axis=0) + 120)

    def historical_probabilities(mask):
        return np.stack([priors.get(symbol, global_prior) for symbol in symbols[mask]])

    # Select how much GRU signal to use on validation, without consulting the final test.
    with torch.no_grad():
        tune_logits = model(features[selection_mask]).numpy()
    tune_gru = calibrate(tune_logits)
    tune_prior = historical_probabilities(selection_mask)
    blend = min([0, 0.25, 0.5, 1], key=lambda weight:
                evaluate(y[selection_mask], (1 - weight) * tune_prior + weight * tune_gru)['brier'])
    calibrated = (1 - blend) * historical_probabilities(test_mask) + blend * calibrate(test_logits)
    actual = y[test_mask]
    baseline = np.broadcast_to(global_prior, actual.shape)
    test = evaluate(actual, calibrated)
    report = {
        'sourceAsOf': snapshot['asOfUtc'], 'testStart': str(test_start), 'testEnd': str(ends[test_mask].max()),
        'anchorCounts': [int(mask.sum()) for mask in partitions], 'epoch': best_epoch, 'gruWeight': blend,
        'test': test, 'gruTest': evaluate(actual, calibrate(test_logits)), 'baseline': evaluate(actual, baseline),
        'byHorizon': {str(i + 1): evaluate(actual[:, i], calibrated[:, i]) for i in range(HORIZONS)},
    }
    # 예측 런타임은 Python 없이 동일한 GRU 수식을 적용합니다.
    model_data = {
        'version': 'date-gru-v1', 'lookback': LOOKBACK, 'maxHorizon': HORIZONS,
        'mean': mean.tolist(), 'std': std.tolist(), 'scales': scales, 'offsets': offsets,
        'globalPrior': global_prior.tolist(), 'priorBySymbol': {key: value.tolist() for key, value in priors.items()},
        'weights': {key: value.tolist() for key, value in checkpoint.items()}, 'report': report,
    }
    with torch.no_grad():
        probe = int(np.flatnonzero(test_mask)[0])
        parity = model(features[probe:probe + 1]).numpy()[0]
    model_data['verification'] = {'window': X[probe].tolist(), 'logits': parity.tolist()}
    temporary = DATA / 'date-forecast-model.tmp'
    temporary.write_text(json.dumps(model_data), encoding='utf-8')
    temporary.replace(DATA / 'date-forecast-model.json')
    return report


if __name__ == '__main__':
    print(json.dumps(train(), ensure_ascii=False))
