import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

const mocks = vi.hoisted(() => ({
  rows: [] as unknown[][],
  conditions: [] as SQL[],
  insert: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@/lib/db", async () => {
  const schema = await import("@/lib/db/schema");
  return {
    schema,
    getDb: () => ({
      select: () => {
        const chain = {
          from: () => chain,
          where: (condition: SQL) => {
            mocks.conditions.push(condition);
            return chain;
          },
          orderBy: () => chain,
          limit: async () => mocks.rows.shift() ?? [],
        };
        return chain;
      },
      insert: mocks.insert,
      update: mocks.update,
    }),
  };
});
vi.mock("@/server/agenda/offers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/agenda/offers")>()),
  getOffers: async () => [{
    startUtc: "2026-12-23T15:00:00.000Z", label: "23 dic, 12:00",
  }],
}));
vi.mock("@/server/agenda/settings", () => ({ getSettings: vi.fn() }));
vi.mock("@/server/agenda/availability", () => ({ computeAvailability: vi.fn(), findSlot: vi.fn() }));
vi.mock("@/server/agenda/connectors", () => ({ bindConnector: vi.fn(), markConnectorAuthError: vi.fn() }));
vi.mock("@/server/leads/stage-history", () => ({ moveLeadToStage: vi.fn() }));
vi.mock("@/server/events/bus", () => ({ publish: vi.fn() }));

describe("reprogramación por conversación exacta", () => {
  beforeEach(() => {
    mocks.rows.length = 0;
    mocks.conditions.length = 0;
    mocks.insert.mockClear();
    mocks.update.mockClear();
  });

  it("restringe la cita al contacto, organización y conversación autorizados", async () => {
    const { rescheduleForConversation } = await import("@/server/agenda/service");
    mocks.rows.push([{ contactId: "ct_1" }], []);
    await expect(rescheduleForConversation({
      organizationId: "org_1",
      conversationId: "cv_1",
      startUtc: "2026-12-23T15:00:00.000Z",
      now: new Date("2026-12-15T12:00:00.000Z"),
    })).rejects.toMatchObject({ code: "not_found" });

    expect(mocks.conditions).toHaveLength(2);
    const query = new PgDialect().sqlToQuery(mocks.conditions[1]!);
    expect(query.sql).toContain('"booking"."organization_id"');
    expect(query.sql).toContain('"booking"."contact_id"');
    expect(query.sql).toContain('"booking"."conversation_id"');
    expect(query.params).toEqual(expect.arrayContaining(["org_1", "ct_1", "cv_1"]));
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
