CREATE TABLE orders_next (
 id INTEGER PRIMARY KEY AUTOINCREMENT, buyer TEXT NOT NULL, productId INTEGER NOT NULL REFERENCES products(id),
 nameRu TEXT NOT NULL,nameTj TEXT NOT NULL,amount INTEGER CHECK(amount>0),
 status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','processing','closed','cancelled')),
 createdAt TEXT NOT NULL,requestKey TEXT NOT NULL,channel TEXT NOT NULL DEFAULT 'telegram' CHECK(channel IN ('telegram','web')),
 serviceKind TEXT NOT NULL DEFAULT '',recipient TEXT NOT NULL DEFAULT '',units INTEGER NOT NULL DEFAULT 0,
 quoteState TEXT NOT NULL DEFAULT 'fixed' CHECK(quoteState IN ('fixed','pending','quoted','accepted')),
 quoteRevision INTEGER NOT NULL DEFAULT 0,
 CHECK(amount IS NOT NULL OR quoteState='pending'),UNIQUE(buyer,requestKey)
) STRICT;
INSERT INTO orders_next(id,buyer,productId,nameRu,nameTj,amount,status,createdAt,requestKey,channel)
 SELECT id,buyer,productId,nameRu,nameTj,amount,status,createdAt,requestKey,channel FROM orders;
DROP TABLE orders;
ALTER TABLE orders_next RENAME TO orders;
CREATE INDEX orders_buyer_id ON orders(buyer,id DESC);
CREATE TABLE service_quotes(orderId INTEGER PRIMARY KEY REFERENCES orders(id),cost INTEGER NOT NULL,feeBps INTEGER NOT NULL,marginBps INTEGER NOT NULL,fixedFee INTEGER NOT NULL,amount INTEGER NOT NULL,createdAt TEXT NOT NULL) STRICT;
CREATE TABLE order_reviews(orderId INTEGER PRIMARY KEY REFERENCES orders(id),rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),text TEXT NOT NULL,createdAt TEXT NOT NULL) STRICT;
