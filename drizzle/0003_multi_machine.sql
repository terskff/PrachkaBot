CREATE TABLE machines (
 id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('washer','dryer')),
 status TEXT NOT NULL DEFAULT 'working' CHECK(status IN ('working','broken')),
 revision INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
INSERT INTO machines(id,kind) VALUES(1,'washer'),(2,'washer'),(3,'washer'),(5,'washer'),(7,'washer'),(4,'dryer'),(6,'dryer'),(8,'dryer');
--> statement-breakpoint
CREATE TABLE residents (
 user_id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL DEFAULT '',
 surname TEXT NOT NULL DEFAULT '', dorm TEXT NOT NULL DEFAULT '', room TEXT NOT NULL DEFAULT '',
 subscribed INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO residents(user_id,name,surname,dorm,room,updated_at)
 SELECT b.user_id,b.name,b.surname,b.dorm,b.room,b.created_at FROM bookings b
 WHERE b.user_id NOT LIKE 'manual:%' AND b.id=(SELECT latest.id FROM bookings latest WHERE latest.user_id=b.user_id ORDER BY latest.created_at DESC,latest.id DESC LIMIT 1);
--> statement-breakpoint
CREATE TABLE administrators (user_id TEXT PRIMARY KEY, active INTEGER NOT NULL DEFAULT 1, founder INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
INSERT INTO administrators(user_id,founder) SELECT user_id,1 FROM admin WHERE id=1;
--> statement-breakpoint
INSERT OR IGNORE INTO administrators(user_id,active,founder) SELECT user_id,1,0 FROM delegated_admins;
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN booked_by TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
UPDATE bookings SET booked_by='legacy' WHERE user_id LIKE 'manual:%';
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN machine_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN group_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
UPDATE bookings SET group_id=id;
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN username TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','cancelled','frozen'));
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN event_id TEXT;
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE bookings ADD COLUMN config_revision INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
DROP INDEX booking_slot;
--> statement-breakpoint
DROP INDEX booking_user_day;
--> statement-breakpoint
CREATE UNIQUE INDEX booking_slot ON bookings(machine_id,date,start) WHERE status='active';
--> statement-breakpoint
CREATE UNIQUE INDEX booking_group_machine ON bookings(group_id,machine_id);
--> statement-breakpoint
CREATE INDEX booking_user_history ON bookings(user_id,date,status);
--> statement-breakpoint
CREATE TABLE machine_events (
 id TEXT PRIMARY KEY, machine_id INTEGER NOT NULL REFERENCES machines(id),
 previous_status TEXT NOT NULL, status TEXT NOT NULL, expected_revision INTEGER NOT NULL,
 actor_id TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TRIGGER machine_event_guard BEFORE INSERT ON machine_events BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM machines WHERE id=NEW.machine_id AND revision=NEW.expected_revision AND status=NEW.previous_status AND status<>NEW.status) THEN RAISE(ABORT,'machine_revision') END;
END;
--> statement-breakpoint
CREATE TABLE complaints (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, username TEXT NOT NULL,
 surname TEXT NOT NULL, dorm TEXT NOT NULL, room TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('general','broken','working')),
 machine_id INTEGER REFERENCES machines(id), text TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
 created_at TEXT NOT NULL, resolved_by TEXT, resolved_at TEXT
);
--> statement-breakpoint
CREATE TABLE notification_outbox (
 id TEXT PRIMARY KEY, event_key TEXT NOT NULL, user_id TEXT NOT NULL, text TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','blocked')),
 attempts INTEGER NOT NULL DEFAULT 0, available_at INTEGER NOT NULL DEFAULT 0,
 lease_until INTEGER NOT NULL DEFAULT 0, claim_id TEXT, last_error TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL, sent_at TEXT, UNIQUE(event_key,user_id)
);
--> statement-breakpoint
CREATE INDEX notifications_pending ON notification_outbox(status,available_at);
--> statement-breakpoint
CREATE TABLE notification_dispatch(id INTEGER PRIMARY KEY,lease_until INTEGER NOT NULL DEFAULT 0,claim_id TEXT);
--> statement-breakpoint
INSERT INTO notification_dispatch(id) VALUES(1);
--> statement-breakpoint
CREATE TRIGGER complaint_rate_limit BEFORE INSERT ON complaints BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM complaints WHERE user_id=NEW.user_id AND created_at>strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 minute')) THEN RAISE(ABORT,'complaint_rate_limit') END;
END;
--> statement-breakpoint
CREATE TRIGGER booking_insert_guard BEFORE INSERT ON bookings WHEN NEW.status='active' BEGIN
 SELECT CASE WHEN NEW.booked_by<>'' AND NOT EXISTS(SELECT 1 FROM administrators WHERE user_id=NEW.booked_by AND active=1) THEN RAISE(ABORT,'admin_changed') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM machines WHERE id=NEW.machine_id AND status='working') THEN RAISE(ABORT,'machine_broken') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM settings WHERE id=1 AND revision=NEW.config_revision AND json_extract(json,'$.paused')=0) THEN RAISE(ABORT,'schedule_changed') END;
 SELECT CASE WHEN (NEW.booked_by='' AND (NEW.date NOT IN (date('now','+3 hours'),date('now','+3 hours','+1 day')) OR NEW.date>strftime('%Y-%m-%d','now','+3 hours','-8 hours','+1 day'))) OR NEW.date<date('now','+3 hours') OR (NEW.date=date('now','+3 hours') AND NEW.start<=CAST(strftime('%H','now','+3 hours') AS INTEGER)*60+CAST(strftime('%M','now','+3 hours') AS INTEGER)) THEN RAISE(ABORT,'slot_started') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM bookings WHERE status='active' AND date=NEW.date AND start<NEW.end AND end>NEW.start AND (machine_id=NEW.machine_id OR user_id=NEW.user_id)) THEN RAISE(ABORT,'booking_conflict') END;
 SELECT CASE WHEN (SELECT kind FROM machines WHERE id=NEW.machine_id)='washer' AND EXISTS(SELECT 1 FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.status='active' AND m.kind='washer' AND b.user_id=NEW.user_id AND date(b.date,'-'||((CAST(strftime('%w',b.date) AS INTEGER)+6)%7)||' days')=date(NEW.date,'-'||((CAST(strftime('%w',NEW.date) AS INTEGER)+6)%7)||' days')) THEN RAISE(ABORT,'weekly_limit') END;
 SELECT CASE WHEN (SELECT kind FROM machines WHERE id=NEW.machine_id)='dryer' AND NOT EXISTS(SELECT 1 FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.group_id=NEW.group_id AND b.user_id=NEW.user_id AND b.status='active' AND m.kind='washer' AND b.date=NEW.date AND b.end<=NEW.start) THEN RAISE(ABORT,'dryer_without_wash') END;
END;
--> statement-breakpoint
CREATE TRIGGER booking_restore_guard BEFORE UPDATE OF status ON bookings WHEN NEW.status='active' AND OLD.status<>'active' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM machines WHERE id=NEW.machine_id AND status='working') THEN RAISE(ABORT,'machine_broken') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM settings WHERE id=1 AND revision=NEW.config_revision AND json_extract(json,'$.paused')=0) THEN RAISE(ABORT,'schedule_changed') END;
 SELECT CASE WHEN (NEW.booked_by='' AND (NEW.date NOT IN (date('now','+3 hours'),date('now','+3 hours','+1 day')) OR NEW.date>strftime('%Y-%m-%d','now','+3 hours','-8 hours','+1 day'))) OR NEW.date<date('now','+3 hours') OR (NEW.date=date('now','+3 hours') AND NEW.start<=CAST(strftime('%H','now','+3 hours') AS INTEGER)*60+CAST(strftime('%M','now','+3 hours') AS INTEGER)) THEN RAISE(ABORT,'slot_started') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM bookings WHERE id<>NEW.id AND status='active' AND date=NEW.date AND start<NEW.end AND end>NEW.start AND (machine_id=NEW.machine_id OR user_id=NEW.user_id)) THEN RAISE(ABORT,'booking_conflict') END;
 SELECT CASE WHEN (SELECT kind FROM machines WHERE id=NEW.machine_id)='washer' AND EXISTS(SELECT 1 FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.id<>NEW.id AND b.status='active' AND m.kind='washer' AND b.user_id=NEW.user_id AND date(b.date,'-'||((CAST(strftime('%w',b.date) AS INTEGER)+6)%7)||' days')=date(NEW.date,'-'||((CAST(strftime('%w',NEW.date) AS INTEGER)+6)%7)||' days')) THEN RAISE(ABORT,'weekly_limit') END;
 SELECT CASE WHEN (SELECT kind FROM machines WHERE id=NEW.machine_id)='dryer' AND NOT EXISTS(SELECT 1 FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.group_id=NEW.group_id AND b.user_id=NEW.user_id AND b.status='active' AND m.kind='washer' AND b.date=NEW.date AND b.end<=NEW.start) THEN RAISE(ABORT,'dryer_without_wash') END;
END;

--> statement-breakpoint
ALTER TABLE `administrators` ADD `display_name` text DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE TABLE `administrator_contacts` (
	`username` text PRIMARY KEY NOT NULL,
	`position` integer NOT NULL
);
