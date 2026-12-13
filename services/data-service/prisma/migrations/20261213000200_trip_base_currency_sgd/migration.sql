-- A trip's base currency is always the bank base currency (SGD).
-- Fails if any trip uses another currency, so nothing is relabelled silently.
ALTER TABLE "trips" ADD CONSTRAINT "trips_base_currency_sgd" CHECK ("base_currency" = 'SGD');
