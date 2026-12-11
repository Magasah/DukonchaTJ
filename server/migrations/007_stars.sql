CREATE TABLE stars_payments (
 id TEXT PRIMARY KEY, orderId INTEGER UNIQUE NOT NULL REFERENCES orders(id), buyer TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(amount>0), currency TEXT NOT NULL CHECK(currency='XTR'),
 charge TEXT UNIQUE, paidAt TEXT, test INTEGER NOT NULL CHECK(test=1)
) STRICT;
