ALTER TABLE transactions ALTER COLUMN amount TYPE NUMERIC(18,2) USING amount::numeric(18,2);
ALTER TABLE transactions ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE transactions ADD CONSTRAINT positive_amount CHECK (amount > 0);
ALTER TABLE transactions ADD CONSTRAINT transaction_endpoints CHECK (
  (account_from IS NOT NULL OR account_to IS NOT NULL)
  AND (account_from IS NULL OR account_to IS NULL OR account_from <> account_to)
);
CREATE UNIQUE INDEX users_name_key ON users(name);
CREATE INDEX accounts_user_id_idx ON accounts(user_id);
CREATE INDEX transactions_account_from_status_idx ON transactions(account_from, status);
CREATE INDEX transactions_account_to_status_idx ON transactions(account_to, status);
CREATE INDEX transactions_parent_id_idx ON transactions(parent_id);
CREATE TABLE operations (
  key VARCHAR(128) PRIMARY KEY,
  fingerprint CHAR(64) NOT NULL,
  transaction_id INTEGER UNIQUE REFERENCES transactions(id) ON DELETE RESTRICT
);
SELECT setval(pg_get_serial_sequence('users', 'id'), (SELECT MAX(id) FROM users));
SELECT setval(pg_get_serial_sequence('accounts', 'id'), (SELECT MAX(id) FROM accounts));
SELECT setval(pg_get_serial_sequence('transactions', 'id'), (SELECT MAX(id) FROM transactions));
