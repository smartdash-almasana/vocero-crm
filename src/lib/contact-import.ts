import { normalizeMx } from "@/lib/meta/client";
import type { PriorityValue } from "@/lib/types";

/**
 * Importación de contactos desde un CSV: la parte PURA.
 *
 * La usan los dos lados: el diálogo, para enseñar qué se va a importar antes
 * de mandar nada, y el endpoint, que vuelve a validar porque no confía en lo
 * que diga el navegador. Con una sola copia, lo que el dueño ve en la vista
 * previa es exactamente lo que el servidor acepta.
 */

export const IMPORT_MAX_ROWS = 2000;

export type ImportCommercialFields = {
  empresa?: string;
  descripcionEmpresa?: string;
  pais?: string;
  zona?: string;
  rubro?: string;
  prioridad?: PriorityValue;
  responsable?: string;
  etapa?: string;
  proximoSeguimiento?: string;
  proximaAccion?: string;
  notas?: string;
};

export type ImportRow = {
  name: string;
  phone: string;
  line?: number;
} & ImportCommercialFields;

export type RawImportRow = {
  name: string;
  phone: string;
  empresa?: string;
  descripcionEmpresa?: string;
  pais?: string;
  zona?: string;
  rubro?: string;
  prioridad?: string;
  responsable?: string;
  etapa?: string;
  proximoSeguimiento?: string;
  proximaAccion?: string;
  notas?: string;
};

export type ImportProblem = {
  /** Renglón del archivo, contando el encabezado como 1. */
  line: number;
  name: string;
  reason:
    | "sin_telefono"
    | "sin_codigo_pais"
    | "telefono_invalido"
    | "repetido"
    | "fecha_invalida"
    | "prioridad_invalida"
    | "etapa_invalida";
};

export const PROBLEM_LABELS: Record<ImportProblem["reason"], string> = {
  sin_telefono: "sin teléfono",
  sin_codigo_pais: "le falta el código de país",
  telefono_invalido: "teléfono inválido",
  repetido: "repetido en el archivo",
  fecha_invalida: "fecha de seguimiento inválida (usar YYYY-MM-DD o DD/MM/AAAA)",
  prioridad_invalida: "prioridad inválida (usar alta, media o baja)",
  etapa_invalida: "etapa comercial inexistente en el pipeline",
};

/**
 * CSV a tabla. Soporta comillas, comillas dobles escapadas, saltos de línea
 * dentro de un campo, y `;` o tabulador como separador (Excel en español
 * exporta con `;`).
 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [",", ";", "\t"]
    .map((d) => ({ d, n: firstLine.split(d).length }))
    .sort((a, b) => b.n - a.n)[0]!.d;

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

const PHONE_HEADERS = ["telefono", "phone", "whatsapp", "celular", "movil", "numero", "tel"];
const NAME_HEADERS = ["nombre", "name", "contacto", "first name", "firstname"];
const SURNAME_HEADERS = ["apellido", "apellidos", "last name", "lastname"];

const COMMERCIAL_HEADERS = {
  empresa: ["empresa", "company", "razon social", "organizacion"],
  descripcionEmpresa: [
    "descripcion empresa",
    "descripcion_empresa",
    "descripcion de la empresa",
    "descripcion",
    "description",
    "acerca de",
    "about",
  ],
  pais: ["pais", "country"],
  zona: ["zona", "zona geografica", "region", "ciudad", "ubicacion", "localidad"],
  rubro: ["rubro", "rubro comercial", "industria", "sector", "actividad"],
  prioridad: ["prioridad", "prioridad comercial", "priority"],
  responsable: ["responsable", "responsable de ventas", "vendedor", "asignado", "owner"],
  etapa: ["etapa", "etapa comercial", "stage", "estado", "estado oportunidad"],
  proximoSeguimiento: [
    "proximo seguimiento",
    "proximo_seguimiento",
    "seguimiento",
    "fecha seguimiento",
    "next follow up",
    "next_follow_up",
  ],
  proximaAccion: [
    "proxima accion",
    "proxima_accion",
    "accion",
    "next action",
    "next_action",
  ],
  notas: ["notas", "nota", "observaciones", "comentarios", "notes"],
} as const;

function findHeaderIndex(cols: string[], candidates: readonly string[]): number {
  const exact = cols.findIndex((c) => candidates.includes(c));
  if (exact >= 0) return exact;
  return cols.findIndex((c) => candidates.some((k) => c.startsWith(k)));
}

/** Normaliza texto de encabezado/etapa para comparación insensible a acentos y mayúsculas. */
export function normalizeImportLabel(value: string): string {
  return plain(value).replace(/\s+/g, " ");
}

/** Valida prioridad comercial (`alta`, `media`, `baja`). */
export function normalizeImportPriority(
  raw: string | undefined
): { ok: true; value: PriorityValue | undefined } | { ok: false } {
  const text = plain(raw ?? "");
  if (!text) return { ok: true, value: undefined };
  if (text === "alta" || text === "media" || text === "baja") {
    return { ok: true, value: text };
  }
  return { ok: false };
}

/** Valida fecha calendario (`YYYY-MM-DD` o `DD/MM/YYYY`) y normaliza a `YYYY-MM-DD`. */
export function normalizeImportDate(
  raw: string | undefined
): { ok: true; value: string | undefined } | { ok: false } {
  const text = (raw ?? "").trim();
  if (!text) return { ok: true, value: undefined };

  let year: number;
  let month: number;
  let day: number;

  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const latam = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (latam) {
    day = Number(latam[1]);
    month = Number(latam[2]);
    year = Number(latam[3]);
  } else {
    return { ok: false };
  }

  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return { ok: false };
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    value: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  };
}

function cleanText(raw: string | undefined, maxLen: number): string | undefined {
  const v = (raw ?? "").replace(/\s+/g, " ").trim().slice(0, maxLen);
  return v || undefined;
}

/**
 * Qué columna es cuál, por el encabezado. Devuelve null si no hay columna de
 * teléfono: sin ella no hay nada que importar, y adivinarla por el contenido
 * acabaría importando una columna de montos como teléfonos.
 */
export function detectColumns(
  header: string[]
): { name: number; surname: number | null; phone: number } | null {
  const cols = header.map(plain);
  const find = (candidates: string[]) => {
    const exact = cols.findIndex((c) => candidates.includes(c));
    if (exact >= 0) return exact;
    return cols.findIndex((c) => candidates.some((k) => c.startsWith(k)));
  };
  const phone = find(PHONE_HEADERS);
  const name = find(NAME_HEADERS);
  if (phone < 0 || name < 0 || phone === name) return null;
  const surname = find(SURNAME_HEADERS);
  return { name, surname: surname >= 0 && surname !== name ? surname : null, phone };
}

/**
 * Teléfono a identidad de WhatsApp, o el motivo por el que no sirve.
 *
 * Exige código de país igual que el alta manual: diez dígitos son un número
 * local en varios países, y asumir uno produciría un contacto que jamás casa
 * con quien escriba después.
 */
export function normalizeImportPhone(
  raw: string
): { ok: true; phone: string } | { ok: false; reason: ImportProblem["reason"] } {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return { ok: false, reason: "sin_telefono" };
  if (digits.length > 15) return { ok: false, reason: "telefono_invalido" };
  if (digits.length < 11) return { ok: false, reason: "sin_codigo_pais" };
  return { ok: true, phone: normalizeMx(digits) };
}

/** Filas crudas a filas importables + lo que se quedó fuera y por qué. */
export function prepareImport(
  rows: RawImportRow[],
  opts?: { validStages?: readonly string[] }
): {
  valid: ImportRow[];
  problems: ImportProblem[];
} {
  const valid: ImportRow[] = [];
  const problems: ImportProblem[] = [];
  const seen = new Set<string>();
  const stageSet = opts?.validStages
    ? new Set(opts.validStages.map(normalizeImportLabel))
    : null;

  rows.forEach((r, i) => {
    const line = i + 2;
    const name = r.name.replace(/\s+/g, " ").trim().slice(0, 120);
    const res = normalizeImportPhone(r.phone);
    if (!res.ok) {
      problems.push({ line, name, reason: res.reason });
      return;
    }
    if (seen.has(res.phone)) {
      problems.push({ line, name, reason: "repetido" });
      return;
    }

    const prio = normalizeImportPriority(r.prioridad);
    if (!prio.ok) {
      problems.push({ line, name, reason: "prioridad_invalida" });
      return;
    }

    const followDate = normalizeImportDate(r.proximoSeguimiento);
    if (!followDate.ok) {
      problems.push({ line, name, reason: "fecha_invalida" });
      return;
    }

    const etapa = cleanText(r.etapa, 120);
    if (etapa && stageSet && !stageSet.has(normalizeImportLabel(etapa))) {
      problems.push({ line, name, reason: "etapa_invalida" });
      return;
    }

    seen.add(res.phone);
    const item: ImportRow = { name: name || res.phone, phone: res.phone };
    const empresa = cleanText(r.empresa, 160);
    const descripcionEmpresa = cleanText(r.descripcionEmpresa, 500);
    const pais = cleanText(r.pais, 80);
    const zona = cleanText(r.zona, 120);
    const rubro = cleanText(r.rubro, 120);
    const responsable = cleanText(r.responsable, 120);
    const proximaAccion = cleanText(r.proximaAccion, 240);
    const notas = (r.notas ?? "").trim().slice(0, 4000) || undefined;

    if (empresa) item.empresa = empresa;
    if (descripcionEmpresa) item.descripcionEmpresa = descripcionEmpresa;
    if (pais) item.pais = pais;
    if (zona) item.zona = zona;
    if (rubro) item.rubro = rubro;
    if (prio.value) item.prioridad = prio.value;
    if (responsable) item.responsable = responsable;
    if (etapa) item.etapa = etapa;
    if (followDate.value) item.proximoSeguimiento = followDate.value;
    if (proximaAccion) item.proximaAccion = proximaAccion;
    if (notas) item.notas = notas;

    valid.push(item);
  });
  return { valid, problems };
}

/** Del texto del archivo a filas listas, o el motivo por el que no se pudo leer. */
export function readImportFile(
  text: string
):
  | { ok: true; valid: ImportRow[]; problems: ImportProblem[]; total: number }
  | { ok: false; error: string } {
  const table = parseCsv(text);
  if (table.length < 2) {
    return { ok: false, error: "El archivo está vacío o solo trae el encabezado." };
  }
  const cols = detectColumns(table[0]!);
  if (!cols) {
    return {
      ok: false,
      error:
        "No encontré las columnas. El archivo necesita una columna «nombre» y una «telefono» en el primer renglón.",
    };
  }
  const body = table.slice(1);
  if (body.length > IMPORT_MAX_ROWS) {
    return {
      ok: false,
      error: `El archivo trae ${body.length} renglones; el máximo por importación es ${IMPORT_MAX_ROWS}.`,
    };
  }
  const rows = body.map((r) => ({
    name: [r[cols.name], cols.surname !== null ? r[cols.surname] : ""]
      .map((v) => (v ?? "").trim())
      .filter(Boolean)
      .join(" "),
    phone: r[cols.phone] ?? "",
  }));
  return { ok: true, ...prepareImport(rows), total: body.length };
}

/** Lee CSV con columnas comerciales opcionales (empresa, país, zona, rubro, prioridad, responsable, etapa, seguimiento, acción, notas). */
export function readCommercialImportFile(
  text: string,
  opts?: { validStages?: readonly string[] }
):
  | { ok: true; valid: ImportRow[]; problems: ImportProblem[]; total: number }
  | { ok: false; error: string } {
  const table = parseCsv(text);
  if (table.length < 2) {
    return { ok: false, error: "El archivo está vacío o solo trae el encabezado." };
  }
  const header = table[0]!;
  const cols = detectColumns(header);
  if (!cols) {
    return {
      ok: false,
      error:
        "No encontré las columnas. El archivo necesita una columna «nombre» y una «telefono» en el primer renglón.",
    };
  }
  const body = table.slice(1);
  if (body.length > IMPORT_MAX_ROWS) {
    return {
      ok: false,
      error: `El archivo trae ${body.length} renglones; el máximo por importación es ${IMPORT_MAX_ROWS}.`,
    };
  }

  const normalizedCols = header.map(plain);
  const idx = {
    empresa: findHeaderIndex(normalizedCols, COMMERCIAL_HEADERS.empresa),
    descripcionEmpresa: findHeaderIndex(
      normalizedCols,
      COMMERCIAL_HEADERS.descripcionEmpresa
    ),
    pais: findHeaderIndex(normalizedCols, COMMERCIAL_HEADERS.pais),
    zona: findHeaderIndex(normalizedCols, COMMERCIAL_HEADERS.zona),
    rubro: findHeaderIndex(normalizedCols, COMMERCIAL_HEADERS.rubro),
    prioridad: findHeaderIndex(normalizedCols, COMMERCIAL_HEADERS.prioridad),
    responsable: findHeaderIndex(normalizedCols, COMMERCIAL_HEADERS.responsable),
    etapa: findHeaderIndex(normalizedCols, COMMERCIAL_HEADERS.etapa),
    proximoSeguimiento: findHeaderIndex(normalizedCols, COMMERCIAL_HEADERS.proximoSeguimiento),
    proximaAccion: findHeaderIndex(normalizedCols, COMMERCIAL_HEADERS.proximaAccion),
    notas: findHeaderIndex(normalizedCols, COMMERCIAL_HEADERS.notas),
  };

  const rows: RawImportRow[] = body.map((r) => ({
    name: [r[cols.name], cols.surname !== null ? r[cols.surname] : ""]
      .map((v) => (v ?? "").trim())
      .filter(Boolean)
      .join(" "),
    phone: r[cols.phone] ?? "",
    empresa: idx.empresa >= 0 ? r[idx.empresa] : undefined,
    descripcionEmpresa:
      idx.descripcionEmpresa >= 0 ? r[idx.descripcionEmpresa] : undefined,
    pais: idx.pais >= 0 ? r[idx.pais] : undefined,
    zona: idx.zona >= 0 ? r[idx.zona] : undefined,
    rubro: idx.rubro >= 0 ? r[idx.rubro] : undefined,
    prioridad: idx.prioridad >= 0 ? r[idx.prioridad] : undefined,
    responsable: idx.responsable >= 0 ? r[idx.responsable] : undefined,
    etapa: idx.etapa >= 0 ? r[idx.etapa] : undefined,
    proximoSeguimiento: idx.proximoSeguimiento >= 0 ? r[idx.proximoSeguimiento] : undefined,
    proximaAccion: idx.proximaAccion >= 0 ? r[idx.proximaAccion] : undefined,
    notas: idx.notas >= 0 ? r[idx.notas] : undefined,
  }));

  const prepared = prepareImport(rows, opts);
  // Preserve 1-based CSV line number on each valid row for server-side stage validation reporting.
  const validWithLines = prepared.valid.map((item, idxValid) => {
    const originalIdx = rows.findIndex(
      (raw, rowIdx) =>
        normalizeImportPhone(raw.phone).ok &&
        (normalizeImportPhone(raw.phone) as { ok: true; phone: string }).phone === item.phone &&
        !prepared.problems.some((p) => p.line === rowIdx + 2)
    );
    return originalIdx >= 0 ? { ...item, line: originalIdx + 2 } : { ...item, line: idxValid + 2 };
  });
  return { ok: true, valid: validWithLines, problems: prepared.problems, total: body.length };
}
