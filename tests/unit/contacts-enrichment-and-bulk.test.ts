import { beforeEach, describe, expect, it, vi } from "vitest";
import { readCommercialImportFile } from "@/lib/contact-import";

const mockState = vi.hoisted(() => ({
  contacts: [] as {
    id: string;
    organizationId: string;
    waIdentity: string;
    phone: string | null;
    name: string;
    notes: string | null;
    ficha: Record<string, unknown> | null;
    archivedAt: Date | null;
  }[],
  conversations: [] as { organizationId: string; contactId: string; isTest: boolean }[],
  leads: [] as { organizationId: string; contactId: string }[],
  upserts: [] as { organizationId: string; contactId: string; ficha: Record<string, unknown> }[],
  archivedCalls: [] as { archivedAt: Date | null }[],
  deletedIds: [] as string[],
}));

vi.mock("@/lib/api", () => ({
  withAuth:
    (handler: (session: { userId: string; organizationId: string; role: string }, req: Request) => Promise<Response>) =>
    (req: Request) =>
      handler({ userId: "usr_1", organizationId: "org_1", role: "owner" }, req),
  apiError: (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status }),
  parseBody: async (req: Request, schema: { safeParse: (v: unknown) => { success: boolean; data?: unknown } }) => {
    const raw = await req.json();
    const parsed = schema.safeParse(raw);
    return parsed.success
      ? { ok: true, data: parsed.data }
      : { ok: false, response: Response.json({ error: "invalid" }, { status: 400 }) };
  },
}));

vi.mock("@/server/bot/ficha", () => ({
  upsertFicha: vi.fn(async (input: { organizationId: string; contactId: string; ficha: Record<string, unknown> }) => {
    mockState.upserts.push(input);
    const target = mockState.contacts.find(
      (c) => c.organizationId === input.organizationId && c.id === input.contactId
    );
    if (!target) return null;
    target.ficha = { ...(target.ficha ?? {}), ...input.ficha };
    return target.ficha;
  }),
}));

vi.mock("@/server/contacts-query", () => ({
  loadOrgLeadStages: async () => [],
  buildContactsWhereClause: () => ({ whereClause: {}, impossible: false }),
}));

vi.mock("@/lib/db", async () => {
  const schema = await import("@/lib/db/schema");
  return {
    schema,
    getDb: () => ({
      select: () => ({
        from: (table: unknown) => {
          if (table === schema.pipelineStage) {
            return { where: () => ({ orderBy: async () => [] }) };
          }
          if (table === schema.contact) {
            return { where: async () => mockState.contacts };
          }
          if (table === schema.conversation) {
            return { where: async () => mockState.conversations };
          }
          if (table === schema.lead) {
            return { where: async () => mockState.leads };
          }
          return { where: async () => [] };
        },
      }),
      update: (table: unknown) => ({
        set: (vals: Record<string, unknown>) => ({
          where: () => {
            if (table === schema.contact && "archivedAt" in vals) {
              mockState.archivedCalls.push({ archivedAt: vals.archivedAt as Date | null });
            }
            return {
              returning: async () => mockState.contacts.map((c) => ({ id: c.id })),
            };
          },
        }),
      }),
      delete: () => ({
        where: () => ({
          returning: async () => {
            const convProtected = new Set(mockState.conversations.map((c) => c.contactId));
            const leadProtected = new Set(mockState.leads.map((l) => l.contactId));
            const deletable = mockState.contacts.filter(
              (c) => !convProtected.has(c.id) && !leadProtected.has(c.id)
            );
            mockState.deletedIds = deletable.map((c) => c.id);
            mockState.contacts = mockState.contacts.filter(
              (c) => convProtected.has(c.id) || leadProtected.has(c.id)
            );
            return deletable.map((c) => ({ id: c.id }));
          },
        }),
      }),
    }),
  };
});

import { importContacts } from "@/server/contacts-import";
import { POST as bulkPost } from "@/app/api/contacts/bulk/route";

describe("Enriquecimiento masivo de fichas + descripción de empresa", () => {
  beforeEach(() => {
    mockState.contacts = [
      {
        id: "cnt_1",
        organizationId: "org_1",
        waIdentity: "5491155550001",
        phone: "5491155550001",
        name: "Contacto Existente",
        notes: "Nota previa valiosa",
        ficha: { rubro: "Textil", dato_previo: "conservar" },
        archivedAt: null,
      },
    ];
    mockState.conversations = [];
    mockState.leads = [];
    mockState.upserts = [];
    mockState.archivedCalls = [];
    mockState.deletedIds = [];
  });

  it("parsea descripcion_empresa y enriquece ficha existente sin pisar notas ni datos previos", async () => {
    const csv = [
      "nombre,telefono,empresa,descripcion_empresa,pais",
      "Nombre Distinto,+54 9 11 5555 0001,Textil Sur,Fábrica mayorista de indumentaria deportiva,AR",
    ].join("\n");

    const parsed = readCommercialImportFile(csv);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.valid[0]?.descripcionEmpresa).toBe(
      "Fábrica mayorista de indumentaria deportiva"
    );

    const res = await importContacts("org_1", parsed.valid, {
      aiPaused: true,
      updateExisting: true,
    });

    expect(res).toMatchObject({
      created: 0,
      updated: 1,
      existing: 1,
      paused: 1,
    });
    expect(mockState.upserts).toHaveLength(1);
    expect(mockState.contacts[0]?.name).toBe("Contacto Existente");
    expect(mockState.contacts[0]?.notes).toBe("Nota previa valiosa");
    expect(mockState.contacts[0]?.ficha).toEqual({
      rubro: "Textil",
      dato_previo: "conservar",
      empresa: "Textil Sur",
      descripcion_empresa: "Fábrica mayorista de indumentaria deportiva",
      pais: "AR",
    });
  });
});

describe("Gestión masiva de contactos (archivado y eliminación protegida)", () => {
  beforeEach(() => {
    mockState.contacts = [
      {
        id: "cnt_free_1",
        organizationId: "org_1",
        waIdentity: "5491100000001",
        phone: "5491100000001",
        name: "Sin historial",
        notes: null,
        ficha: null,
        archivedAt: null,
      },
      {
        id: "cnt_conv_2",
        organizationId: "org_1",
        waIdentity: "5491100000002",
        phone: "5491100000002",
        name: "Con conversación",
        notes: null,
        ficha: null,
        archivedAt: null,
      },
      {
        id: "cnt_lead_3",
        organizationId: "org_1",
        waIdentity: "5491100000003",
        phone: "5491100000003",
        name: "Con lead",
        notes: null,
        ficha: null,
        archivedAt: null,
      },
    ];
    mockState.conversations = [
      { organizationId: "org_1", contactId: "cnt_conv_2", isTest: false },
    ];
    mockState.leads = [{ organizationId: "org_1", contactId: "cnt_lead_3" }];
    mockState.archivedCalls = [];
    mockState.deletedIds = [];
  });

  it("archiva todos los resultados filtrados", async () => {
    const res = await bulkPost(
      new Request("http://localhost/api/contacts/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "archive",
          selectAllFiltered: true,
          filters: { pais: "AR" },
        }),
      })
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { affected: number };
    expect(data.affected).toBe(3);
    expect(mockState.archivedCalls).toHaveLength(1);
    expect(mockState.archivedCalls[0]?.archivedAt).toBeInstanceOf(Date);
  });

  it("previsualiza, exige confirmación explícita y protege contactos con conversación o historial", async () => {
    const previewRes = await bulkPost(
      new Request("http://localhost/api/contacts/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "preview_delete",
          ids: ["cnt_free_1", "cnt_conv_2", "cnt_lead_3"],
        }),
      })
    );
    const preview = (await previewRes.json()) as {
      totalSelected: number;
      deletableCount: number;
      protectedCount: number;
    };
    expect(preview).toMatchObject({
      totalSelected: 3,
      deletableCount: 1,
      protectedCount: 2,
    });

    // Confirmación incorrecta -> 400
    const badConfirm = await bulkPost(
      new Request("http://localhost/api/contacts/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          ids: ["cnt_free_1", "cnt_conv_2", "cnt_lead_3"],
          confirmCount: 3,
        }),
      })
    );
    expect(badConfirm.status).toBe(400);

    // Confirmación exacta -> elimina solo cnt_free_1 y protege los otros 2
    const delRes = await bulkPost(
      new Request("http://localhost/api/contacts/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          ids: ["cnt_free_1", "cnt_conv_2", "cnt_lead_3"],
          confirmCount: 1,
        }),
      })
    );
    expect(delRes.status).toBe(200);
    const delData = (await delRes.json()) as {
      deleted: number;
      protectedSkipped: number;
    };
    expect(delData).toMatchObject({ deleted: 1, protectedSkipped: 2 });
    expect(mockState.deletedIds).toEqual(["cnt_free_1"]);
    expect(mockState.contacts.map((c) => c.id)).toEqual(["cnt_conv_2", "cnt_lead_3"]);
  });
});
