import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import {
  createAgendaResource,
  listAgendaResources,
  parseResourceId,
  updateAgendaResource,
} from "@/server/agenda/resources";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const resources = await listAgendaResources(session.organizationId);
  return Response.json({ resources });
});

const createSchema = z.object({
  calendarId: z.string().trim().min(1).max(1024),
  label: z.string().trim().min(1).max(160),
});

export const POST = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;
  try {
    const resource = await createAgendaResource(session.organizationId, body.data);
    return Response.json({ resource }, { status: 201 });
  } catch (err) {
    return apiError(422, "invalid_resource", err instanceof Error ? err.message : "Recurso inválido");
  }
});

const patchSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1).max(160).optional(),
  active: z.boolean().optional(),
});

export const PATCH = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;
  try {
    const resourceId = parseResourceId(body.data.id);
    if (resourceId === null) return apiError(422, "invalid_resource", "Falta id de recurso");
    const resource = await updateAgendaResource(session.organizationId, resourceId, {
      label: body.data.label,
      active: body.data.active,
    });
    return Response.json({ resource });
  } catch (err) {
    return apiError(404, "not_found", err instanceof Error ? err.message : "Recurso no encontrado");
  }
});
