-- Use the same rolling deadline for display and atomic enforcement.
CREATE VIEW booking_cooldowns AS
 SELECT b.id, b.user_id, b.created_at,
        strftime('%Y-%m-%dT%H:%M:%fZ',b.created_at,'+7 days') AS available_at
 FROM bookings b JOIN machines m ON m.id=b.machine_id
 WHERE b.status='active' AND b.booked_by='' AND b.quota_exempt=0 AND m.kind='washer'
   AND b.created_at GLOB '????-??-??[T ]??:??:??*';
--> statement-breakpoint
DROP TRIGGER booking_insert_guard;
--> statement-breakpoint
DROP TRIGGER booking_restore_guard;
--> statement-breakpoint
CREATE TRIGGER booking_insert_guard BEFORE INSERT ON bookings WHEN NEW.status='active' BEGIN
 SELECT CASE WHEN NEW.booked_by<>'' AND NOT EXISTS(SELECT 1 FROM administrators WHERE user_id=NEW.booked_by AND active=1) THEN RAISE(ABORT,'admin_changed') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM machines WHERE id=NEW.machine_id AND status='working') THEN RAISE(ABORT,'machine_broken') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM settings WHERE id=1 AND revision=NEW.config_revision) THEN RAISE(ABORT,'schedule_changed') END;
 SELECT CASE WHEN (NEW.booked_by='' AND (NEW.date NOT IN (date('now','+3 hours'),date('now','+3 hours','+1 day')) OR NEW.date>strftime('%Y-%m-%d','now','+3 hours','-8 hours','+1 day'))) OR NEW.date<date('now','+3 hours') OR (NEW.date=date('now','+3 hours') AND NEW.start<=CAST(strftime('%H','now','+3 hours') AS INTEGER)*60+CAST(strftime('%M','now','+3 hours') AS INTEGER)) THEN RAISE(ABORT,'slot_started') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM bookings WHERE status='active' AND date=NEW.date AND start<NEW.end AND end>NEW.start AND (machine_id=NEW.machine_id OR user_id=NEW.user_id)) THEN RAISE(ABORT,'booking_conflict') END;
 SELECT CASE WHEN NEW.booked_by='' AND NEW.quota_exempt=0
  AND (SELECT kind FROM machines WHERE id=NEW.machine_id)='washer'
  AND EXISTS(SELECT 1 FROM booking_cooldowns WHERE user_id=NEW.user_id
   AND available_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  THEN RAISE(ABORT,'booking_cooldown') END;
 SELECT CASE WHEN (SELECT kind FROM machines WHERE id=NEW.machine_id)='dryer' AND NOT EXISTS(SELECT 1 FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.group_id=NEW.group_id AND b.user_id=NEW.user_id AND b.status='active' AND m.kind='washer' AND b.date=NEW.date AND b.end<=NEW.start) THEN RAISE(ABORT,'dryer_without_wash') END;
END;
--> statement-breakpoint
CREATE TRIGGER booking_restore_guard BEFORE UPDATE OF status ON bookings WHEN NEW.status='active' AND OLD.status<>'active' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM machines WHERE id=NEW.machine_id AND status='working') THEN RAISE(ABORT,'machine_broken') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM settings WHERE id=1 AND revision=NEW.config_revision) THEN RAISE(ABORT,'schedule_changed') END;
 SELECT CASE WHEN (NEW.booked_by='' AND (NEW.date NOT IN (date('now','+3 hours'),date('now','+3 hours','+1 day')) OR NEW.date>strftime('%Y-%m-%d','now','+3 hours','-8 hours','+1 day'))) OR NEW.date<date('now','+3 hours') OR (NEW.date=date('now','+3 hours') AND NEW.start<=CAST(strftime('%H','now','+3 hours') AS INTEGER)*60+CAST(strftime('%M','now','+3 hours') AS INTEGER)) THEN RAISE(ABORT,'slot_started') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM bookings WHERE id<>NEW.id AND status='active' AND date=NEW.date AND start<NEW.end AND end>NEW.start AND (machine_id=NEW.machine_id OR user_id=NEW.user_id)) THEN RAISE(ABORT,'booking_conflict') END;
 SELECT CASE WHEN NEW.booked_by='' AND NEW.quota_exempt=0
  AND (SELECT kind FROM machines WHERE id=NEW.machine_id)='washer'
  AND EXISTS(SELECT 1 FROM booking_cooldowns WHERE user_id=NEW.user_id AND id<>NEW.id
   AND available_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  THEN RAISE(ABORT,'booking_cooldown') END;
 SELECT CASE WHEN (SELECT kind FROM machines WHERE id=NEW.machine_id)='dryer' AND NOT EXISTS(SELECT 1 FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.group_id=NEW.group_id AND b.user_id=NEW.user_id AND b.status='active' AND m.kind='washer' AND b.date=NEW.date AND b.end<=NEW.start) THEN RAISE(ABORT,'dryer_without_wash') END;
END;
