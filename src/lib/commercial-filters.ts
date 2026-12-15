import type { FichaDto, PriorityValue } from "@/lib/types";

export type FollowUpBucket = "vencidos" | "hoy" | "proximos_7" | "sin_fecha";
export type PriorityFilter = PriorityValue | "sin_prioridad";

export type CommercialFacets = {
  paises: string[];
  zonas: string[];
  rubros: string[];
  responsables: string[];
};

export type CommercialFilterParams = {
  q: string;
  stage: string;
  priority: PriorityFilter | "";
  pais: string;
  zona: string;
  rubro: string;
  responsable: string;
  seguimiento: FollowUpBucket | "";
  archived: boolean;
  limit: number;
  offset: number;
};

const PRIORITY_SET = new Set<string>(["alta", "media", "baja", "sin_prioridad"]);
const FOLLOWUP_SET = new Set<string>(["vencidos", "hoy", "proximos_7", "sin_fecha"]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Parsea filtros combinados y paginación desde URLSearchParams. */
export function parseCommercialFilterParams(
  params: URLSearchParams,
  opts?: { defaultLimit?: number; maxLimit?: number }
): CommercialFilterParams {
  const defaultLimit = opts?.defaultLimit ?? 50;
  const maxLimit = opts?.maxLimit ?? 200;

  const rawLimit = Number(params.get("limit"));
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(Math.floor(rawLimit), maxLimit)
      : defaultLimit;

  const rawOffset = Number(params.get("offset"));
  const offset =
    Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

  const rawPriority = (params.get("priority") ?? "").trim().toLowerCase();
  const priority = PRIORITY_SET.has(rawPriority)
    ? (rawPriority as PriorityFilter)
    : "";

  const rawSeg = (params.get("seguimiento") ?? "").trim().toLowerCase();
  const seguimiento = FOLLOWUP_SET.has(rawSeg)
    ? (rawSeg as FollowUpBucket)
    : "";

  return {
    q: (params.get("q") ?? "").trim(),
    stage: (params.get("stage") ?? "").trim(),
    priority,
    pais: (params.get("pais") ?? "").trim(),
    zona: (params.get("zona") ?? "").trim(),
    rubro: (params.get("rubro") ?? "").trim(),
    responsable: (params.get("responsable") ?? "").trim(),
    seguimiento,
    archived: params.get("archived") === "true",
    limit,
    offset,
  };
}

/** Devuelve hoy y hoy+7 días en formato YYYY-MM-DD (UTC). */
export function getFollowUpWindow(baseDate = new Date()): {
  todayIso: string;
  plus7Iso: string;
} {
  const y = baseDate.getUTCFullYear();
  const m = baseDate.getUTCMonth();
  const d = baseDate.getUTCDate();
  const today = new Date(Date.UTC(y, m, d));
  const plus7 = new Date(Date.UTC(y, m, d + 7));
  return {
    todayIso: today.toISOString().slice(0, 10),
    plus7Iso: plus7.toISOString().slice(0, 10),
  };
}

/** Evalúa si una fecha `YYYY-MM-DD` pertenece al bucket de seguimiento pedido. */
export function matchesFollowUpBucket(
  value: unknown,
  bucket: FollowUpBucket,
  baseDate = new Date()
): boolean {
  const raw = typeof value === "string" ? value.trim() : "";
  const valid = ISO_DATE_RE.test(raw);
  if (bucket === "sin_fecha") return !valid;
  if (!valid) return false;
  const { todayIso, plus7Iso } = getFollowUpWindow(baseDate);
  if (bucket === "vencidos") return raw < todayIso;
  if (bucket === "hoy") return raw === todayIso;
  return raw >= todayIso && raw <= plus7Iso;
}

function readFichaString(ficha: FichaDto | null | undefined, key: string): string {
  const val = ficha?.[key];
  return typeof val === "string" ? val.trim() : "";
}

/** Extrae facetas ordenadas y deduplicadas desde un conjunto de fichas. */
export function extractCommercialFacets(
  fichas: readonly (FichaDto | null | undefined)[]
): CommercialFacets {
  const paises = new Set<string>();
  const zonas = new Set<string>();
  const rubros = new Set<string>();
  const responsables = new Set<string>();

  for (const f of fichas) {
    const p = readFichaString(f, "pais");
    if (p) paises.add(p);
    const z = readFichaString(f, "zona");
    if (z) zonas.add(z);
    const r = readFichaString(f, "rubro");
    if (r) rubros.add(r);
    const resp = readFichaString(f, "responsable");
    if (resp) responsables.add(resp);
  }

  const sortEs = (a: string, b: string) => a.localeCompare(b, "es");
  return {
    paises: [...paises].sort(sortEs),
    zonas: [...zonas].sort(sortEs),
    rubros: [...rubros].sort(sortEs),
    responsables: [...responsables].sort(sortEs),
  };
}

/** Filtra una ficha por los criterios comerciales activos (case-insensitive). */
export function matchesFichaFilters(
  ficha: FichaDto | null | undefined,
  filters: Pick<
    CommercialFilterParams,
    "pais" | "zona" | "rubro" | "responsable" | "seguimiento"
  >,
  baseDate = new Date()
): boolean {
  if (
    filters.pais &&
    readFichaString(ficha, "pais").toLowerCase() !== filters.pais.toLowerCase()
  ) {
    return false;
  }
  if (
    filters.zona &&
    readFichaString(ficha, "zona").toLowerCase() !== filters.zona.toLowerCase()
  ) {
    return false;
  }
  if (
    filters.rubro &&
    readFichaString(ficha, "rubro").toLowerCase() !== filters.rubro.toLowerCase()
  ) {
    return false;
  }
  if (
    filters.responsable &&
    readFichaString(ficha, "responsable").toLowerCase() !==
      filters.responsable.toLowerCase()
  ) {
    return false;
  }
  if (
    filters.seguimiento &&
    !matchesFollowUpBucket(ficha?.proximo_seguimiento, filters.seguimiento, baseDate)
  ) {
    return false;
  }
  return true;
}
