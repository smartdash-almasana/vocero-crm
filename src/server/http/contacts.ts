import { conSesion } from "@/server/http/compartido";
import { desc, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import {
  extractCommercialFacets,
  parseCommercialFilterParams,
} from "@/lib/commercial-filters";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { normalizeMx } from "@/lib/meta/client";
import type { FichaDto } from "@/lib/types";
import { serializeContact } from "@/server/contacts";
import {
  buildContactsWhereClause,
  loadOrgLeadStages,
} from "@/server/contacts-query";
import { createLeadForContact } from "@/server/inbox/lead-activity";


export const GET = conSesion(async (session, req: Request) => {
  const url = new URL(req.url);
  const filters = parseCommercialFilterParams(url.searchParams, {
    defaultLimit: 50,
    maxLimit: 200,
  });

  const db = getDb();
  const leadStages = await loadOrgLeadStages(session.organizationId);
  const stageByContact = new Map(
    leadStages.map((r) => [r.contactId, r.stageName])
  );
  const priorityByContact = new Map(
    leadStages.map((r) => [r.contactId, r.priority])
  );

  const { whereClause, impossible } = buildContactsWhereClause(
    session.organizationId,
    filters,
    leadStages
  );
  if (impossible) {
    return Response.json({
      contacts: [],
      total: 0,
      limit: filters.limit,
      offset: filters.offset,
      facets: { paises: [], zonas: [], rubros: [], responsables: [] },
    });
  }

  const [countRows, rows, facetRows] = await Promise.all([
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(schema.contact)
      .where(whereClause),
    db
      .select()
      .from(schema.contact)
      .where(whereClause)
      .orderBy(desc(schema.contact.updatedAt))
      .limit(filters.limit)
      .offset(filters.offset),
    db
      .select({ ficha: schema.contact.ficha })
      .from(schema.contact)
      .where(
        scoped(
          schema.contact.organizationId,
          session.organizationId,
          filters.archived ? undefined : isNull(schema.contact.archivedAt)
        )
      ),
  ]);

  const total = countRows[0]?.total ?? rows.length;
  const facets = extractCommercialFacets(
    facetRows.map((r) => r.ficha as FichaDto | null)
  );
  const contacts = rows.map((c) =>
    serializeContact(
      c,
      stageByContact.get(c.id) ?? null,
      priorityByContact.get(c.id) ?? null
    )
  );
  return Response.json({
    contacts,
    total,
    limit: filters.limit,
    offset: filters.offset,
    facets,
  });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  /**
   * EXIGE código de país. Un número local crearía un contacto que jamás casaría
   * con los mensajes entrantes —Meta siempre manda la identidad completa— y el
   * dueño acabaría con dos fichas de la misma persona. No se asume un país:
   * diez dígitos son válidos en varios, y asumir mal produce un número
   * silenciosamente equivocado.
   */
  phone: z
    .string()
    .trim()
    .regex(/^\d{7,15}$/, "Teléfono en dígitos, con código de país (ej. 5215512345678)"),
  notes: z.string().max(4000).optional(),
  source: z.enum(["anuncio", "organico", "referido", "conocido", "otro"]).optional(),
  /** Etapa inicial del lead; si no viene, la primera abierta del tablero. */
  stageId: z.string().min(1).optional(),
});

export const POST = conSesion(async (session, req: Request) => {
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  const db = getDb();
  // 003: la identidad WhatsApp se deriva del teléfono normalizado.
  const phone = normalizeMx(body.data.phone);
  const inserted = await db
    .insert(schema.contact)
    .values({
      id: newId("contact"),
      organizationId: session.organizationId,
      name: body.data.name,
      phone,
      waIdentity: phone,
      notes: body.data.notes ?? null,
      source: body.data.source ?? null,
    })
    // El canal entra en el target porque entra en el índice único desde 014
    // (`contact_org_channel_identity_uq`). Postgres exige que el ON CONFLICT
    // nombre EXACTAMENTE las columnas de un índice existente: sin `channel`,
    // el alta manual falla con "no unique or exclusion constraint matching".
    .onConflictDoNothing({
      target: [
        schema.contact.organizationId,
        schema.contact.channel,
        schema.contact.waIdentity,
      ],
    })
    .returning();
  if (!inserted[0]) {
    return apiError(409, "duplicate", "Ya existe un contacto con ese teléfono");
  }

  // Y su lead: un contacto sin lead es invisible en el Pipeline, que es la
  // pantalla donde se trabaja el embudo. Dar de alta a alguien y no verlo ahí
  // es la mitad de la función.
  const lead = await createLeadForContact({
    organizationId: session.organizationId,
    contactId: inserted[0].id,
    stageId: body.data.stageId,
    source: "dueno",
    actorUserId: session.userId,
  });
  if (!lead) {
    return apiError(
      422,
      "no_stage",
      "El tablero no tiene etapas abiertas donde colocar al prospecto"
    );
  }

  return Response.json(
    { contact: serializeContact(inserted[0]), lead: { id: lead.id } },
    { status: 201 }
  );
});
