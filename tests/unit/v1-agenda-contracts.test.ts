import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");

describe("Vocero /api/v1 agenda contracts & minimal scopes", () => {
  it("expone PATCH /api/v1/bookings/[id] con scope mínimo operate", () => {
    const content = fs.readFileSync(path.join(root, "src/app/api/v1/bookings/[id]/route.ts"), "utf8");
    expect(content).toContain('withApiKey("operate"');
  });

  it("usa scope mínimo read en GET /api/v1/calendar/availability", () => {
    const content = fs.readFileSync(path.join(root, "src/app/api/v1/calendar/availability/route.ts"), "utf8");
    expect(content).toContain('withApiKey("read"');
    expect(content).not.toContain('withApiKey("configure"');
  });

  it("soporta resourceId, meetingType e initialInterview en bookings.ts y resourceId en createBlock", () => {
    const bookingsHttp = fs.readFileSync(path.join(root, "src/server/http/bookings.ts"), "utf8");
    expect(bookingsHttp).toContain("resourceId");
    expect(bookingsHttp).toContain("meetingType");
    expect(bookingsHttp).toContain("initialInterview");

    const serviceTs = fs.readFileSync(path.join(root, "src/server/agenda/service.ts"), "utf8");
    expect(serviceTs).toContain("export async function createBlock");
    expect(serviceTs).toContain("resourceId: input.resourceId ?? null");
  });
});
