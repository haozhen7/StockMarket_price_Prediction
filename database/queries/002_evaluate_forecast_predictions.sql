WITH ranked AS (
    SELECT id, ROW_NUMBER() OVER (
        PARTITION BY stock_id, anchor_date, target_date, model_version, model_method, gru_weight
        ORDER BY issued_at_utc, id
    ) AS attempt
    FROM forecast_predictions
)
SELECT model_version, model_method, gru_weight, trading_days,
    CASE WHEN s.exchange = 'KRX' THEN 'KRW' ELSE 'USD' END AS currency,
    COUNT(*) AS predictions,
    SUM(actual_direction IS NULL) AS pending,
    SUM(CASE WHEN actual_direction = 'FLAT' THEN 1 ELSE 0 END) AS flat,
    SUM(CASE WHEN actual_direction IN ('UP', 'DOWN') THEN 1 ELSE 0 END) AS scored_directions,
    AVG(CASE WHEN actual_direction IN ('UP', 'DOWN') THEN
        actual_direction = IF(probability_up >= 0.5, 'UP', 'DOWN') END) AS direction_accuracy,
    AVG(CASE WHEN actual_direction IN ('UP', 'DOWN') THEN
        POW(probability_up - (actual_direction = 'UP'), 2) END) AS brier_score,
    COUNT(path_absolute_error) AS scored_prices,
    AVG(path_absolute_error) AS target_price_mae
FROM forecast_predictions AS p
JOIN ranked AS r ON r.id = p.id AND r.attempt = 1
JOIN stocks AS s ON s.id = p.stock_id
GROUP BY model_version, model_method, gru_weight, trading_days, currency
ORDER BY trading_days, model_version, model_method, gru_weight, currency;
