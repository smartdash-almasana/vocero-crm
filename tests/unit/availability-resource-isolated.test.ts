import {expect,it,vi} from "vitest";
import postgres from "postgres";import {drizzle} from "drizzle-orm/postgres-js";import * as schema from "@/lib/db/schema";
const state=vi.hoisted(()=>({freeBusy:"ok",credentials:"ok"}));
const sql=postgres("postgres://postgres@127.0.0.1:55487/vocero_test_disposable",{connection:{TimeZone:"UTC"}});const db=drizzle(sql,{schema});
vi.mock("@/lib/db",()=>({schema,getDb:()=>db}));
vi.mock("@/server/agenda/connectors/google-credentials",()=>({getGoogleCredentials:async()=>state.credentials==="missing"?null:({status:"connected",calendarId:"shared",clientId:"fixture",clientSecret:"fixture",refreshToken:"fixture"})}));
vi.mock("@/server/agenda/connectors/google",()=>({queryGoogleFreeBusy:async(_c:any,_r:any,ids:string[])=>{if(state.freeBusy==="error")throw Error("GOOGLE_UNAVAILABLE");
 return state.freeBusy==="partial"?new Map():new Map([[ids[0],[{startUtc:"2031-01-01T11:00:00.000Z",endUtc:"2031-01-01T11:30:00.000Z"}]]]);}}));
it.skipIf(process.env.VOCERO_TEST_ISOLATED!=="1")("uses authorized resource, global and same-resource local bookings plus its verified calendar",async()=>{
 expect((await sql`select current_database() as db`)[0]?.db).toBe("vocero_test_disposable");
 await sql`delete from booking where organization_id = 'availability-resource-fixture'`; await sql`delete from agenda_resource where organization_id = 'availability-resource-fixture'`; await sql`delete from organization where id = 'availability-resource-fixture'`;
 await db.insert(schema.organization).values({id:"availability-resource-fixture",name:"Synthetic"});
 const [a,b]=await db.insert(schema.agendaResource).values([{organizationId:"availability-resource-fixture",calendarId:"ca",label:"A"},{organizationId:"availability-resource-fixture",calendarId:"cb",label:"B"}]).returning();
 await db.insert(schema.booking).values([
  {id:"fixture-a",organizationId:"availability-resource-fixture",kind:"session",scheduledAt:new Date("2031-01-01T10:00:00Z"),durationMinutes:30,resourceId:a!.id},
  {id:"fixture-global",organizationId:"availability-resource-fixture",kind:"block",scheduledAt:new Date("2031-01-01T12:00:00Z"),durationMinutes:30}]);
 const {computeAvailability}=await import("@/server/agenda/availability");
 const settings={timezone:"UTC",weeklyHours:{wed:[{start:"10:00",end:"13:00"}]},slotMinutes:30,bufferMinutes:0,minNoticeHours:0,maxDaysAhead:30};
 const options={fromISO:"2031-01-01",toISO:"2031-01-01",now:new Date("2030-12-01T00:00:00Z"),settings,resourceId:b!.id};
 const slots=await computeAvailability("availability-resource-fixture",options as never);
 const starts=slots.map(s=>s.startUtc);
 expect(starts).toContain("2031-01-01T10:00:00.000Z");
 expect(starts).not.toContain("2031-01-01T11:00:00.000Z");
 expect(starts).not.toContain("2031-01-01T12:00:00.000Z");
 await expect(computeAvailability("foreign-organization",options as never)).rejects.toThrow();
 const initial={...options,initialInterview:true,now:new Date("2030-12-27T00:00:00Z")};
 expect(await computeAvailability("availability-resource-fixture",initial as never)).toEqual([]);
 await expect(computeAvailability("availability-resource-fixture",{...initial,resourceId:undefined} as never)).rejects.toThrow("AGENDA_RESOURCE_REQUIRED");
 state.freeBusy="error";
 await expect(computeAvailability("availability-resource-fixture",options as never)).rejects.toThrow("GOOGLE_UNAVAILABLE");
 state.freeBusy="partial";
 await expect(computeAvailability("availability-resource-fixture",options as never)).rejects.toThrow("AGENDA_EXTERNAL_AVAILABILITY_UNAVAILABLE");
 state.freeBusy="ok";state.credentials="missing";
 await expect(computeAvailability("availability-resource-fixture",options as never)).rejects.toThrow("AGENDA_EXTERNAL_AVAILABILITY_UNAVAILABLE");
 state.credentials="ok";
 await db.update(schema.agendaResource).set({active:false}).where((await import("drizzle-orm")).eq(schema.agendaResource.id,b!.id));
 await expect(computeAvailability("availability-resource-fixture",options as never)).rejects.toThrow("AGENDA_RESOURCE_UNAVAILABLE");
 await sql.end();
});
