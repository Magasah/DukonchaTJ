CREATE TABLE demo_settlements (
 orderId INTEGER PRIMARY KEY REFERENCES orders(id), buyer TEXT NOT NULL REFERENCES profiles(buyer),
 inviter TEXT NOT NULL REFERENCES profiles(buyer), base INTEGER NOT NULL CHECK(base>0),
 rate INTEGER NOT NULL CHECK(rate IN (3,5)), refunded INTEGER NOT NULL DEFAULT 0 CHECK(refunded BETWEEN 0 AND base)
) STRICT;
CREATE TABLE demo_points (
 id INTEGER PRIMARY KEY, orderId INTEGER NOT NULL REFERENCES demo_settlements(orderId),
 event TEXT NOT NULL CHECK(event IN ('earned','refund','cancelled')),
 delta INTEGER NOT NULL, refunded INTEGER NOT NULL, createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(orderId,refunded)
) STRICT;
CREATE INDEX referrals ON profiles(inviter);
CREATE INDEX reward_buyer ON demo_settlements(buyer);
