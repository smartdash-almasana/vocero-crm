import { and, asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";

export type AgendaResourceSummary = {
  id: string;
  calendarId: string;
  label: string;
  active: boolean;
  createdAt: string;
};

export function parseResourceId(raw: unknown): bigint | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "bigint") {
    if (raw <= 0n) throw new Error("AGENDA_RESOURCE_INVALID");
    return raw;
  }
  const text = typeof raw === "number" && Number.isSafeInteger(raw)
    ? String(raw)
    : typeof raw === "string"
      ? raw.trim()
      : "";
  if (!/^[1-9]\d{0,18}$/.test(text)) {
    throw new Error("AGENDA_RESOURCE_INVALID");
  }
  return BigInt(text);
}

function serialize(row: typeof schema.agendaResource.$inferSelect): AgendaResourceSummary {
  return {
    id: row.id.toString(),
    calendarId: row.calendarId,
    label: row.label,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listAgendaResources(
  organizationId: string
): Promise<AgendaResourceSummary[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.agendaResource)
    .where(eq(schema.agendaResource.organizationId, organizationId))
    .orderBy(asc(schema.agendaResource.id));
  return rows.map(serialize);
}

export async function resolveAgendaResource(
  organizationId: string,
  resourceId: bigint,
  opts?: { requireActive?: boolean }
) {
  const db = getDb();
  const requireActive = opts?.requireActive ?? true;
  const rows = await db
    .select()
    .from(schema.agendaResource)
    .where(
      scoped(
        schema.agendaResource.organizationId,
        organizationId,
        and(
          eq(schema.agendaResource.id, resourceId),
          requireActive ? eq(schema.agendaResource.active, true) : undefined
        )
      )
    )
    .limit(1);
  if (!rows[0]) throw new Error("AGENDA_RESOURCE_UNAVAILABLE");
  return rows[0];
}

export async function createAgendaResource(
  organizationId: string,
  input: { calendarId: string; label: string }
): Promise<AgendaResourceSummary> {
  const calendarId = input.calendarId.trim();
  const label = input.label.trim();
  if (!calendarId || calendarId.length > 1024 || !label || label.length > 160) {
    throw new Error("AGENDA_RESOURCE_INVALID");
  }
  const db = getDb();
  const existing = await db
    .select()
    .from(schema.agendaResource)
    .where(
      scoped(
        schema.agendaResource.organizationId,
        organizationId,
        eq(schema.agendaResource.calendarId, calendarId)
      )
    )
    .limit(1);
  if (existing[0]) {
    const [updated] = await db
      .update(schema.agendaResource)
      .set({ label, active: true })
      .where(
        scoped(
          schema.agendaResource.organizationId,
          organizationId,
          eq(schema.agendaResource.id, existing[0].id)
        )
      )
      .returning();
    return serialize(updated!);
  }
  const [inserted] = await db
    .insert(schema.agendaResource)
    .values({
      organizationId,
      calendarId,
      label,
      active: true,
    })
    .returning();
  return serialize(inserted!);
}

export async function updateAgendaResource(
  organizationId: string,
  resourceId: bigint,
  patch: { label?: string; active?: boolean }
): Promise<AgendaResourceSummary> {
  const db = getDb();
  const values: Partial<typeof schema.agendaResource.$inferInsert> = {};
  if (patch.label !== undefined) {
    const label = patch.label.trim();
    if (!label || label.length > 160) throw new Error("AGENDA_RESOURCE_INVALID");
    values.label = label;
  }
  if (patch.active !== undefined) values.active = patch.active;
  const rows = await db
    .update(schema.agendaResource)
    .set(values)
    .where(
      scoped(
        schema.agendaResource.organizationId,
        organizationId,
        eq(schema.agendaResource.id, resourceId)
      )
    )
    .returning();
  if (!rows[0]) throw new Error("AGENDA_RESOURCE_UNAVAILABLE");
  return serialize(rows[0]);
}

export async function setConversationAgendaResource(
  organizationId: string,
  conversationId: string,
  input: { resourceId: bigint | null; initialInterview?: boolean }
) {
  const db = getDb();
  if (input.resourceId !== null) {
    await resolveAgendaResource(organizationId, input.resourceId, { requireActive: true });
  }
  const rows = await db
    .update(schema.conversation)
    .set({
      agendaResourceId: input.resourceId,
      ...(input.initialInterview !== undefined
        ? { agendaInitialInterview: input.initialInterview }
        : {}),
      updatedAt: new Date(),
    })
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.id, conversationId)
      )
    )
    .returning({
      id: schema.conversation.id,
      agendaResourceId: schema.conversation.agendaResourceId,
      agendaInitialInterview: schema.conversation.agendaInitialInterview,
    });
  if (!rows[0]) throw new Error("CONVERSATION_NOT_FOUND");
  return {
    conversationId: rows[0].id,
    resourceId: rows[0].agendaResourceId?.toString() ?? null,
    initialInterview: rows[0].agendaInitialInterview,
  };
}
