import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { withApiKey } from "@/server/api-v1/handler";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import {
  createAgendaResource,
  listAgendaResources,
} from "@/server/agenda/resources";

export const dynamic = "force-dynamic";

export const GET = withApiKey("read", async (auth) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const resources = await listAgendaResources(auth.organizationId);
  return Response.json({ resources });
});

const createSchema = z.object({
  calendarId: z.string().trim().min(1).max(1024),
  label: z.string().trim().min(1).max(160),
});

export const POST = withApiKey("configure", async (auth, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;
  try {
    const resource = await createAgendaResource(auth.organizationId, body.data);
    return Response.json({ resource }, { status: 201 });
  } catch (err) {
    return apiError(422, "invalid_resource", err instanceof Error ? err.message : "Recurso inválido");
  }
});
