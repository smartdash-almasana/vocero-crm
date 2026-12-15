import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { IMPORT_MAX_ROWS, prepareImport } from "@/lib/contact-import";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { importContacts } from "@/server/contacts-import";

export const dynamic = "force-dynamic";

const importSchema = z.object({
  contacts: z
    .array(
      z.object({
        name: z.string().max(200),
        phone: z.string().max(40),
        empresa: z.string().max(160).optional(),
        descripcionEmpresa: z.string().max(500).optional(),
        pais: z.string().max(80).optional(),
        zona: z.string().max(120).optional(),
        rubro: z.string().max(120).optional(),
        prioridad: z.string().max(40).optional(),
        responsable: z.string().max(120).optional(),
        etapa: z.string().max(120).optional(),
        proximoSeguimiento: z.string().max(40).optional(),
        proximaAccion: z.string().max(240).optional(),
        notas: z.string().max(4000).optional(),
      })
    )
    .min(1)
    .max(IMPORT_MAX_ROWS),
  /** El agente no les responde: los atiende el dueño. */
  aiPaused: z.boolean().optional(),
  /** Creación explícita de oportunidades en el pipeline para contactos nuevos. */
  createLeads: z.boolean().optional(),
  /** Enriquecimiento aditivo de ficha en contactos existentes (por teléfono). */
  updateExisting: z.boolean().optional(),
  /** Etapa por defecto cuando la fila no trae `etapa`. */
  defaultStageId: z.string().min(1).max(120).optional(),
});

/**
 * Importación de contactos en lote (CSV leído en el navegador).
 *
 * El navegador ya validó para enseñar la vista previa, pero aquí se valida
 * otra vez con la MISMA función: lo que llega por la red no es de fiar, y un
 * teléfono sin código de país crearía un contacto que nunca casa con quien
 * escriba después.
 */
export const POST = withAuth(async (session, req: Request) => {
  const body = await parseBody(req, importSchema);
  if (!body.ok) return body.response;

  const db = getDb();
  const orgStages = await db
    .select({ id: schema.pipelineStage.id, name: schema.pipelineStage.name })
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, session.organizationId));

  if (
    body.data.defaultStageId &&
    !orgStages.some((s) => s.id === body.data.defaultStageId)
  ) {
    return apiError(
      422,
      "invalid_stage",
      "La etapa seleccionada no pertenece a tu organización"
    );
  }

  const { valid, problems } = prepareImport(body.data.contacts, {
    validStages: orgStages.map((s) => s.name),
  });
  if (valid.length === 0) {
    return apiError(
      422,
      "nothing_to_import",
      "Ningún renglón superó la validación de teléfono, fecha, prioridad o etapa"
    );
  }

  const result = await importContacts(session.organizationId, valid, {
    aiPaused: body.data.aiPaused ?? false,
    createLeads: body.data.createLeads ?? false,
    updateExisting: body.data.updateExisting ?? false,
    defaultStageId: body.data.defaultStageId,
    actorUserId: session.userId,
  });
  return Response.json({
    created: result.created,
    updated: result.updated,
    existing: result.existing,
    paused: result.paused,
    leadsCreated: result.leadsCreated,
    skipped: [...problems, ...result.rejected],
  });
});
