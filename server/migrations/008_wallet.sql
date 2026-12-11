CREATE TABLE wallet_requests (
 id TEXT PRIMARY KEY, buyer TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0),
 method TEXT NOT NULL, details TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('draft','pending','approved','rejected')),
 createdAt TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', operation TEXT UNIQUE, reviewer TEXT,
 receipt BLOB, requestKey TEXT NOT NULL, UNIQUE(buyer,requestKey)
) STRICT;
CREATE TABLE wallet_ledger (
 id INTEGER PRIMARY KEY, buyer TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount<>0),
 requestId TEXT UNIQUE REFERENCES wallet_requests(id), orderId INTEGER UNIQUE REFERENCES orders(id), createdAt TEXT NOT NULL,
 CHECK ((requestId IS NOT NULL AND orderId IS NULL AND amount>0) OR (orderId IS NOT NULL AND requestId IS NULL AND amount<0))
) STRICT;
CREATE TRIGGER ledger_no_update BEFORE UPDATE ON wallet_ledger BEGIN SELECT RAISE(ABORT,'Immutable ledger'); END;
CREATE TRIGGER ledger_no_delete BEFORE DELETE ON wallet_ledger BEGIN SELECT RAISE(ABORT,'Immutable ledger'); END;
CREATE TABLE wallet_methods (id TEXT PRIMARY KEY,name TEXT NOT NULL,details TEXT NOT NULL) STRICT;
INSERT INTO wallet_methods VALUES('test','Demo bank','TEST-ONLY-NOT-A-BANK-ACCOUNT');
