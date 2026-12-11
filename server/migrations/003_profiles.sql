CREATE TABLE profiles (
 buyer TEXT PRIMARY KEY, notifications INTEGER NOT NULL DEFAULT 1,
 invite TEXT UNIQUE NOT NULL, inviter TEXT REFERENCES profiles(buyer),
 CHECK (buyer <> inviter)
) STRICT;
