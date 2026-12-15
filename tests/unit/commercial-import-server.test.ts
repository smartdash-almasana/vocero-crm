import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  stages: [
    { id: "stg_open_1", organizationId: "org_a", name: "Prospecto", kind: "open", position: 0 },
    { id: "stg_open_2", organizationId: "org_a", name: "Contactado", kind: "open", position: 1 },
  ],
  existingContacts: [] as { id: string; waIdentity: string; phone: string | null }[],
  insertedContacts: [] as Record<string, unknown>[],
  updatedContacts: [] as Record<string, unknown>[],
  updatedLeads: [] as Record<string, unknown>[],
  createdLeads: [] as { organizationId: string; contactId: string; stageId?: string }[],
}));

vi.mock("@/server/inbox/lead-activity", () => ({
  createLeadForContact: vi.fn(async (input: { organizationId: string; contactId: string; stageId?: string }) => {
    state.createdLeads.push(input);
    return { id: `lead_${input.contactId}`, stageId: input.stageId ?? "stg_open_1" };
  }),
}));

vi.mock("@/lib/db", async () => {
  const schema = await import("@/lib/db/schema");
  return {
    schema,
    getDb: () => ({
      select: () => ({
        from: (table: unknown) => ({
          where: () => {
            if (table === schema.pipelineStage) {
              return {
                orderBy: async () => state.stages,
              };
            }
            if (table === schema.contact) {
              return Promise.resolve(state.existingContacts);
            }
            return Promise.resolve([]);
          },
        }),
      }),
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown>[]) => {
          if (table === schema.contact) {
            state.insertedContacts.push(...vals);
          }
          return {
            onConflictDoNothing: () => ({
              returning: async () =>
                vals.map((v) => ({
                  id: v.id as string,
                  waIdentity: v.waIdentity as string,
                })),
            }),
          };
        },
      }),
      update: (table: unknown) => ({
        set: (vals: Record<string, unknown>) => ({
          where: async () => {
            if (table === schema.contact) state.updatedContacts.push(vals);
            if (table === schema.lead) state.updatedLeads.push(vals);
          },
        }),
      }),
    }),
  };
});

import { importContacts } from "@/server/contacts-import";

describe("importContacts (segmentación comercial Fase 1)", () => {
  beforeEach(() => {
    state.existingContacts = [];
    state.insertedContacts = [];
    state.updatedContacts = [];
    state.updatedLeads = [];
    state.createdLeads = [];
  });

  it("importa ficha comercial, mantiene agente apagado y crea leads cuando createLeads=true", async () => {
    const res = await importContacts(
      "org_a",
      [
        {
          line: 2,
          name: "Ana Demo",
          phone: "5491155550001",
          empresa: "Empresa Sintética SA",
          pais: "AR",
          zona: "AMBA",
          rubro: "Textil",
          prioridad: "alta",
          responsable: "Javier",
          etapa: "Contactado",
          proximoSeguimiento: "2026-12-15",
          proximaAccion: "Llamar",
          notas: "Nota sintética",
        },
      ],
      { aiPaused: true, createLeads: true, actorUserId: "usr_1" }
    );

    expect(res).toEqual({
      created: 1,
      updated: 0,
      existing: 0,
      paused: 1,
      leadsCreated: 1,
      rejected: [],
    });
    expect(state.insertedContacts).toHaveLength(1);
    expect(state.insertedContacts[0]).toMatchObject({
      organizationId: "org_a",
      name: "Ana Demo",
      phone: "5491155550001",
      notes: "Nota sintética",
      aiPaused: true,
      ficha: {
        empresa: "Empresa Sintética SA",
        pais: "AR",
        zona: "AMBA",
        rubro: "Textil",
        responsable: "Javier",
        proximo_seguimiento: "2026-12-15",
        proxima_accion: "Llamar",
      },
    });
    expect(state.createdLeads).toEqual([
      {
        organizationId: "org_a",
        contactId: state.insertedContacts[0]!.id,
        stageId: "stg_open_2",
        source: "dueno",
        actorUserId: "usr_1",
      },
    ]);
    expect(state.updatedLeads).toHaveLength(1);
    expect(state.updatedLeads[0]).toMatchObject({ priority: "alta" });
  });

  it("no crea leads cuando createLeads=false (compatibilidad) ni sobrescribe contactos existentes", async () => {
    state.existingContacts = [
      { id: "cnt_existing", waIdentity: "5491155550099", phone: "5491155550099" },
    ];

    const res = await importContacts(
      "org_a",
      [
        {
          line: 2,
          name: "Contacto Existente",
          phone: "5491155550099",
          empresa: "No Debe Pisar",
        },
        {
          line: 3,
          name: "Contacto Nuevo",
          phone: "5491155550002",
          pais: "UY",
        },
      ],
      { aiPaused: true, createLeads: false }
    );

    expect(res).toEqual({
      created: 1,
      updated: 0,
      existing: 1,
      paused: 2,
      leadsCreated: 0,
      rejected: [],
    });
    expect(state.insertedContacts).toHaveLength(1);
    expect(state.insertedContacts[0]!.name).toBe("Contacto Nuevo");
    expect(state.createdLeads).toHaveLength(0);
    // Solo se actualiza aiPaused en existentes, nunca name/notes/ficha.
    expect(state.updatedContacts).toHaveLength(1);
    expect(Object.keys(state.updatedContacts[0]!)).toEqual(["aiPaused", "updatedAt"]);
  });

  it("rechaza renglones con etapa inexistente en la organización sin insertarlos", async () => {
    const res = await importContacts(
      "org_a",
      [
        {
          line: 4,
          name: "Etapa Inválida",
          phone: "5491155550003",
          etapa: "NoExiste",
        },
      ],
      { aiPaused: true, createLeads: true }
    );

    expect(res).toEqual({
      created: 0,
      updated: 0,
      existing: 0,
      paused: 0,
      leadsCreated: 0,
      rejected: [{ line: 4, name: "Etapa Inválida", reason: "etapa_invalida" }],
    });
    expect(state.insertedContacts).toHaveLength(0);
    expect(state.createdLeads).toHaveLength(0);
  });
});
