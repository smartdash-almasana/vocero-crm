import { eq, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import {
  getFollowUpWindow,
  type CommercialFilterParams,
} from "@/lib/commercial-filters";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { digitsOnly, normalizeText } from "@/lib/search";
import type { PriorityValue } from "@/lib/types";

const UNACCENT_FROM = "áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ";
const UNACCENT_TO = "aaaaaeeeeiiiiooooouuuuncAAAAAEEEEIIIIOOOOOUUUUNC";

export type LeadStageSummary = {
  contactId: string;
  stageName: string;
  priority: PriorityValue | null;
};

/** Carga etapa y prioridad por contacto para la organización dada. */
export async function loadOrgLeadStages(
  organizationId: string
): Promise<LeadStageSummary[]> {
  const db = getDb();
  return db
    .select({
      contactId: schema.lead.contactId,
      stageName: schema.pipelineStage.name,
      priority: schema.lead.priority,
    })
    .from(schema.lead)
    .innerJoin(
      schema.pipelineStage,
      eq(schema.pipelineStage.id, schema.lead.stageId)
    )
    .where(scoped(schema.lead.organizationId, organizationId));
}

/**
 * Construye el WHERE de contactos combinando búsqueda, etapa, prioridad,
 * facetas de ficha y bucket de seguimiento. Devuelve `impossible: true` cuando
 * un filtro de etapa/prioridad no tiene ningún candidato en la organización.
 */
export function buildContactsWhereClause(
  organizationId: string,
  filters: Omit<CommercialFilterParams, "limit" | "offset">,
  leadStages: readonly LeadStageSummary[]
): { whereClause: SQL; impossible: boolean } {
  const qDigits = filters.q ? digitsOnly(filters.q) : "";
  const qLike = filters.q
    ? normalizeText(filters.q).replace(/[\\%_]/g, "\\$&")
    : "";
  const search =
    filters.q.length > 0
      ? or(
          sql`lower(translate(${schema.contact.name}, ${UNACCENT_FROM}, ${UNACCENT_TO}))
              like ${`%${qLike}%`}`,
          sql`lower(translate(coalesce(${schema.contact.ficha}->>'empresa', ''), ${UNACCENT_FROM}, ${UNACCENT_TO}))
              like ${`%${qLike}%`}`,
          qDigits.length >= 3
            ? sql`regexp_replace(coalesce(${schema.contact.phone}, ''), '\\D', '', 'g')
                  like ${`%${qDigits}%`}`
            : undefined
        )
      : undefined;

  const extraWhere: (SQL | undefined)[] = [
    search,
    filters.archived ? undefined : isNull(schema.contact.archivedAt),
  ];

  if (filters.stage) {
    const stageContactIds = leadStages
      .filter((r) => r.stageName === filters.stage)
      .map((r) => r.contactId);
    if (stageContactIds.length === 0) {
      return {
        whereClause: scoped(schema.contact.organizationId, organizationId),
        impossible: true,
      };
    }
    extraWhere.push(inArray(schema.contact.id, stageContactIds));
  }

  if (filters.priority === "sin_prioridad") {
    const withPrioIds = leadStages
      .filter((r) => r.priority !== null)
      .map((r) => r.contactId);
    if (withPrioIds.length > 0) {
      extraWhere.push(notInArray(schema.contact.id, withPrioIds));
    }
  } else if (filters.priority) {
    const prioIds = leadStages
      .filter((r) => r.priority === filters.priority)
      .map((r) => r.contactId);
    if (prioIds.length === 0) {
      return {
        whereClause: scoped(schema.contact.organizationId, organizationId),
        impossible: true,
      };
    }
    extraWhere.push(inArray(schema.contact.id, prioIds));
  }

  if (filters.pais) {
    extraWhere.push(
      sql`lower(trim(coalesce(${schema.contact.ficha}->>'pais', ''))) = ${filters.pais.toLowerCase()}`
    );
  }
  if (filters.zona) {
    extraWhere.push(
      sql`lower(trim(coalesce(${schema.contact.ficha}->>'zona', ''))) = ${filters.zona.toLowerCase()}`
    );
  }
  if (filters.rubro) {
    extraWhere.push(
      sql`lower(trim(coalesce(${schema.contact.ficha}->>'rubro', ''))) = ${filters.rubro.toLowerCase()}`
    );
  }
  if (filters.responsable) {
    extraWhere.push(
      sql`lower(trim(coalesce(${schema.contact.ficha}->>'responsable', ''))) = ${filters.responsable.toLowerCase()}`
    );
  }

  if (filters.seguimiento) {
    const { todayIso, plus7Iso } = getFollowUpWindow();
    const dateExpr = sql`trim(coalesce(${schema.contact.ficha}->>'proximo_seguimiento', ''))`;
    if (filters.seguimiento === "sin_fecha") {
      extraWhere.push(sql`${dateExpr} !~ '^\\d{4}-\\d{2}-\\d{2}$'`);
    } else if (filters.seguimiento === "vencidos") {
      extraWhere.push(
        sql`${dateExpr} ~ '^\\d{4}-\\d{2}-\\d{2}$' and ${dateExpr} < ${todayIso}`
      );
    } else if (filters.seguimiento === "hoy") {
      extraWhere.push(
        sql`${dateExpr} ~ '^\\d{4}-\\d{2}-\\d{2}$' and ${dateExpr} = ${todayIso}`
      );
    } else {
      extraWhere.push(
        sql`${dateExpr} ~ '^\\d{4}-\\d{2}-\\d{2}$' and ${dateExpr} >= ${todayIso} and ${dateExpr} <= ${plus7Iso}`
      );
    }
  }

  return {
    whereClause: scoped(
      schema.contact.organizationId,
      organizationId,
      ...extraWhere
    ),
    impossible: false,
  };
}
