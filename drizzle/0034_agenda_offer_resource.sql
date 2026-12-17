ALTER TABLE conversation ADD COLUMN agenda_resource_id bigint;
--> statement-breakpoint
ALTER TABLE conversation ADD COLUMN agenda_initial_interview boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE conversation ADD CONSTRAINT conversation_agenda_resource_scope_fk FOREIGN KEY (organization_id, agenda_resource_id)
 REFERENCES agenda_resource(organization_id, id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE offered_slot ADD COLUMN resource_id bigint;
--> statement-breakpoint
ALTER TABLE offered_slot ADD COLUMN initial_interview boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE offered_slot ADD CONSTRAINT offered_slot_resource_scope_fk FOREIGN KEY (organization_id, resource_id)
 REFERENCES agenda_resource(organization_id, id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE booking ADD COLUMN initial_interview boolean NOT NULL DEFAULT false;
