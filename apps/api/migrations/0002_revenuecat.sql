CREATE TABLE billing_state (user_id TEXT PRIMARY KEY REFERENCES users(id), snapshot_ms INTEGER NOT NULL, checked_at INTEGER NOT NULL);
-- Old direct-Apple cache must be revalidated through RevenueCat before paid access.
UPDATE subscriptions SET active=0, checked_at=0;
