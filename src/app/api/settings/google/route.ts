import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import { googleConnector, queryGoogleFreeBusy } from "@/server/agenda/connectors/google";
import {
  deleteGoogleCredentials,
  getGoogleCredentials,
  saveGoogleCredentials,
  secretLast4,
} from "@/server/agenda/connectors/google-credentials";

export const dynamic = "force-dynamic";

/** 015 — Conexión de Google Calendar. Los secretos entran y no vuelven a salir. */

export const GET = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const creds = await getGoogleCredentials(session.organizationId);
  // Explicit read-only probe of the CURRENT organization's stored OAuth grant.
  // Never accept a calendar ID or credentials from the caller here.
  if (new URL(req.url).searchParams.get("check") === "freebusy") {
    const headers = { "cache-control": "no-store" };
    if (!creds) return Response.json({ availability: "NOT_CONFIGURED" }, { status: 409, headers });
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    try {
      await queryGoogleFreeBusy(creds, {
        startUtc: now.toISOString(),
        endUtc: new Date(now.getTime() + 86400000).toISOString(),
      });
      return Response.json({ availability: "VERIFIED" }, { headers });
    } catch {
      // Do not leak OAuth response details, secrets or private calendar entries.
      return Response.json({ availability: "UNKNOWN" }, { status: 503, headers });
    }
  }
  if (!creds) return Response.json({ connection: null });
  return Response.json({
    connection: {
      status: creds.status,
      secretLast4: secretLast4(creds.clientSecret),
      fields: { clientId: creds.clientId, calendarId: creds.calendarId },
    },
  });
});

const credsSchema = z.object({
  clientId: z.string().trim().min(1),
  clientSecret: z.string().trim().min(1),
  refreshToken: z.string().trim().min(1),
  calendarId: z.string().trim().optional(),
});

export const PUT = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const body = await parseBody(req, credsSchema);
  if (!body.ok) return body.response;

  const calendarId = body.data.calendarId?.trim() || "primary";
  const check = await googleConnector.testConnection({
    ...body.data,
    calendarId,
    status: "connected",
  });
  if (!check.ok) return apiError(422, "google_invalid", check.error);

  await saveGoogleCredentials({
    organizationId: session.organizationId,
    ...body.data,
    calendarId,
  });

  return Response.json({
    connection: {
      status: "connected",
      secretLast4: secretLast4(body.data.clientSecret),
      fields: { clientId: body.data.clientId, calendarId },
    },
  });
});

export const DELETE = withAuth(async (session) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  await deleteGoogleCredentials(session.organizationId);
  return Response.json({ ok: true });
});
