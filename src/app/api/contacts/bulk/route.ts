import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { parseCommercialFilterParams } from "@/lib/commercial-filters";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import {
  buildContactsWhereClause,
  loadOrgLeadStages,
} from "@/server/contacts-query";

export const dynamic = "force-dynamic";

const CHUNK = 500;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

const filtersSchema = z.object({
  q: z.string().max(200).optional(),
  stage: z.string().max(120).optional(),
  priority: z.string().max(40).optional(),
  pais: z.string().max(80).optional(),
  zona: z.string().max(120).optional(),
  rubro: z.string().max(120).optional(),
  responsable: z.string().max(120).optional(),
  seguimiento: z.string().max(40).optional(),
  archived: z.boolean().optional(),
});

const bulkSchema = z.object({
  action: z.enum(["archive", "unarchive", "preview_delete", "delete"]),
  ids: z.array(z.string().min(1).max(120)).max(2000).optional(),
  selectAllFiltered: z.boolean().optional(),
  filters: filtersSchema.optional(),
  confirmCount: z.number().int().min(0).optional(),
});

async function resolveTargetContactIds(
  organizationId: string,
  input: z.infer<typeof bulkSchema>
): Promise<string[]> {
  const db = getDb();

  if (input.selectAllFiltered) {
    const sp = new URLSearchParams();
    if (input.filters?.q) sp.set("q", input.filters.q);
    if (input.filters?.stage) sp.set("stage", input.filters.stage);
    if (input.filters?.priority) sp.set("priority", input.filters.priority);
    if (input.filters?.pais) sp.set("pais", input.filters.pais);
    if (input.filters?.zona) sp.set("zona", input.filters.zona);
    if (input.filters?.rubro) sp.set("rubro", input.filters.rubro);
    if (input.filters?.responsable) sp.set("responsable", input.filters.responsable);
    if (input.filters?.seguimiento) sp.set("seguimiento", input.filters.seguimiento);
    if (input.filters?.archived) sp.set("archived", "true");

    const parsed = parseCommercialFilterParams(sp);
    const leadStages = await loadOrgLeadStages(organizationId);
    const { whereClause, impossible } = buildContactsWhereClause(
      organizationId,
      parsed,
      leadStages
    );
    if (impossible) return [];
    const rows = await db
      .select({ id: schema.contact.id })
      .from(schema.contact)
      .where(whereClause);
    return rows.map((r) => r.id);
  }

  const ids = [...new Set(input.ids ?? [])];
  if (ids.length === 0) return [];

  const matched: string[] = [];
  for (const batch of chunks(ids)) {
    const rows = await db
      .select({ id: schema.contact.id })
      .from(schema.contact)
      .where(
        scoped(
          schema.contact.organizationId,
          organizationId,
          inArray(schema.contact.id, batch)
        )
      );
    matched.push(...rows.map((r) => r.id));
  }
  return matched;
}

/**
 * Gestión masiva de contactos (archivado y eliminación protegida).
 *
 * - Siempre acotado a `session.organizationId`.
 * - La eliminación nunca borra contactos con conversaciones reales (`isTest = false`)
 *   ni con historial comercial (`lead`), evitando el cascade destructivo.
 */
export const POST = withAuth(async (session, req: Request) => {
  const body = await parseBody(req, bulkSchema);
  if (!body.ok) return body.response;

  if (!body.data.selectAllFiltered && (!body.data.ids || body.data.ids.length === 0)) {
    return apiError(400, "selection_required", "Seleccioná al menos un contacto.");
  }

  const targetIds = await resolveTargetContactIds(
    session.organizationId,
    body.data
  );
  if (targetIds.length === 0) {
    return Response.json({
      ok: true,
      action: body.data.action,
      affected: 0,
      totalSelected: 0,
      deletableCount: 0,
      protectedCount: 0,
      deleted: 0,
      protectedSkipped: 0,
    });
  }

  const db = getDb();

  if (body.data.action === "archive" || body.data.action === "unarchive") {
    let affected = 0;
    const archivedAt = body.data.action === "archive" ? new Date() : null;
    const updatedAt = new Date();
    for (const batch of chunks(targetIds)) {
      const updated = await db
        .update(schema.contact)
        .set({ archivedAt, updatedAt })
        .where(
          scoped(
            schema.contact.organizationId,
            session.organizationId,
            inArray(schema.contact.id, batch)
          )
        )
        .returning({ id: schema.contact.id });
      affected += updated.length;
    }
    return Response.json({
      ok: true,
      action: body.data.action,
      affected,
    });
  }

  // Protección de conversaciones reales e historial comercial (leads)
  const protectedSet = new Set<string>();
  for (const batch of chunks(targetIds)) {
    const [convs, leads] = await Promise.all([
      db
        .select({ contactId: schema.conversation.contactId })
        .from(schema.conversation)
        .where(
          and(
            eq(schema.conversation.organizationId, session.organizationId),
            eq(schema.conversation.isTest, false),
            inArray(schema.conversation.contactId, batch)
          )
        ),
      db
        .select({ contactId: schema.lead.contactId })
        .from(schema.lead)
        .where(
          scoped(
            schema.lead.organizationId,
            session.organizationId,
            inArray(schema.lead.contactId, batch)
          )
        ),
    ]);
    for (const c of convs) protectedSet.add(c.contactId);
    for (const l of leads) protectedSet.add(l.contactId);
  }

  const deletableIds = targetIds.filter((id) => !protectedSet.has(id));
  const protectedCount = targetIds.length - deletableIds.length;

  if (body.data.action === "preview_delete") {
    return Response.json({
      ok: true,
      action: "preview_delete",
      totalSelected: targetIds.length,
      deletableCount: deletableIds.length,
      protectedCount,
    });
  }

  if (body.data.confirmCount !== deletableIds.length) {
    return apiError(
      400,
      "confirmation_mismatch",
      "Confirmación explícita requerida con la cantidad exacta de contactos eliminables."
    );
  }

  let deleted = 0;
  for (const batch of chunks(deletableIds)) {
    const removed = await db
      .delete(schema.contact)
      .where(
        scoped(
          schema.contact.organizationId,
          session.organizationId,
          inArray(schema.contact.id, batch)
        )
      )
      .returning({ id: schema.contact.id });
    deleted += removed.length;
  }

  return Response.json({
    ok: true,
    action: "delete",
    totalSelected: targetIds.length,
    deleted,
    protectedSkipped: protectedCount,
  });
});
