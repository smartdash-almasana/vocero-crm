import { describe, expect, it } from "vitest";
import {
  extractCommercialFacets,
  matchesFichaFilters,
  matchesFollowUpBucket,
  parseCommercialFilterParams,
} from "@/lib/commercial-filters";

describe("parseCommercialFilterParams", () => {
  it("aplica defaults de paginación y límites seguros para miles de prospectos", () => {
    const empty = parseCommercialFilterParams(new URLSearchParams());
    expect(empty).toEqual({
      q: "",
      stage: "",
      priority: "",
      pais: "",
      zona: "",
      rubro: "",
      responsable: "",
      seguimiento: "",
      archived: false,
      limit: 50,
      offset: 0,
    });

    const clamped = parseCommercialFilterParams(
      new URLSearchParams("limit=9999&offset=-5&priority=ALTA&seguimiento=HOY&archived=true")
    );
    expect(clamped.limit).toBe(200);
    expect(clamped.offset).toBe(0);
    expect(clamped.priority).toBe("alta");
    expect(clamped.seguimiento).toBe("hoy");
    expect(clamped.archived).toBe(true);
  });

  it("descarta prioridades o buckets de seguimiento inválidos", () => {
    const res = parseCommercialFilterParams(
      new URLSearchParams("priority=urgente&seguimiento=otro")
    );
    expect(res.priority).toBe("");
    expect(res.seguimiento).toBe("");
  });
});

describe("matchesFollowUpBucket & matchesFichaFilters", () => {
  const baseDate = new Date("2026-12-08T12:00:00Z");

  it("clasifica fechas en vencidos, hoy, próximos 7 días y sin fecha", () => {
    expect(matchesFollowUpBucket("2026-12-07", "vencidos", baseDate)).toBe(true);
    expect(matchesFollowUpBucket("2026-12-08", "vencidos", baseDate)).toBe(false);
    expect(matchesFollowUpBucket("2026-12-08", "hoy", baseDate)).toBe(true);
    expect(matchesFollowUpBucket("2026-12-15", "proximos_7", baseDate)).toBe(true);
    expect(matchesFollowUpBucket("2026-12-16", "proximos_7", baseDate)).toBe(false);
    expect(matchesFollowUpBucket("", "sin_fecha", baseDate)).toBe(true);
    expect(matchesFollowUpBucket("2026-12-08", "sin_fecha", baseDate)).toBe(false);
  });

  it("combina país, zona, rubro, responsable y seguimiento", () => {
    const ficha = {
      empresa: "Textil Sur",
      pais: "AR",
      zona: "AMBA",
      rubro: "Textil",
      responsable: "Javier",
      proximo_seguimiento: "2026-12-10",
    };

    expect(
      matchesFichaFilters(
        ficha,
        {
          pais: "ar",
          zona: "amba",
          rubro: "textil",
          responsable: "javier",
          seguimiento: "proximos_7",
        },
        baseDate
      )
    ).toBe(true);

    expect(
      matchesFichaFilters(
        ficha,
        {
          pais: "UY",
          zona: "",
          rubro: "",
          responsable: "",
          seguimiento: "",
        },
        baseDate
      )
    ).toBe(false);
  });
});

describe("extractCommercialFacets", () => {
  it("extrae facetas únicas y ordenadas en español", () => {
    const facets = extractCommercialFacets([
      { pais: "UY", zona: "Montevideo", rubro: "Distribuidora", responsable: "Pablo" },
      { pais: "AR", zona: "AMBA", rubro: "Textil", responsable: "Javier" },
      { pais: "AR", zona: "AMBA", rubro: "Textil", responsable: "Javier" },
      null,
    ]);

    expect(facets).toEqual({
      paises: ["AR", "UY"],
      zonas: ["AMBA", "Montevideo"],
      rubros: ["Distribuidora", "Textil"],
      responsables: ["Javier", "Pablo"],
    });
  });
});
