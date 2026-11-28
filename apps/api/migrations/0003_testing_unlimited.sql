ALTER TABLE jobs ADD COLUMN access_mode TEXT NOT NULL DEFAULT 'metered' CHECK(access_mode IN ('metered','beta'));
DROP TRIGGER reserve_job;
DROP TRIGGER debit_job;
DROP TRIGGER refund_job;
CREATE TRIGGER reserve_job BEFORE INSERT ON jobs BEGIN
  SELECT CASE WHEN NEW.access_mode='metered' AND (SELECT COALESCE(SUM(units),0) FROM jobs WHERE access_mode='metered' AND created_at>=(NEW.created_at/86400)*86400 AND status!='FAILED')+NEW.units>NEW.daily_limit THEN RAISE(ABORT,'DAILY_LIMIT') END;
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND status='ACTIVE') THEN RAISE(ABORT,'ACCOUNT_UNAVAILABLE') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM jobs WHERE user_id=NEW.user_id AND status IN ('QUEUED','RUNNING')) THEN RAISE(ABORT,'JOB_IN_PROGRESS') END;
  SELECT CASE WHEN NEW.access_mode='metered' AND NOT EXISTS(SELECT 1 FROM grants WHERE transaction_id=NEW.grant_id AND user_id=NEW.user_id AND revoked=0 AND expires_at>NEW.created_at AND units-used>=NEW.units) THEN RAISE(ABORT,'INSUFFICIENT_CREDITS') END;
END;
CREATE TRIGGER debit_job AFTER INSERT ON jobs WHEN NEW.access_mode='metered' BEGIN
  UPDATE grants SET used=used+NEW.units WHERE transaction_id=NEW.grant_id;
END;
CREATE TRIGGER refund_job AFTER UPDATE OF status ON jobs WHEN NEW.access_mode='metered' AND NEW.status='FAILED' AND OLD.status IN ('QUEUED','RUNNING') BEGIN
  UPDATE grants SET used=used-NEW.units WHERE transaction_id=NEW.grant_id;
END;
