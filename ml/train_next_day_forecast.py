import argparse
import json
from copy import deepcopy
from pathlib import Path

import numpy as np
import torch
from numpy.lib.stride_tricks import sliding_window_view
from sklearn.linear_model import LogisticRegression
from torch import nn

DATA = Path(__file__).resolve().parent / '.data'
LOOKBACK = 7


def dataset(snapshot):
    windows, targets, anchors, dates = [], [], [], []
    for stock in snapshot['stocks']:
        bars = stock['bars']
        if len(bars) <= LOOKBACK + 1:
            continue
        days = np.array([bar['date'] for bar in bars], dtype='datetime64[D]')
        if np.any(np.diff(days) <= np.timedelta64(0, 'D')):
            raise ValueError(f"중복되거나 정렬되지 않은 날짜: {stock['symbol']}")
        prices = np.array([[bar[field] for field in ('open', 'high', 'low', 'close')] for bar in bars])
        if not np.isfinite(prices).all() or np.any(prices <= 0):
            raise ValueError(f"잘못된 OHLC 가격: {stock['symbol']}")
        close = prices[:, 3]
        returns = sliding_window_view(np.diff(np.log(close)) * 100, LOOKBACK)[:-1]
        volatility = np.broadcast_to(returns.std(axis=1, keepdims=True), returns.shape)
        windows.append(np.stack([returns, np.abs(returns), volatility], axis=-1))
        opened, high, low, closed = prices[LOOKBACK + 1:].T
        base = close[LOOKBACK:-1]
        targets.append(np.column_stack([
            np.log(opened / base) * 100, np.log(closed / base) * 100,
            np.log(high / np.maximum(opened, closed)) * 100,
            np.log(np.minimum(opened, closed) / low) * 100,
        ]))
        anchors.append(days[LOOKBACK:-1])
        dates.append(days[LOOKBACK + 1:])
    return (np.concatenate(windows).astype(np.float32), np.concatenate(targets).astype(np.float32),
            np.concatenate(anchors), np.concatenate(dates))


class NextDayGRU(nn.Module):
    def __init__(self):
        super().__init__()
        self.encoder = nn.GRU(3, 12, batch_first=True)
        self.output = nn.Linear(12, 5)

    def forward(self, batch):
        _, hidden = self.encoder(batch)
        return self.output(hidden[-1])


class NextDayCNN(nn.Module):
    def __init__(self):
        super().__init__()
        filters, kernel_size = 12, 3
        self.encoder = nn.Conv1d(3, filters, kernel_size)
        self.output = nn.Linear(filters * (LOOKBACK - kernel_size + 1), 5)

    def forward(self, batch):
        encoded = self.encoder(batch.transpose(1, 2)).relu()
        return self.output(encoded.flatten(start_dim=1))


def loss(output, target):
    candle = nn.functional.smooth_l1_loss(output[:, :4], target)
    valid = target[:, 1] != 0
    direction = nn.functional.binary_cross_entropy_with_logits(output[valid, 4], (target[valid, 1] > 0).float())
    return candle + direction


def candle_returns(values):
    opened, closed, upper, lower = values[:, :4].T
    return np.expm1(np.column_stack([
        opened, np.maximum(opened, closed) + np.maximum(0, upper),
        np.minimum(opened, closed) - np.maximum(0, lower), closed,
    ]) / 100)


def train(architecture='gru'):
    model_class, artifact_name = {
        'gru': (NextDayGRU, 'next-day-forecast-model.json'),
        'cnn': (NextDayCNN, 'next-day-cnn-model.json'),
    }[architecture]
    snapshot = json.loads((DATA / 'toss-adjusted-daily.json').read_text(encoding='utf-8'))
    windows, targets, anchors, dates = dataset(snapshot)
    validation_start, calibration_start, test_start = np.array(['2019-01-01', '2021-01-01', '2023-01-01'], dtype='datetime64[D]')
    train_mask = dates < validation_start
    validation = (anchors >= validation_start) & (dates < calibration_start)
    calibration = (anchors >= calibration_start) & (dates < test_start)
    test = anchors >= test_start
    mean = windows[train_mask].mean(axis=(0, 1))
    std = np.maximum(windows[train_mask].std(axis=(0, 1)), 1e-6)
    inputs = torch.from_numpy(np.clip((windows - mean) / std, -10, 10))
    labels = torch.from_numpy(targets)
    torch.manual_seed(42)
    torch.set_num_threads(2)
    model = model_class()
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.003, weight_decay=0.005)
    indices = torch.from_numpy(np.flatnonzero(train_mask))
    best, best_epoch, weights = float('inf'), 0, None
    for epoch in range(1, 23):
        model.train()
        for batch in indices[torch.randperm(len(indices))].split(512):
            optimizer.zero_grad()
            loss(model(inputs[batch]), labels[batch]).backward()
            optimizer.step()
        model.eval()
        with torch.no_grad():
            error = loss(model(inputs[validation]), labels[validation]).item()
        if error < best:
            best, best_epoch, weights = error, epoch, deepcopy(model.state_dict())
        if epoch - best_epoch >= 4:
            break
    if weights is None:
        raise ValueError('다음 거래일 모델을 학습하지 못했습니다.')
    model.load_state_dict(weights)
    with torch.no_grad():
        calibration_output = model(inputs[calibration]).numpy()
        testing_output = model(inputs[test]).numpy()
        probe = int(np.flatnonzero(test)[0])
        probe_output = model(inputs[probe:probe + 1]).numpy()[0]
    calibration_target = targets[calibration, 1]
    valid = calibration_target != 0
    scaling = LogisticRegression(C=0.3).fit(calibration_output[valid, 4, None], calibration_target[valid] > 0)
    scale, offset = float(scaling.coef_[0, 0]), float(scaling.intercept_[0])
    probability = 1 / (1 + np.exp(-np.clip(testing_output[:, 4] * scale + offset, -40, 40)))
    test_target = targets[test]
    valid = test_target[:, 1] != 0
    actual_direction = (test_target[:, 1] > 0)[valid]
    candle_actual = candle_returns(test_target)
    mae = np.abs(candle_returns(testing_output) - candle_actual).mean(axis=0)
    train_direction = targets[train_mask, 1]
    prior = np.mean(train_direction[train_direction != 0] > 0)
    report = {
        'sourceAsOf': snapshot['asOfUtc'], 'testStart': str(anchors[test].min()), 'testEnd': str(dates[test].max()),
        'trainingCount': int(train_mask.sum()), 'sampleCount': int(test.sum()), 'epoch': best_epoch,
        'test': {'count': int(valid.sum()), 'accuracy': float(np.mean((probability[valid] >= 0.5) == actual_direction)),
                 'brier': float(np.mean((probability[valid] - actual_direction) ** 2))},
        'baseline': {'accuracy': float(np.mean((prior >= 0.5) == actual_direction)),
                     'closeMae': float(np.abs(candle_actual[:, 3]).mean())},
        'mae': dict(zip(('open', 'high', 'low', 'close'), mae.astype(float).tolist())),
    }
    artifact = {
        'version': f'next-day-{architecture}-{LOOKBACK}-v1', 'lookback': LOOKBACK, 'mean': mean.tolist(), 'std': std.tolist(),
        'scale': scale, 'offset': offset, 'weights': {key: value.tolist() for key, value in weights.items()},
        'report': report, 'verification': {'window': windows[probe].tolist(), 'output': probe_output.tolist()},
    }
    artifact_path = DATA / artifact_name
    temporary = artifact_path.with_suffix('.tmp')
    temporary.write_text(json.dumps(artifact, allow_nan=False), encoding='utf-8')
    temporary.replace(artifact_path)
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Train a next-trading-day stock forecast model.')
    parser.add_argument('--architecture', choices=('gru', 'cnn'), default='gru')
    train(parser.parse_args().architecture)
