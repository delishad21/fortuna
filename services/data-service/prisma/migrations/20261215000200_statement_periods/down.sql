-- Reverts 20261215000200_statement_periods. Nothing else depends on the table;
-- reconcile and the dashboard fall back to the statements' row dates.
DROP TABLE IF EXISTS "statement_periods";
