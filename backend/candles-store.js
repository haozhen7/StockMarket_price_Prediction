export async function saveBars(database, stockId, interval, bars) {
  for (let start = 0; start < bars.length; start += 100) {
    const batch = bars.slice(start, start + 100);
    const values = batch.flatMap((bar) => [stockId, interval, ...bar]);
    await database.execute(`
      INSERT INTO candles (stock_id, candle_interval, open_time_utc, close_time_utc,
        open_price, high_price, low_price, close_price, volume)
      VALUES ${batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')} AS incoming
      ON DUPLICATE KEY UPDATE close_time_utc = incoming.close_time_utc, open_price = incoming.open_price,
        high_price = incoming.high_price, low_price = incoming.low_price,
        close_price = incoming.close_price, volume = incoming.volume`, values);
  }
}
