CREATE TABLE resident_bans (
 user_id TEXT PRIMARY KEY REFERENCES residents(user_id),
 active INTEGER NOT NULL CHECK(active IN (0,1)),
 reason TEXT NOT NULL DEFAULT '', actor_id TEXT NOT NULL,
 updated_at TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE TABLE resident_ban_events (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES residents(user_id),
 active INTEGER NOT NULL CHECK(active IN (0,1)), expected_revision INTEGER NOT NULL,
 reason TEXT NOT NULL DEFAULT '', actor_id TEXT NOT NULL, created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX resident_ban_events_user ON resident_ban_events(user_id,created_at);
--> statement-breakpoint
CREATE TRIGGER resident_ban_event_guard BEFORE INSERT ON resident_ban_events BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM administrators WHERE user_id=NEW.actor_id AND active=1) THEN RAISE(ABORT,'admin_changed') END;
 SELECT CASE WHEN NEW.user_id=NEW.actor_id OR (NEW.active=1 AND EXISTS(SELECT 1 FROM administrators WHERE user_id=NEW.user_id AND active=1)) THEN RAISE(ABORT,'protected_admin') END;
 SELECT CASE WHEN COALESCE((SELECT revision FROM resident_bans WHERE user_id=NEW.user_id),0)<>NEW.expected_revision THEN RAISE(ABORT,'ban_revision') END;
END;
--> statement-breakpoint
CREATE TRIGGER resident_ban_insert_guard BEFORE INSERT ON resident_bans WHEN NEW.active=1 BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM administrators WHERE user_id=NEW.user_id AND active=1) THEN RAISE(ABORT,'protected_admin') END;
END;
--> statement-breakpoint
CREATE TRIGGER resident_ban_update_guard BEFORE UPDATE OF active ON resident_bans WHEN NEW.active=1 BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM administrators WHERE user_id=NEW.user_id AND active=1) THEN RAISE(ABORT,'protected_admin') END;
END;
--> statement-breakpoint
CREATE TRIGGER administrator_ban_insert_guard BEFORE INSERT ON administrators WHEN NEW.active=1 BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM resident_bans WHERE user_id=NEW.user_id AND active=1) THEN RAISE(ABORT,'resident_banned') END;
END;
--> statement-breakpoint
CREATE TRIGGER administrator_ban_update_guard BEFORE UPDATE OF active ON administrators WHEN NEW.active=1 BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM resident_bans WHERE user_id=NEW.user_id AND active=1) THEN RAISE(ABORT,'resident_banned') END;
END;
--> statement-breakpoint
CREATE TRIGGER booking_ban_insert_guard BEFORE INSERT ON bookings WHEN NEW.status='active' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM resident_bans WHERE user_id=NEW.user_id AND active=1) THEN RAISE(ABORT,'resident_banned') END;
END;
--> statement-breakpoint
CREATE TRIGGER booking_ban_restore_guard BEFORE UPDATE OF status ON bookings WHEN NEW.status='active' AND OLD.status<>'active' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM resident_bans WHERE user_id=NEW.user_id AND active=1) THEN RAISE(ABORT,'resident_banned') END;
END;
--> statement-breakpoint
CREATE TRIGGER complaint_ban_guard BEFORE INSERT ON complaints BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM resident_bans WHERE user_id=NEW.user_id AND active=1) THEN RAISE(ABORT,'resident_banned') END;
END;
