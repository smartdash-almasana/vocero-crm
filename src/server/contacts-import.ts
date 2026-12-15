import { and, asc, eq, inArray, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import {
  normalizeImportLabel,
  type ImportProblem,
  type ImportRow,
} from "@/lib/contact-import";
import type { FichaDto } from "@/lib/types";
import { upsertFicha } from "@/server/bot/ficha";
import { createLeadForContact } from "@/server/inbox/lead-activity";

/** Postgres admite ~65k parámetros por consulta; con margen de sobra. */
const CHUNK = 500;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

export type ImportResult = {
  /** Contactos nuevos. */
  created: number;
  /** Contactos existentes cuya ficha comercial fue enriquecida (`updateExisting: true`). */
  updated: number;
  /** Ya existían: no se duplican ni se les cambia el nombre. */
  existing: number;
  /** A cuántos se les apagó el agente (nuevos + existentes). */
  paused: number;
  /** Oportunidades creadas en el pipeline para contactos nuevos. */
  leadsCreated: number;
  /** Renglones rechazados en validación de servidor (ej. etapa inexistente). */
  rejected: ImportProblem[];
};

function buildImportFicha(row: ImportRow): FichaDto | null {
  const ficha: FichaDto = {};
  if (row.empresa) ficha.empresa = row.empresa;
  if (row.descripcionEmpresa) ficha.descripcion_empresa = row.descripcionEmpresa;
  if (row.pais) ficha.pais = row.pais;
  if (row.zona) ficha.zona = row.zona;
  if (row.rubro) ficha.rubro = row.rubro;
  if (row.responsable) ficha.responsable = row.responsable;
  if (row.proximoSeguimiento) ficha.proximo_seguimiento = row.proximoSeguimiento;
  if (row.proximaAccion) ficha.proxima_accion = row.proximaAccion;
  return Object.keys(ficha).length > 0 ? ficha : null;
}

/**
 * 027 — Importa contactos de WhatsApp en lote. Re-ejecutable: importar dos veces el
 * mismo archivo no duplica a nadie.
 *
 * - NO crea conversación: un hilo vacío ensuciaría la Bandeja. La pausa del
 *   agente se guarda en el contacto y la conversación la hereda al nacer.
 * - Crea leads en el Pipeline únicamente cuando `createLeads` es `true` y solo
 *   para contactos nuevos (sin sobrescribir oportunidades existentes).
 * - Si `updateExisting` es `true`, enriquece la `ficha` de contactos existentes
 *   mediante merge aditivo (`upsertFicha`), preservando `name`, `notes`,
 *   conversaciones y datos previos.
 */
export async function importContacts(
  organizationId: string,
  rows: ImportRow[],
  opts: {
    aiPaused: boolean;
    createLeads?: boolean;
    updateExisting?: boolean;
    defaultStageId?: string;
    actorUserId?: string | null;
  }
): Promise<ImportResult> {
  const db = getDb();
  let created = 0;
  let updated = 0;
  let existing = 0;
  let paused = 0;
  let leadsCreated = 0;
  const rejected: ImportProblem[] = [];

  const stages = await db
    .select({
      id: schema.pipelineStage.id,
      name: schema.pipelineStage.name,
      kind: schema.pipelineStage.kind,
    })
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, organizationId))
    .orderBy(asc(schema.pipelineStage.position));

  const stageByNormName = new Map(
    stages.map((s) => [normalizeImportLabel(s.name), s.id])
  );
  const stageIdSet = new Set(stages.map((s) => s.id));
  const fallbackStageId =
    (opts.defaultStageId && stageIdSet.has(opts.defaultStageId)
      ? opts.defaultStageId
      : undefined) ??
    stages.find((s) => s.kind === "open")?.id ??
    stages[0]?.id;

  const acceptedRows: { row: ImportRow; stageId: string | undefined }[] = [];
  rows.forEach((row, idx) => {
    if (row.etapa) {
      const matched = stageByNormName.get(normalizeImportLabel(row.etapa));
      if (!matched) {
        rejected.push({
          line: row.line ?? idx + 2,
          name: row.name,
          reason: "etapa_invalida",
        });
        return;
      }
      acceptedRows.push({ row, stageId: matched });
      return;
    }
    acceptedRows.push({ row, stageId: fallbackStageId });
  });

  for (const batch of chunks(acceptedRows)) {
    const phones = batch.map((b) => b.row.phone);

    // Mismo criterio que la ingesta: alguien puede existir por identidad o por
    // teléfono (un contacto que llegó por BSUID y luego adquirió su número).
    const found = await db
      .select({
        id: schema.contact.id,
        waIdentity: schema.contact.waIdentity,
        phone: schema.contact.phone,
      })
      .from(schema.contact)
      .where(
        scoped(
          schema.contact.organizationId,
          organizationId,
          eq(schema.contact.channel, "whatsapp"),
          or(
            inArray(schema.contact.waIdentity, phones),
            inArray(schema.contact.phone, phones)
          )
        )
      );
    const known = new Set<string>();
    for (const c of found) {
      known.add(c.waIdentity);
      if (c.phone) known.add(c.phone);
    }
    const existingIds = found.map((c) => c.id);
    existing += batch.filter((b) => known.has(b.row.phone)).length;

    if (opts.updateExisting && found.length > 0) {
      const rowByPhone = new Map(batch.map((b) => [b.row.phone, b.row]));
      for (const existingContact of found) {
        const matchedRow =
          rowByPhone.get(existingContact.waIdentity) ??
          (existingContact.phone ? rowByPhone.get(existingContact.phone) : undefined);
        if (!matchedRow) continue;
        const patch = buildImportFicha(matchedRow);
        if (!patch) continue;
        const res = await upsertFicha({
          organizationId,
          contactId: existingContact.id,
          ficha: patch,
        });
        if (res) updated++;
      }
    }

    const fresh = batch.filter((b) => !known.has(b.row.phone));
    const stageByPhone = new Map(fresh.map((b) => [b.row.phone, b]));
    let insertedIds: string[] = [];
    if (fresh.length > 0) {
      const inserted = await db
        .insert(schema.contact)
        .values(
          fresh.map(({ row }) => ({
            id: newId("contact"),
            organizationId,
            name: row.name,
            nameSource:
              row.name === row.phone ? ("perfil" as const) : ("manual" as const),
            phone: row.phone,
            waIdentity: row.phone,
            notes: row.notas ?? null,
            ficha: buildImportFicha(row),
            aiPaused: opts.aiPaused,
          }))
        )
        .onConflictDoNothing({
          target: [
            schema.contact.organizationId,
            schema.contact.channel,
            schema.contact.waIdentity,
          ],
        })
        .returning({
          id: schema.contact.id,
          waIdentity: schema.contact.waIdentity,
        });
      insertedIds = inserted.map((c) => c.id);
      created += insertedIds.length;
      // Carrera con la ingesta: alguien escribió entre el SELECT y el INSERT.
      existing += fresh.length - insertedIds.length;

      if (opts.createLeads) {
        const now = new Date();
        for (const item of inserted) {
          const entry = stageByPhone.get(item.waIdentity);
          if (!entry) continue;
          const leadCreated = await createLeadForContact({
            organizationId,
            contactId: item.id,
            stageId: entry.stageId,
            source: "dueno",
            actorUserId: opts.actorUserId ?? null,
          });
          if (!leadCreated) continue;
          leadsCreated++;
          if (entry.row.prioridad) {
            await db
              .update(schema.lead)
              .set({
                priority: entry.row.prioridad,
                priorityUpdatedAt: now,
                updatedAt: now,
              })
              .where(
                scoped(
                  schema.lead.organizationId,
                  organizationId,
                  eq(schema.lead.id, leadCreated.id)
                )
              );
          }
        }
      }
    }

    if (!opts.aiPaused) continue;
    paused += insertedIds.length;

    if (existingIds.length > 0) {
      await db
        .update(schema.contact)
        .set({ aiPaused: true, updatedAt: new Date() })
        .where(
          scoped(
            schema.contact.organizationId,
            organizationId,
            inArray(schema.contact.id, existingIds)
          )
        );
      paused += existingIds.length;
      await pauseConversations(organizationId, existingIds, true);
    }
  }

  return { created, updated, existing, paused, leadsCreated, rejected };
}

/**
 * Lleva la pausa del contacto a su conversación real, si ya existe.
 *
 * Sin esto, apagar el agente a alguien con quien ya se está hablando no
 * tendría efecto hasta que su conversación se borrara y naciera otra.
 * Reanudar NO toca `handoff_at`: una escalada que el agente decidió se levanta
 * desde la Bandeja, donde se ve por qué ocurrió.
 */
export async function pauseConversations(
  organizationId: string,
  contactIds: string[],
  paused: boolean
): Promise<void> {
  if (contactIds.length === 0) return;
  await getDb()
    .update(schema.conversation)
    .set({ aiEnabled: !paused, updatedAt: new Date() })
    .where(
      and(
        eq(schema.conversation.organizationId, organizationId),
        inArray(schema.conversation.contactId, contactIds),
        eq(schema.conversation.isTest, false)
      )
    );
}
