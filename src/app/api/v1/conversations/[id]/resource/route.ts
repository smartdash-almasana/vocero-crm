import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { withApiKey } from "@/server/api-v1/handler";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import {
  parseResourceId,
  setConversationAgendaResource,
} from "@/server/agenda/resources";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  resourceId: z.union([z.string(), z.number()]).nullable(),
  initialInterview: z.boolean().optional(),
});

export const PATCH = withApiKey("configure", async (auth, req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const { id: conversationId } = await ctx.params;
  if (!conversationId) return apiError(422, "invalid_body", "Falta conversationId");
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;
  try {
    const resourceId = parseResourceId(body.data.resourceId);
    const binding = await setConversationAgendaResource(auth.organizationId, conversationId, {
      resourceId,
      initialInterview: body.data.initialInterview,
    });
    return Response.json({ binding });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Error";
    if (msg === "CONVERSATION_NOT_FOUND") return apiError(404, "not_found", "Conversación no encontrada");
    return apiError(422, "invalid_resource", msg);
  }
});
