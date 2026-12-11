ALTER TABLE wallet_requests ADD COLUMN funds TEXT NOT NULL DEFAULT 'demo' CHECK(funds IN ('demo','bank'));
ALTER TABLE wallet_requests ADD COLUMN recipient TEXT NOT NULL DEFAULT '';
ALTER TABLE wallet_requests ADD COLUMN bankLink TEXT NOT NULL DEFAULT '';
ALTER TABLE wallet_ledger ADD COLUMN funds TEXT NOT NULL DEFAULT 'demo' CHECK(funds IN ('demo','bank'));
