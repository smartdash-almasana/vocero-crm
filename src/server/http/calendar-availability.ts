import { conSesion } from "@/server/http/compartido";
import { apiError } from "@/lib/api";
import { dayIsoInTz, timeInTz, dayLabelInTz } from "@/lib/time/slots";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import { computeAvailability } from "@/server/agenda/availability";
import { getSettings } from "@/server/agenda/settings";


const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const RESOURCE_ID = /^[1-9][0-9]{0,18}$/;

/**
 * 015 — Los huecos libres, para el operador.
 *
 * A diferencia de la superficie del bot, esta NO registra oferta: es la vista
 * de quien ya está mirando la agenda y elige de lo que ve.
 *
 * Sin huecos responde `{"slots":[]}` con 200: agenda llena es una respuesta,
 * no un error.
 */
export const GET = conSesion(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();

  const url = new URL(req.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const rawResourceId = url.searchParams.get("resourceId");
  const initialInterview = url.searchParams.get("initialInterview") === "true";

  if (rawResourceId && !RESOURCE_ID.test(rawResourceId)) {
    return apiError(422, "invalid_resource", "Recurso de agenda inválido");
  }

  const settings = await getSettings(session.organizationId);
  const now = new Date();
  try {
    const slots = await computeAvailability(session.organizationId, {
      fromISO: from && ISO_DATE.test(from) ? from : undefined,
      toISO: to && ISO_DATE.test(to) ? to : undefined,
      resourceId: rawResourceId ? BigInt(rawResourceId) : undefined,
      initialInterview,
      settings,
      now,
    });

    return Response.json({
      slots: slots.map((s) => ({
        ...s,
        dayIso: dayIsoInTz(new Date(s.startUtc), settings.timezone),
        dayLabel: dayLabelInTz(s.startUtc, settings.timezone, now),
        time: timeInTz(s.startUtc, settings.timezone),
      })),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "AGENDA_RESOURCE_REQUIRED") {
      return apiError(422, "resource_required", "La entrevista inicial requiere un recurso profesional");
    }
    if (msg === "AGENDA_RESOURCE_UNAVAILABLE") {
      return apiError(409, "resource_unavailable", "Recurso de agenda no disponible");
    }
    if (msg === "AGENDA_EXTERNAL_AVAILABILITY_UNAVAILABLE") {
      return apiError(503, "availability_unavailable", "No pudimos verificar la disponibilidad externa");
    }
    throw err;
  }
});
