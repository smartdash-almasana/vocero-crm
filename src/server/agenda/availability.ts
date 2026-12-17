import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import {
  addDaysISO,
  eachDateInRange,
  expandWorkingDayToUtc,
  labelInTz,
  overlaps,
  todayInTz,
  weekdayKeyOf,
  zonedWallClockToUtc,
  type SlotUtc,
} from "@/lib/time/slots";
import { getGoogleCredentials } from "@/server/agenda/connectors/google-credentials";
import { queryGoogleFreeBusy } from "@/server/agenda/connectors/google";
import { getSettings, type CalendarSettings } from "@/server/agenda/settings";

/**
 * 015 — Motor de disponibilidad:
 *   horario semanal del negocio − citas activas − bloqueos manuales.
 *
 * Limitación v1 documentada (Constitución VII): NO lee calendarios externos.
 * Es una decisión, no un olvido: meter al proveedor en este camino acoplaría su
 * latencia y sus caídas a la pantalla que más se usa. Los compromisos de fuera
 * se reflejan con bloqueos manuales.
 */

export type AvailableSlot = SlotUtc & { label: string };

/**
 * PURA: expande el horario semanal a slots candidatos en UTC. Sin BD, sin
 * reloj — se testea sola (tests/unit/availability.test.ts).
 */
export function buildCandidateSlots(
  settings: CalendarSettings,
  fromISO: string,
  toISO: string
): SlotUtc[] {
  const tz = settings.timezone;
  const candidates: SlotUtc[] = [];
  for (const date of eachDateInRange(fromISO, toISO)) {
    const weekday = weekdayKeyOf(date, tz);
    if (!weekday) continue;
    const intervals = settings.weeklyHours[weekday] ?? [];
    if (intervals.length === 0) continue; // día cerrado
    candidates.push(
      ...expandWorkingDayToUtc(
        date,
        intervals,
        tz,
        settings.slotMinutes,
        settings.bufferMinutes
      )
    );
  }
  return candidates;
}

/**
 * PURA: descarta lo que ya pasó (con aviso mínimo) y lo que se solapa con algo
 * ocupado, ordena y etiqueta.
 */
export function filterFreeSlots(
  candidates: SlotUtc[],
  busy: SlotUtc[],
  opts: { now: Date; minNoticeHours: number; timezone: string }
): AvailableSlot[] {
  const minStartMs = opts.now.getTime() + opts.minNoticeHours * 3_600_000;
  return candidates
    .filter((c) => Date.parse(c.startUtc) >= minStartMs)
    .filter(
      (c) =>
        !busy.some((b) => overlaps(c.startUtc, c.endUtc, b.startUtc, b.endUtc))
    )
    .sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc))
    .map((c) => ({ ...c, label: labelInTz(c.startUtc, opts.timezone) }));
}

export async function computeAvailability(
  organizationId: string,
  opts?: {
    fromISO?: string;
    toISO?: string;
    excludeBookingId?: string;
    /** Identidad resuelta en servidor, nunca un calendarId del cliente. */
    resourceId?: bigint;
    initialInterview?: boolean;
    now?: Date;
    settings?: CalendarSettings;
  }
): Promise<AvailableSlot[]> {
  if(opts?.initialInterview && opts.resourceId===undefined)throw new Error("AGENDA_RESOURCE_REQUIRED");
  const settings = opts?.settings ?? (await getSettings(organizationId));
  const now = opts?.now ?? new Date();
  const tz = settings.timezone;

  const from = opts?.fromISO ?? todayInTz(now, tz);
  const to = opts?.toISO ?? addDaysISO(from, settings.maxDaysAhead);

  const candidates = buildCandidateSlots(settings, from, to);
  if (candidates.length === 0) return [];

  const fromUtc=zonedWallClockToUtc(from, "00:00", tz);
  const toUtc=zonedWallClockToUtc(addDaysISO(to,1), "00:00", tz);
  if(!fromUtc||!toUtc) throw new Error("AGENDA_RANGE_INVALID");
  const busy = await getBusyIntervals(organizationId, {
    fromUtc,toUtc,excludeBookingId:opts?.excludeBookingId,resourceId:opts?.resourceId,
  });

  if(opts?.resourceId !== undefined){
    const [resource]=await getDb().select().from(schema.agendaResource).where(scoped(
      schema.agendaResource.organizationId,organizationId,
      and(eq(schema.agendaResource.id,opts.resourceId),eq(schema.agendaResource.active,true))
    )).limit(1);
    if(!resource)throw new Error("AGENDA_RESOURCE_UNAVAILABLE");
    const credentials=await getGoogleCredentials(organizationId);
    if(!credentials||credentials.status!=="connected")throw new Error("AGENDA_EXTERNAL_AVAILABILITY_UNAVAILABLE");
    const calendars=await queryGoogleFreeBusy(credentials,{startUtc:fromUtc.toISOString(),endUtc:toUtc.toISOString()},[resource.calendarId]);
    const external=calendars.get(resource.calendarId);
    if(!external||calendars.size!==1)throw new Error("AGENDA_EXTERNAL_AVAILABILITY_UNAVAILABLE");
    busy.push(...external);
  }
  return filterFreeSlots(candidates, busy, {
    now,
    // Seven days applies only to the explicitly resource-scoped initial route;
    // legacy agenda retains its own configured policy.
    minNoticeHours: opts?.initialInterview ? Math.max(settings.minNoticeHours,168) : settings.minNoticeHours,
    timezone: tz,
  });
}

/**
 * Re-valida que un instante concreto siga libre. Se llama AL CONFIRMAR, nunca
 * al ofrecer. `excludeBookingId` permite reprogramar sin que la propia cita se
 * bloquee a sí misma.
 *
 * Solo recalcula ±1 día alrededor del instante pedido.
 *
 * OJO: esto reduce la ventana de la carrera, no la cierra — entre este SELECT
 * y el INSERT cabe otra confirmación. Quien cierra de verdad es el índice
 * único parcial de `booking` (research D7); esto existe para dar una respuesta
 * útil (con alternativas) en el caso normal.
 */
export async function findSlot(
  organizationId: string,
  whenISO: string,
  opts?: { excludeBookingId?: string; resourceId?: bigint; initialInterview?: boolean; now?: Date; settings?: CalendarSettings }
): Promise<AvailableSlot | null> {
  const target = Date.parse(whenISO);
  if (Number.isNaN(target)) return null;

  const settings = opts?.settings ?? (await getSettings(organizationId));
  const dayInTz = todayInTz(new Date(target), settings.timezone);

  const slots = await computeAvailability(organizationId, {
    fromISO: addDaysISO(dayInTz, -1),
    toISO: addDaysISO(dayInTz, 1),
    excludeBookingId: opts?.excludeBookingId,
    resourceId: opts?.resourceId,
    initialInterview:opts?.initialInterview,
    now: opts?.now,
    settings,
  });
  return slots.find((s) => Date.parse(s.startUtc) === target) ?? null;
}

async function getBusyIntervals(
  organizationId: string,
  input: { fromUtc: Date; toUtc: Date; excludeBookingId?: string; resourceId?: bigint }
): Promise<SlotUtc[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: schema.booking.id,
      scheduledAt: schema.booking.scheduledAt,
      durationMinutes: schema.booking.durationMinutes,
    })
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        organizationId,
        and(
          // Canceladas y no-show liberan el hueco.
          inArray(schema.booking.status, ["agendada", "realizada"]),
          // Sandbox: una cita de prueba no consume la agenda real.
          eq(schema.booking.isTest, false),
          // Legacy entries and manual blocks affect every resource.
          input.resourceId === undefined ? undefined : or(isNull(schema.booking.resourceId),eq(schema.booking.resourceId,input.resourceId)),
          // Intersect the entire interval, including a booking that started
          // before the requested range (e.g. a block spanning midnight).
          sql`${schema.booking.scheduledAt} + (${schema.booking.durationMinutes} * interval '1 minute') > ${input.fromUtc.toISOString()}::timestamptz`,
          lt(schema.booking.scheduledAt, input.toUtc)
        )
      )
    );

  return rows
    .filter((r) => r.id !== input.excludeBookingId)
    .map((r) => ({
      startUtc: r.scheduledAt.toISOString(),
      endUtc: new Date(
        r.scheduledAt.getTime() + r.durationMinutes * 60_000
      ).toISOString(),
    }));
}
