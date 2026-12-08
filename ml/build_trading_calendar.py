import json
from pathlib import Path

import exchange_calendars as xcals
import pandas as pd

directory = Path(__file__).resolve().parent / '.data'
today = pd.Timestamp.today(tz='UTC')
start = f'{today.year - 1}-01-01'
end = f'{today.year + 1}-12-31'
calendars = {}
for market, calendar_name in [('KRX', 'XKRX'), ('US', 'XNYS')]:
    cal = xcals.get_calendar(calendar_name, start=start, end=end)
    calendars[market] = [
        {'date': date.strftime('%Y-%m-%d'), 'open': row['open'].isoformat(), 'close': row['close'].isoformat()}
        for date, row in cal.schedule.iterrows()
    ]
directory.mkdir(parents=True, exist_ok=True)
temporary = directory / 'trading-sessions.tmp'
temporary.write_text(json.dumps({'start': start, 'end': end, 'markets': calendars}), encoding='utf-8')
temporary.replace(directory / 'trading-sessions.json')
print({market: len(sessions) for market, sessions in calendars.items()})
