CREATE TABLE IF NOT EXISTS forecast_predictions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    stock_id BIGINT UNSIGNED NOT NULL,
    issued_at_utc DATETIME(3) NOT NULL,
    anchor_date DATE NOT NULL,
    anchor_close DECIMAL(20, 8) NOT NULL,
    target_date DATE NOT NULL,
    trading_days SMALLINT UNSIGNED NOT NULL,
    probability_up DECIMAL(12, 10) NOT NULL,
    probability_down DECIMAL(12, 10) NOT NULL,
    model_version VARCHAR(64) NOT NULL,
    model_method VARCHAR(64) NOT NULL,
    gru_weight DECIMAL(12, 10) NOT NULL,
    anchor_stale BOOLEAN NOT NULL,
    projected_target_price DECIMAL(20, 8),
    settled_at_utc DATETIME(3),
    actual_adjusted_anchor_close DECIMAL(20, 8),
    actual_adjusted_target_close DECIMAL(20, 8),
    actual_target_close DECIMAL(20, 8),
    actual_return DECIMAL(24, 12),
    actual_direction ENUM('UP', 'DOWN', 'FLAT'),
    path_absolute_error DECIMAL(20, 8) GENERATED ALWAYS AS
        (ABS(actual_target_close - projected_target_price)) STORED,
    PRIMARY KEY (id),
    KEY idx_forecast_pending (actual_direction, target_date),
    CONSTRAINT fk_forecast_stock FOREIGN KEY (stock_id) REFERENCES stocks (id),
    CONSTRAINT chk_forecast_target CHECK (anchor_date < target_date AND trading_days > 0),
    CONSTRAINT chk_forecast_probabilities CHECK (
        probability_up BETWEEN 0 AND 1 AND probability_down BETWEEN 0 AND 1
        AND probability_up + probability_down = 1
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
