-- Recursos de la agenda existente. Sin migrar datos ni otorgar permisos.
-- Una reserva legacy/bloque sin recurso ocupa todos los recursos del negocio.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
CREATE TABLE agenda_resource (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id text NOT NULL REFERENCES organization(id) ON DELETE RESTRICT,
 calendar_id text NOT NULL CHECK (length(btrim(calendar_id)) BETWEEN 1 AND 1024),
 label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 160),
 active boolean NOT NULL DEFAULT true,
 created_at timestamp NOT NULL DEFAULT now(),
 UNIQUE(organization_id,id), UNIQUE(organization_id,calendar_id)
);
--> statement-breakpoint
ALTER TABLE booking ADD COLUMN resource_id bigint;
--> statement-breakpoint
ALTER TABLE booking ADD CONSTRAINT booking_resource_scope_fk FOREIGN KEY (organization_id,resource_id)
 REFERENCES agenda_resource(organization_id,id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE booking ADD CONSTRAINT booking_duration_positive CHECK (duration_minutes > 0) NOT VALID;
--> statement-breakpoint
-- No vaciar conflictos históricos: si existen, fallar para conciliación explícita.
DROP INDEX booking_org_active_slot_uq;
--> statement-breakpoint
ALTER TABLE booking ADD CONSTRAINT booking_active_interval_exclusion
 EXCLUDE USING gist (
  organization_id WITH =,
  (CASE WHEN resource_id IS NULL THEN int8range(NULL,NULL,'()')
        ELSE int8range(resource_id,resource_id,'[]') END) WITH &&,
  (tsrange(scheduled_at,scheduled_at+duration_minutes*interval '1 minute','[)')) WITH &&
 ) WHERE (status IN ('agendada','realizada') AND is_test=false);
