ALTER TABLE bookings ADD COLUMN quota_exempt INTEGER NOT NULL DEFAULT 0 CHECK(quota_exempt IN (0,1));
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
 SELECT CASE WHEN (SELECT kind FROM machines WHERE id=NEW.machine_id)='washer' AND EXISTS(SELECT 1 FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.status='active' AND b.quota_exempt=0 AND m.kind='washer' AND b.user_id=NEW.user_id AND date(b.date,'-'||((CAST(strftime('%w',b.date) AS INTEGER)+6)%7)||' days')=date(NEW.date,'-'||((CAST(strftime('%w',NEW.date) AS INTEGER)+6)%7)||' days')) THEN RAISE(ABORT,'weekly_limit') END;
 SELECT CASE WHEN (SELECT kind FROM machines WHERE id=NEW.machine_id)='dryer' AND NOT EXISTS(SELECT 1 FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.group_id=NEW.group_id AND b.user_id=NEW.user_id AND b.status='active' AND m.kind='washer' AND b.date=NEW.date AND b.end<=NEW.start) THEN RAISE(ABORT,'dryer_without_wash') END;
END;
--> statement-breakpoint
CREATE TRIGGER booking_restore_guard BEFORE UPDATE OF status ON bookings WHEN NEW.status='active' AND OLD.status<>'active' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM machines WHERE id=NEW.machine_id AND status='working') THEN RAISE(ABORT,'machine_broken') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM settings WHERE id=1 AND revision=NEW.config_revision) THEN RAISE(ABORT,'schedule_changed') END;
 SELECT CASE WHEN (NEW.booked_by='' AND (NEW.date NOT IN (date('now','+3 hours'),date('now','+3 hours','+1 day')) OR NEW.date>strftime('%Y-%m-%d','now','+3 hours','-8 hours','+1 day'))) OR NEW.date<date('now','+3 hours') OR (NEW.date=date('now','+3 hours') AND NEW.start<=CAST(strftime('%H','now','+3 hours') AS INTEGER)*60+CAST(strftime('%M','now','+3 hours') AS INTEGER)) THEN RAISE(ABORT,'slot_started') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM bookings WHERE id<>NEW.id AND status='active' AND date=NEW.date AND start<NEW.end AND end>NEW.start AND (machine_id=NEW.machine_id OR user_id=NEW.user_id)) THEN RAISE(ABORT,'booking_conflict') END;
 SELECT CASE WHEN (SELECT kind FROM machines WHERE id=NEW.machine_id)='washer' AND EXISTS(SELECT 1 FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.id<>NEW.id AND b.status='active' AND b.quota_exempt=0 AND m.kind='washer' AND b.user_id=NEW.user_id AND date(b.date,'-'||((CAST(strftime('%w',b.date) AS INTEGER)+6)%7)||' days')=date(NEW.date,'-'||((CAST(strftime('%w',NEW.date) AS INTEGER)+6)%7)||' days')) THEN RAISE(ABORT,'weekly_limit') END;
 SELECT CASE WHEN (SELECT kind FROM machines WHERE id=NEW.machine_id)='dryer' AND NOT EXISTS(SELECT 1 FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE b.group_id=NEW.group_id AND b.user_id=NEW.user_id AND b.status='active' AND m.kind='washer' AND b.date=NEW.date AND b.end<=NEW.start) THEN RAISE(ABORT,'dryer_without_wash') END;
END;

--> statement-breakpoint
-- Apply today's existing breakdowns once. Preserve replacements created after
-- the outage and preserve all original booking fields and statuses.
UPDATE bookings SET quota_exempt=1
WHERE machine_id IN(SELECT id FROM machines WHERE kind='washer')
 AND EXISTS(
  SELECT 1 FROM machine_events e JOIN bookings affected ON affected.event_id=e.id AND affected.machine_id=e.machine_id
  WHERE e.status='broken' AND affected.status='frozen' AND affected.user_id=bookings.user_id
   AND date(e.created_at,'+3 hours')=date('now','+3 hours')
   AND affected.date BETWEEN date(e.created_at,'+3 hours') AND date(e.created_at,'+3 hours','+1 day')
   AND bookings.created_at<=e.created_at
   AND bookings.date>=date(e.created_at,'+3 hours','-'||((CAST(strftime('%w',e.created_at,'+3 hours') AS INTEGER)+6)%7)||' days')
   AND bookings.date<date(e.created_at,'+3 hours','+1 day','-'||((CAST(strftime('%w',e.created_at,'+3 hours','+1 day') AS INTEGER)+6)%7)||' days','+7 days')
 );

--> statement-breakpoint
UPDATE settings SET json=json_set(json,'$.paused',json('false')),revision=revision+1 WHERE id=1 AND json_extract(json,'$.paused')<>0;
