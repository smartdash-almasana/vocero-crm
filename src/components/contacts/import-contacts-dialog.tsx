"use client";

import { useEffect, useState } from "react";
import {
  PROBLEM_LABELS,
  readCommercialImportFile,
  type ImportProblem,
  type ImportRow,
} from "@/lib/contact-import";
import type { StageDto } from "@/lib/types";
import { formatPhone } from "@/lib/utils";
import { Button } from "@/components/ui/button";

type Preview = { valid: ImportRow[]; problems: ImportProblem[]; total: number };
type Result = {
  created: number;
  updated: number;
  existing: number;
  paused: number;
  leadsCreated: number;
  skipped: ImportProblem[];
};

/**
 * Importar una lista que ya existe en otro lado (clientes, miembros de una
 * comunidad, un export de contactos). El archivo se lee en el navegador para
 * enseñar qué va a entrar ANTES de escribir nada: un CSV mal armado se
 * descubre en la vista previa, no con doscientos contactos basura creados.
 */
export function ImportContactsDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: () => void;
}) {
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [aiPaused, setAiPaused] = useState(true);
  const [createLeads, setCreateLeads] = useState(false);
  const [updateExisting, setUpdateExisting] = useState(false);
  const [stages, setStages] = useState<StageDto[]>([]);
  const [defaultStageId, setDefaultStageId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/pipeline/stages").catch(() => null);
      if (!res?.ok) return;
      const data = (await res.json()) as { stages: StageDto[] };
      setStages(data.stages);
      const firstOpen = data.stages.find((s) => s.kind === "open") ?? data.stages[0];
      if (firstOpen) setDefaultStageId(firstOpen.id);
    })();
  }, []);

  async function leer(file: File | undefined) {
    setError(null);
    setPreview(null);
    setResult(null);
    if (!file) return;
    setFileName(file.name);
    const read = readCommercialImportFile(await file.text(), {
      validStages: stages.length > 0 ? stages.map((s) => s.name) : undefined,
    });
    if (!read.ok) {
      setError(read.error);
      return;
    }
    setPreview({ valid: read.valid, problems: read.problems, total: read.total });
  }

  async function importar() {
    if (!preview) return;
    setSaving(true);
    setError(null);
    const res = await fetch("/api/contacts/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contacts: preview.valid,
        aiPaused,
        createLeads,
        updateExisting,
        ...(createLeads && defaultStageId ? { defaultStageId } : {}),
      }),
    }).catch(() => null);
    setSaving(false);
    const data = (await res?.json().catch(() => null)) as
      | (Result & { error?: { message?: string } })
      | null;
    if (!res?.ok || !data) {
      setError(data?.error?.message ?? "No se pudo importar. Revisa tu conexión.");
      return;
    }
    setResult({
      created: data.created,
      updated: data.updated ?? 0,
      existing: data.existing,
      paused: data.paused,
      leadsCreated: data.leadsCreated ?? 0,
      skipped: data.skipped ?? [],
    });
    onImported();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-overlay p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Importar contactos"
        className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-lg border bg-card p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="mb-1 font-semibold">Importar contactos</h3>
        <p className="mb-4 text-xs text-text-3">
          Archivo CSV con <strong>nombre</strong> y <strong>telefono</strong>{" "}
          (con código de país). Opcionalmente: empresa, país, zona, rubro,
          prioridad, responsable, etapa, próximo seguimiento, próxima acción y
          notas. A quien ya exista no se le duplica ni se sobrescriben sus datos.
        </p>

        {result ? (
          <div className="space-y-1.5 rounded-md border border-success-soft bg-success-tint px-3 py-2.5 text-[13px] text-success-text">
            <p>
              <strong>{result.created}</strong>{" "}
              {result.created === 1 ? "aceptado (nuevo)" : "aceptados (nuevos)"}
              {result.updated > 0 && (
                <>
                  {" "}
                  · <strong>{result.updated}</strong>{" "}
                  {result.updated === 1
                    ? "ficha actualizada"
                    : "fichas actualizadas"}
                </>
              )}
              {result.existing > 0 && (
                <>
                  {" "}
                  · <strong>{result.existing}</strong>{" "}
                  {result.existing === 1
                    ? "duplicado ya existente"
                    : "duplicados ya existentes"}
                </>
              )}
              {result.leadsCreated > 0 && (
                <>
                  {" "}
                  · <strong>{result.leadsCreated}</strong>{" "}
                  {result.leadsCreated === 1
                    ? "oportunidad creada"
                    : "oportunidades creadas"}
                </>
              )}
              .
            </p>
            {result.paused > 0 && (
              <p>
                El agente quedó apagado para <strong>{result.paused}</strong>.
              </p>
            )}
            {result.skipped.length > 0 && (
              <p>
                Rechazados: <strong>{result.skipped.length}</strong>.
              </p>
            )}
          </div>
        ) : (
          <>
            <input
              type="file"
              accept=".csv,text/csv,text/plain"
              aria-label="Archivo CSV de contactos"
              onChange={(e) => void leer(e.target.files?.[0])}
              className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-input file:bg-card file:px-3 file:py-1.5 file:text-sm"
            />

            {preview && (
              <div className="mt-4 space-y-3">
                <p className="text-sm">
                  <strong>{preview.valid.length}</strong> de {preview.total}{" "}
                  renglones de <span className="text-text-3">{fileName}</span>{" "}
                  se pueden importar.
                </p>

                {preview.valid.length > 0 && (
                  <ul className="rounded-md border text-xs">
                    {preview.valid.slice(0, 5).map((r) => (
                      <li
                        key={r.phone}
                        className="flex justify-between gap-3 border-b px-3 py-1.5 last:border-b-0"
                      >
                        <span className="truncate">{r.name}</span>
                        <span className="shrink-0 text-text-3">
                          {formatPhone(r.phone)}
                        </span>
                      </li>
                    ))}
                    {preview.valid.length > 5 && (
                      <li className="px-3 py-1.5 text-text-3">
                        … y {preview.valid.length - 5} más
                      </li>
                    )}
                  </ul>
                )}

                {preview.problems.length > 0 && (
                  <details className="rounded-md border border-warning-soft bg-warning-tint px-3 py-2 text-xs text-warning-text">
                    <summary className="cursor-pointer">
                      {preview.problems.length}{" "}
                      {preview.problems.length === 1
                        ? "renglón se queda fuera"
                        : "renglones se quedan fuera"}
                    </summary>
                    <ul className="mt-2 max-h-32 space-y-0.5 overflow-y-auto">
                      {preview.problems.map((p) => (
                        <li key={p.line}>
                          Renglón {p.line}
                          {p.name ? ` (${p.name})` : ""}: {PROBLEM_LABELS[p.reason]}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={aiPaused}
                    onChange={(e) => setAiPaused(e.target.checked)}
                    className="mt-0.5 accent-primary"
                  />
                  <span>
                    El agente no les responde
                    <span className="block text-[11px] text-text-3">
                      Para clientes o miembros que quieres atender tú. Sus
                      mensajes llegan a la Bandeja sin que el agente conteste.
                      Aplica también a los que ya existían.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={updateExisting}
                    onChange={(e) => setUpdateExisting(e.target.checked)}
                    className="mt-0.5 accent-primary"
                  />
                  <span>
                    Actualizar fichas de contactos existentes
                    <span className="block text-[11px] text-text-3">
                      Identifica contactos por teléfono y completa su ficha
                      comercial (incl. descripción de la empresa) sin pisar
                      notas ni conversaciones.
                    </span>
                  </span>
                </label>

                <div className="space-y-2 rounded-md border bg-muted/30 p-3">
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={createLeads}
                      onChange={(e) => setCreateLeads(e.target.checked)}
                      className="mt-0.5 accent-primary"
                    />
                    <span>
                      Crear oportunidades en el Pipeline
                      <span className="block text-[11px] text-text-3">
                        Crea un trato para cada contacto nuevo (sin duplicar ni
                        pisar los existentes).
                      </span>
                    </span>
                  </label>

                  {createLeads && stages.length > 0 && (
                    <div className="pl-6">
                      <label className="block text-xs text-text-3">
                        Etapa por defecto (si el CSV no especifica etapa)
                        <select
                          value={defaultStageId}
                          onChange={(e) => setDefaultStageId(e.target.value)}
                          className="mt-1 block h-8 w-full rounded-md border border-input bg-card px-2 text-xs text-foreground"
                        >
                          {stages.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {error && <p className="mt-3 text-xs text-danger-text">{error}</p>}

        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {result ? "Cerrar" : "Cancelar"}
          </Button>
          {!result && (
            <Button
              disabled={!preview || preview.valid.length === 0 || saving}
              onClick={() => void importar()}
            >
              {saving
                ? "Importando…"
                : preview && preview.valid.length > 0
                  ? `Importar ${preview.valid.length}`
                  : "Importar"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
