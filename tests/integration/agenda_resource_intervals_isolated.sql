\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'vocero_test_disposable' THEN
 RAISE EXCEPTION 'DISPOSABLE_DATABASE_REQUIRED'; END IF; END $$;
BEGIN;
INSERT INTO organization(id,name) VALUES('agenda-resource-fixture','Synthetic');
INSERT INTO agenda_resource(organization_id,calendar_id,label) VALUES ('agenda-resource-fixture','calendar-a','A'),('agenda-resource-fixture','calendar-b','B');
INSERT INTO booking(id,organization_id,kind,scheduled_at,duration_minutes,resource_id)
 SELECT 'resource-a','agenda-resource-fixture','session','2031-01-01 10:00',60,id FROM agenda_resource WHERE organization_id='agenda-resource-fixture' AND label='A';
INSERT INTO booking(id,organization_id,kind,scheduled_at,duration_minutes,resource_id)
 SELECT 'resource-b','agenda-resource-fixture','session','2031-01-01 10:00',60,id FROM agenda_resource WHERE organization_id='agenda-resource-fixture' AND label='B';
DO $$ BEGIN
 BEGIN
  INSERT INTO booking(id,organization_id,kind,scheduled_at,duration_minutes,resource_id)
   SELECT 'resource-overlap','agenda-resource-fixture','session','2031-01-01 10:30',60,id FROM agenda_resource WHERE organization_id='agenda-resource-fixture' AND label='A';
  RAISE EXCEPTION 'OVERLAP_ACCEPTED';
 EXCEPTION WHEN exclusion_violation THEN NULL; END;
 BEGIN
  INSERT INTO booking(id,organization_id,kind,scheduled_at,duration_minutes)
   VALUES('legacy-block','agenda-resource-fixture','block','2031-01-01 10:30',30);
  RAISE EXCEPTION 'LEGACY_BLOCK_ACCEPTED';
 EXCEPTION WHEN exclusion_violation THEN NULL; END;
END $$;
ROLLBACK;
\echo MULTIPROFESSIONAL_INTERVALS_PASS
