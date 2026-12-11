CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('cars','subscriptions','topups')),
  nameRu TEXT NOT NULL,
  nameTj TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  stock INTEGER NOT NULL CHECK (stock >= 0),
  image TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0,1)),
  demo INTEGER NOT NULL DEFAULT 1 CHECK (demo IN (0,1))
) STRICT;

CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  buyer TEXT NOT NULL,
  productId INTEGER NOT NULL REFERENCES products(id),
  nameRu TEXT NOT NULL,
  nameTj TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','processing','closed','cancelled')),
  createdAt TEXT NOT NULL,
  requestKey TEXT NOT NULL,
  UNIQUE (buyer, requestKey)
) STRICT;

CREATE INDEX orders_buyer_id ON orders(buyer, id DESC);

CREATE TABLE demo_sessions (
  id TEXT PRIMARY KEY,
  ownerProof TEXT NOT NULL DEFAULT ''
) STRICT;
