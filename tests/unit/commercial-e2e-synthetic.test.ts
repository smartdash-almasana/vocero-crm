import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getFollowUpWindow,
  parseCommercialFilterParams,
} from "@/lib/commercial-filters";
import { readCommercialImportFile } from "@/lib/contact-import";
import type { FichaDto, PriorityValue } from "@/lib/types";

type ContactRow = {
  id: string;
  organizationId: string;
  channel: "whatsapp";
  waIdentity: string;
  phone: string | null;
  name: string;
  nameSource: "perfil" | "manual";
  notes: string | null;
  ficha: FichaDto | null;
  aiPaused: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type LeadRow = {
  id: string;
  organizationId: string;
  contactId: string;
  stageId: string;
  position: number;
  amountCents: number | null;
  currency: string | null;
  priority: PriorityValue | null;
  priorityUpdatedAt: Date | null;
  lastActivityAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const store = vi.hoisted(() => ({
  stages: [
    { id: "stg_1", organizationId: "org_pymia", name: "Prospecto", kind: "open" as const, position: 0 },
    { id: "stg_2", organizationId: "org_pymia", name: "Contactado", kind: "open" as const, position: 1 },
    { id: "stg_3", organizationId: "org_pymia", name: "Calificado", kind: "open" as const, position: 2 },
  ],
  contacts: [] as ContactRow[],
  leads: [] as LeadRow[],
}));

vi.mock("@/lib/api", () => ({
  withAuth:
    (handler: (session: { userId: string; organizationId: string; role: string }, req: Request) => Promise<Response>) =>
    (req: Request) =>
      handler({ userId: "usr_admin", organizationId: "org_pymia", role: "owner" }, req),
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

vi.mock("@/server/branding", () => ({
  getBranding: async () => ({ currency: "ARS" }),
}));

vi.mock("@/server/inbox/lead-activity", () => ({
  createLeadForContact: async (input: {
    organizationId: string;
    contactId: string;
    stageId?: string;
  }) => {
    if (store.leads.some((l) => l.contactId === input.contactId)) return null;
    const stageId = input.stageId ?? store.stages[0]!.id;
    const pos = store.leads.filter((l) => l.stageId === stageId).length;
    const lead: LeadRow = {
      id: `lead_${store.leads.length + 1}`,
      organizationId: input.organizationId,
      contactId: input.contactId,
      stageId,
      position: pos,
      amountCents: null,
      currency: null,
      priority: null,
      priorityUpdatedAt: null,
      lastActivityAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    store.leads.push(lead);
    return { id: lead.id, stageId: lead.stageId };
  },
}));

vi.mock("@/lib/db", async () => {
  const schema = await import("@/lib/db/schema");
  return {
    schema,
    getDb: () => ({
      select: () => ({
        from: (table: unknown) => {
          if (table === schema.pipelineStage) {
            return {
              where: () => ({
                orderBy: async () => store.stages,
              }),
            };
          }
          if (table === schema.contact) {
            return {
              where: async () => store.contacts,
            };
          }
          if (table === schema.lead) {
            return {
              innerJoin: () => ({
                leftJoin: () => ({
                  where: () => ({
                    orderBy: async () =>
                      store.leads.map((lead) => ({
                        lead,
                        contact: store.contacts.find((c) => c.id === lead.contactId)!,
                        conversationId: null,
                      })),
                  }),
                }),
              }),
            };
          }
          return { where: async () => [] };
        },
      }),
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown>[]) => ({
          onConflictDoNothing: () => ({
            returning: async () => {
              if (table !== schema.contact) return [];
              const inserted: { id: string; waIdentity: string }[] = [];
              for (const v of vals) {
                const wa = String(v.waIdentity);
                if (store.contacts.some((c) => c.waIdentity === wa)) continue;
                const row: ContactRow = {
                  id: String(v.id),
                  organizationId: String(v.organizationId),
                  channel: "whatsapp",
                  waIdentity: wa,
                  phone: (v.phone as string | null) ?? null,
                  name: String(v.name),
                  nameSource: (v.nameSource as "perfil" | "manual") ?? "manual",
                  notes: (v.notes as string | null) ?? null,
                  ficha: (v.ficha as FichaDto | null) ?? null,
                  aiPaused: Boolean(v.aiPaused),
                  archivedAt: null,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                };
                store.contacts.push(row);
                inserted.push({ id: row.id, waIdentity: row.waIdentity });
              }
              return inserted;
            },
          }),
        }),
      }),
      update: (table: unknown) => ({
        set: (vals: Record<string, unknown>) => ({
          where: async () => {
            if (table === schema.lead && vals.priority !== undefined) {
              // The caller updates the just-created lead; in our sequential loop that's the last lead.
              const last = store.leads[store.leads.length - 1];
              if (last) {
                last.priority = vals.priority as PriorityValue;
                last.priorityUpdatedAt = new Date();
              }
            }
          },
        }),
      }),
    }),
  };
});

import { importContacts } from "@/server/contacts-import";
import { GET as getBoard } from "@/app/api/pipeline/board/route";

describe("Prueba funcional integrada Fase 1 + Fase 2 (>200 prospectos sintéticos)", () => {
  beforeEach(() => {
    store.contacts = [];
    store.leads = [];
  });

  it("importa 260 prospectos sintéticos, evita duplicados, conserva agentes apagados, filtra, edita ficha y pagina sin truncar Pipeline", async () => {
    const { todayIso } = getFollowUpWindow();
    const paises = ["AR", "UY"];
    const zonas = ["AMBA", "Interior", "Montevideo"];
    const rubros = ["Textil", "Distribuidora", "Metalúrgica"];
    const prioridades: PriorityValue[] = ["alta", "media", "baja"];
    const responsables = ["Javier", "Pablo"];
    const etapas = ["Prospecto", "Contactado", "Calificado"];

    const lines = [
      "nombre,telefono,empresa,pais,zona,rubro,prioridad,responsable,etapa,proximo_seguimiento,proxima_accion,notas",
    ];
    for (let i = 1; i <= 260; i++) {
      const pais = paises[i % paises.length]!;
      const zona = zonas[i % zonas.length]!;
      const rubro = rubros[i % rubros.length]!;
      const prio = prioridades[i % prioridades.length]!;
      const resp = responsables[i % responsables.length]!;
      const etapa = etapas[i % etapas.length]!;
      const phone = `54911${String(10000000 + i)}`;
      const seg = i % 5 === 0 ? todayIso : "2026-12-20";
      lines.push(
        `Contacto ${i},${phone},Empresa Sintética ${i},${pais},${zona},${rubro},${prio},${resp},${etapa},${seg},Llamar,Nota ${i}`
      );
    }

    // 1. Parseo y validación Fase 1
    const parsed = readCommercialImportFile(lines.join("\n"), {
      validStages: etapas,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.valid).toHaveLength(260);
    expect(parsed.problems).toEqual([]);

    // 2. Importación con agentes apagados y creación explícita de oportunidades
    const firstImport = await importContacts("org_pymia", parsed.valid, {
      aiPaused: true,
      createLeads: true,
      actorUserId: "usr_admin",
    });
    expect(firstImport).toEqual({
      created: 260,
      updated: 0,
      existing: 0,
      paused: 260,
      leadsCreated: 260,
      rejected: [],
    });
    expect(store.contacts.every((c) => c.aiPaused === true)).toBe(true);

    // 3. Re-importación idempotente: 0 nuevos, 260 existentes, 0 leads duplicados
    const secondImport = await importContacts("org_pymia", parsed.valid, {
      aiPaused: true,
      createLeads: true,
      actorUserId: "usr_admin",
    });
    expect(secondImport.created).toBe(0);
    expect(secondImport.existing).toBe(260);
    expect(secondImport.leadsCreated).toBe(0);
    expect(store.contacts).toHaveLength(260);
    expect(store.leads).toHaveLength(260);

    // 4. Pipeline sin truncamiento (>200 prospectos)
    const fullBoardRes = await getBoard(
      new Request("http://localhost/api/pipeline/board")
    );
    expect(fullBoardRes.status).toBe(200);
    const fullBoard = (await fullBoardRes.json()) as {
      total: number;
      leads: { id: string; contact: { id: string; ficha: FichaDto } }[];
      facets: { paises: string[]; zonas: string[]; rubros: string[]; responsables: string[] };
    };
    expect(fullBoard.total).toBe(260);
    expect(fullBoard.leads).toHaveLength(260);
    expect(fullBoard.facets).toEqual({
      paises: ["AR", "UY"],
      zonas: ["AMBA", "Interior", "Montevideo"],
      rubros: ["Distribuidora", "Metalúrgica", "Textil"],
      responsables: ["Javier", "Pablo"],
    });

    // 5. Filtros combinados en Pipeline (país + zona + rubro + responsable + prioridad + seguimiento)
    const filteredRes = await getBoard(
      new Request(
        "http://localhost/api/pipeline/board?pais=AR&zona=AMBA&rubro=Textil&responsable=Javier&priority=alta&seguimiento=hoy"
      )
    );
    const filteredBoard = (await filteredRes.json()) as {
      total: number;
      leads: { contact: { ficha: FichaDto } }[];
    };
    expect(filteredBoard.total).toBeGreaterThan(0);
    expect(
      filteredBoard.leads.every(
        (l) =>
          l.contact.ficha.pais === "AR" &&
          l.contact.ficha.zona === "AMBA" &&
          l.contact.ficha.rubro === "Textil" &&
          l.contact.ficha.responsable === "Javier" &&
          l.contact.ficha.proximo_seguimiento === todayIso
      )
    ).toBe(true);

    // 6. Edición de ficha comercial y reflejo inmediato en tablero/filtros
    const target = store.contacts[0]!;
    target.ficha = {
      ...(target.ficha ?? {}),
      responsable: "Supervisor Comercial",
      proximo_seguimiento: "2026-12-31",
    };
    const editedRes = await getBoard(
      new Request(
        "http://localhost/api/pipeline/board?responsable=Supervisor%20Comercial"
      )
    );
    const editedBoard = (await editedRes.json()) as {
      total: number;
      leads: { contact: { id: string; ficha: FichaDto } }[];
    };
    expect(editedBoard.total).toBe(1);
    expect(editedBoard.leads[0]?.contact.id).toBe(target.id);

    // 7. Paginación completa de los 260 registros (limit=50)
    const seenIds = new Set<string>();
    for (let offset = 0; offset < 260; offset += 50) {
      const pageParams = parseCommercialFilterParams(
        new URLSearchParams(`limit=50&offset=${offset}`)
      );
      const pageRes = await getBoard(
        new Request(
          `http://localhost/api/pipeline/board?limit=${pageParams.limit}&offset=${pageParams.offset}`
        )
      );
      const page = (await pageRes.json()) as { leads: { id: string }[]; total: number };
      expect(page.total).toBe(260);
      page.leads.forEach((l) => seenIds.add(l.id));
    }
    expect(seenIds.size).toBe(260);
  });
});
