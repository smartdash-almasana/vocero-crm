import { and, asc, eq } from "drizzle-orm";
import { withAuth } from "@/lib/api";
import {
  extractCommercialFacets,
  matchesFichaFilters,
  parseCommercialFilterParams,
} from "@/lib/commercial-filters";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { digitsOnly, normalizeText } from "@/lib/search";
import type { FichaDto } from "@/lib/types";
import { getBranding } from "@/server/branding";

export const dynamic = "force-dynamic";

/** Datos del kanban: etapas ordenadas + tarjetas filtrables con su contacto y ficha. */
export const GET = withAuth(async (session, req: Request) => {
  const url = new URL(req.url);
  const filters = parseCommercialFilterParams(url.searchParams, {
    defaultLimit: 2000,
    maxLimit: 5000,
  });

  const db = getDb();

  const stages = await db
    .select()
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, session.organizationId))
    .orderBy(asc(schema.pipelineStage.position));

  const rawLeads = await db
    .select({
      lead: schema.lead,
      contact: schema.contact,
      conversationId: schema.conversation.id,
    })
    .from(schema.lead)
    .innerJoin(schema.contact, eq(schema.lead.contactId, schema.contact.id))
    .leftJoin(
      schema.conversation,
      and(
        eq(schema.conversation.contactId, schema.contact.id),
        eq(schema.conversation.isTest, false)
      )
    )
    .where(scoped(schema.lead.organizationId, session.organizationId))
    .orderBy(asc(schema.lead.position));

  const facets = extractCommercialFacets(
    rawLeads.map((r) => r.contact.ficha as FichaDto | null)
  );

  const qNorm = filters.q ? normalizeText(filters.q) : "";
  const qDigits = filters.q ? digitsOnly(filters.q) : "";

  const filtered = rawLeads.filter((r) => {
    const ficha = (r.contact.ficha as FichaDto | null) ?? {};
    if (filters.priority === "sin_prioridad" && r.lead.priority !== null) {
      return false;
    }
    if (
      filters.priority &&
      filters.priority !== "sin_prioridad" &&
      r.lead.priority !== filters.priority
    ) {
      return false;
    }
    if (!matchesFichaFilters(ficha, filters)) return false;

    if (qNorm) {
      const nameMatch = normalizeText(r.contact.name).includes(qNorm);
      const empresa =
        typeof ficha.empresa === "string" ? normalizeText(ficha.empresa) : "";
      const empresaMatch = empresa.includes(qNorm);
      const phoneMatch =
        qDigits.length >= 3 &&
        digitsOnly(r.contact.phone ?? "").includes(qDigits);
      if (!nameMatch && !empresaMatch && !phoneMatch) return false;
    }
    return true;
  });

  const total = filtered.length;
  const sliced = filtered.slice(filters.offset, filters.offset + filters.limit);

  // La moneda del negocio viaja con el tablero: el cliente suma sus columnas y
  // necesita saber cuál es la única sumable, sin adivinarla ni pedirla aparte.
  const { currency } = await getBranding(session.organizationId);

  return Response.json({
    currency,
    total,
    limit: filters.limit,
    offset: filters.offset,
    facets,
    stages: stages.map((s) => ({
      id: s.id,
      name: s.name,
      position: s.position,
      kind: s.kind,
    })),
    leads: sliced.map((r) => ({
      id: r.lead.id,
      stageId: r.lead.stageId,
      position: r.lead.position,
      lastActivityAt: r.lead.lastActivityAt?.toISOString() ?? null,
      amountCents: r.lead.amountCents,
      currency: r.lead.currency,
      priority: r.lead.priority,
      contact: {
        id: r.contact.id,
        name: r.contact.name,
        phone: r.contact.phone,
        ficha: (r.contact.ficha as FichaDto | null) ?? {},
      },
      conversationId: r.conversationId,
    })),
  });
});
