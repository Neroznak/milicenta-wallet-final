CREATE INDEX transactions_from_history_idx ON transactions(account_from, status, created_at DESC, id DESC);
CREATE INDEX transactions_to_history_idx ON transactions(account_to, status, created_at DESC, id DESC);
DROP INDEX transactions_account_from_status_idx;
DROP INDEX transactions_account_to_status_idx;
