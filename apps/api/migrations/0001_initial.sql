PRAGMA foreign_keys = ON;
CREATE TABLE users (id TEXT PRIMARY KEY, apple_sub TEXT NOT NULL UNIQUE, apple_refresh TEXT, created_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'ACTIVE');
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE challenges (id TEXT PRIMARY KEY, nonce TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE subscriptions (original_id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), transaction_id TEXT NOT NULL, product_id TEXT NOT NULL, expires_at INTEGER NOT NULL, active INTEGER NOT NULL, checked_at INTEGER NOT NULL);
CREATE INDEX subscriptions_user ON subscriptions(user_id);
CREATE TABLE grants (transaction_id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), units INTEGER NOT NULL CHECK(units>=0), used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0), expires_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE assets (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), object_key TEXT NOT NULL UNIQUE, mime TEXT NOT NULL, size INTEGER NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX assets_user ON assets(user_id);
CREATE TABLE voices (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, provider_id TEXT, status TEXT NOT NULL, consent_at INTEGER NOT NULL, consent_version TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX voices_user ON voices(user_id);
CREATE TABLE jobs (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), idempotency_key TEXT NOT NULL, request_hash TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'QUEUED', phase TEXT NOT NULL DEFAULT 'Preparing', grant_id TEXT NOT NULL REFERENCES grants(transaction_id), units INTEGER NOT NULL CHECK(units>0), daily_limit INTEGER NOT NULL, result TEXT, error_code TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(user_id,idempotency_key));
CREATE INDEX jobs_user ON jobs(user_id,created_at);
CREATE INDEX jobs_status ON jobs(status,updated_at);
CREATE TRIGGER reserve_job BEFORE INSERT ON jobs BEGIN
  SELECT CASE WHEN (SELECT COALESCE(SUM(units),0) FROM jobs WHERE created_at>=(NEW.created_at/86400)*86400 AND status!='FAILED')+NEW.units>NEW.daily_limit THEN RAISE(ABORT,'DAILY_LIMIT') END;
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND status='ACTIVE') THEN RAISE(ABORT,'ACCOUNT_UNAVAILABLE') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM jobs WHERE user_id=NEW.user_id AND status IN ('QUEUED','RUNNING')) THEN RAISE(ABORT,'JOB_IN_PROGRESS') END;
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM grants WHERE transaction_id=NEW.grant_id AND user_id=NEW.user_id AND revoked=0 AND expires_at>NEW.created_at AND units-used>=NEW.units) THEN RAISE(ABORT,'INSUFFICIENT_CREDITS') END;
END;
CREATE TRIGGER debit_job AFTER INSERT ON jobs BEGIN
  UPDATE grants SET used=used+NEW.units WHERE transaction_id=NEW.grant_id;
END;
CREATE TRIGGER refund_job AFTER UPDATE OF status ON jobs WHEN NEW.status='FAILED' AND OLD.status IN ('QUEUED','RUNNING') BEGIN
  UPDATE grants SET used=used-NEW.units WHERE transaction_id=NEW.grant_id;
END;
