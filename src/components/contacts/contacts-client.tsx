"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  BotOff,
  MessageSquareText,
  Search,
  Send,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from "lucide-react";
import { createContactRequestGate } from "@/lib/contact-request-gate";
import type { CommercialFacets } from "@/lib/commercial-filters";
import type { ContactDto, FichaDto, FichaValue } from "@/lib/types";
import { formatPhone } from "@/lib/utils";
import { ContactAvatar } from "@/components/avatar";
import { FichaPanel } from "@/components/ficha-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SOURCE_LABELS } from "@/server/contact-source";
import { priorityRank } from "@/server/leads/priority";
import { PriorityBadge } from "@/components/pipeline/priority-picker";
import { ImportContactsDialog } from "./import-contacts-dialog";
import { NewContactDialog } from "./new-contact-dialog";
import { StartConversation } from "./start-conversation";

const PAGE_SIZE = 50;
const EMPTY_FACETS: CommercialFacets = {
  paises: [],
  zonas: [],
  rubros: [],
  responsables: [],
};

function fichaText(ficha: FichaDto | undefined, key: string): string {
  const val = ficha?.[key];
  return typeof val === "string" ? val.trim() : "";
}

export function ContactsClient() {
  const router = useRouter();
  const [contacts, setContacts] = useState<ContactDto[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [facets, setFacets] = useState<CommercialFacets>(EMPTY_FACETS);
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState("all");
  const [priority, setPriority] = useState("all");
  const [pais, setPais] = useState("all");
  const [zona, setZona] = useState("all");
  const [rubro, setRubro] = useState("all");
  const [responsable, setResponsable] = useState("all");
  const [seguimiento, setSeguimiento] = useState("all");
  const [stages, setStages] = useState<string[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<ContactDto | null>(null);
  const [creando, setCreando] = useState(false);
  const [importando, setImportando] = useState(false);
  const [escribiendo, setEscribiendo] = useState<ContactDto | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectAllFiltered, setSelectAllFiltered] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState<string | null>(null);
  const [deletePreview, setDeletePreview] = useState<{
    totalSelected: number;
    deletableCount: number;
    protectedCount: number;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Mismo rescate que en la Bandeja: lo tecleado antes de que hidrate el JS
  // se perdía en silencio. Ver conversation-list.tsx.
  useEffect(() => {
    const typed = inputRef.current?.value ?? "";
    if (typed) setQuery(typed);
  }, []);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/pipeline/stages").catch(() => null);
      if (!res?.ok) return;
      const data = (await res.json()) as { stages: { name: string }[] };
      setStages(data.stages.map((s) => s.name));
    })();
  }, []);

  const hasActiveFilters =
    query.trim() !== "" ||
    stage !== "all" ||
    priority !== "all" ||
    pais !== "all" ||
    zona !== "all" ||
    rubro !== "all" ||
    responsable !== "all" ||
    seguimiento !== "all" ||
    showArchived;

  function clearFilters() {
    setQuery("");
    if (inputRef.current) inputRef.current.value = "";
    setStage("all");
    setPriority("all");
    setPais("all");
    setZona("all");
    setRubro("all");
    setResponsable("all");
    setSeguimiento("all");
    setShowArchived(false);
    setOffset(0);
    setSelectedIds(new Set());
    setSelectAllFiltered(false);
  }

  function clearSelection() {
    setSelectedIds(new Set());
    setSelectAllFiltered(false);
  }

  function currentFiltersPayload() {
    return {
      ...(query.trim() ? { q: query.trim() } : {}),
      ...(stage !== "all" ? { stage } : {}),
      ...(priority !== "all" ? { priority } : {}),
      ...(pais !== "all" ? { pais } : {}),
      ...(zona !== "all" ? { zona } : {}),
      ...(rubro !== "all" ? { rubro } : {}),
      ...(responsable !== "all" ? { responsable } : {}),
      ...(seguimiento !== "all" ? { seguimiento } : {}),
      ...(showArchived ? { archived: true } : {}),
    };
  }

  function toggleOne(id: string) {
    setBulkFeedback(null);
    if (selectAllFiltered) {
      setSelectAllFiltered(false);
      const next = new Set(contacts.map((c) => c.id));
      next.delete(id);
      setSelectedIds(next);
      return;
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function togglePage() {
    setBulkFeedback(null);
    if (selectAllFiltered) {
      clearSelection();
      return;
    }
    const allPageSelected =
      contacts.length > 0 && contacts.every((c) => selectedIds.has(c.id));
    if (allPageSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const c of contacts) next.delete(c.id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const c of contacts) next.add(c.id);
        return next;
      });
    }
  }

  const [contactRequests] = useState(createContactRequestGate);
  const refetch = useCallback(async () => {
    const isCurrent = contactRequests.start();
    const params = new URLSearchParams();
    params.set("limit", String(PAGE_SIZE));
    params.set("offset", String(offset));
    if (query.trim()) params.set("q", query.trim());
    if (stage !== "all") params.set("stage", stage);
    if (priority !== "all") params.set("priority", priority);
    if (pais !== "all") params.set("pais", pais);
    if (zona !== "all") params.set("zona", zona);
    if (rubro !== "all") params.set("rubro", rubro);
    if (responsable !== "all") params.set("responsable", responsable);
    if (seguimiento !== "all") params.set("seguimiento", seguimiento);
    if (showArchived) params.set("archived", "true");
    const res = await fetch(`/api/contacts?${params}`).catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as {
      contacts: ContactDto[];
      total?: number;
      facets?: CommercialFacets;
    };
    if (!isCurrent()) return;
    setTotal(data.total ?? data.contacts.length);
    if (data.facets) setFacets(data.facets);
    // A quién llamar primero: alta arriba, sin prioridad al final. El orden lo
    // decide esta lista, no el servidor, porque es una preferencia de trabajo y
    // no un dato del contacto.
    setContacts(
      [...data.contacts].sort(
        (a, b) => priorityRank(a.priority ?? null) - priorityRank(b.priority ?? null)
      )
    );
  }, [
    offset,
    query,
    stage,
    priority,
    pais,
    zona,
    rubro,
    responsable,
    seguimiento,
    showArchived,
    contactRequests,
  ]);

  useLayoutEffect(() => {
    const t = setTimeout(() => void refetch(), 250);
    return () => {
      clearTimeout(t);
      contactRequests.invalidate();
    };
  }, [contactRequests, refetch]);

  async function patch(id: string, body: Record<string, unknown>) {
    await fetch(`/api/contacts/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    void refetch();
  }

  async function runBulkArchive(archive: boolean) {
    setBulkBusy(true);
    setBulkFeedback(null);
    const res = await fetch("/api/contacts/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: archive ? "archive" : "unarchive",
        ...(selectAllFiltered
          ? { selectAllFiltered: true, filters: currentFiltersPayload() }
          : { ids: [...selectedIds] }),
      }),
    }).catch(() => null);
    setBulkBusy(false);
    const data = (await res?.json().catch(() => null)) as
      | { affected?: number }
      | null;
    if (!res?.ok || !data) {
      setBulkFeedback("No se pudo completar la acción masiva.");
      return;
    }
    setBulkFeedback(
      `${data.affected ?? 0} ${archive ? "archivados" : "desarchivados"}.`
    );
    clearSelection();
    void refetch();
  }

  async function openBulkDeletePreview() {
    setBulkBusy(true);
    setBulkFeedback(null);
    const res = await fetch("/api/contacts/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "preview_delete",
        ...(selectAllFiltered
          ? { selectAllFiltered: true, filters: currentFiltersPayload() }
          : { ids: [...selectedIds] }),
      }),
    }).catch(() => null);
    setBulkBusy(false);
    const data = (await res?.json().catch(() => null)) as
      | {
          totalSelected?: number;
          deletableCount?: number;
          protectedCount?: number;
        }
      | null;
    if (!res?.ok || !data) {
      setBulkFeedback("No se pudo verificar la eliminación masiva.");
      return;
    }
    setDeletePreview({
      totalSelected: data.totalSelected ?? 0,
      deletableCount: data.deletableCount ?? 0,
      protectedCount: data.protectedCount ?? 0,
    });
  }

  async function confirmBulkDelete(confirmCount: number) {
    setBulkBusy(true);
    const res = await fetch("/api/contacts/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "delete",
        confirmCount,
        ...(selectAllFiltered
          ? { selectAllFiltered: true, filters: currentFiltersPayload() }
          : { ids: [...selectedIds] }),
      }),
    }).catch(() => null);
    setBulkBusy(false);
    const data = (await res?.json().catch(() => null)) as
      | { deleted?: number; protectedSkipped?: number }
      | null;
    setDeletePreview(null);
    if (!res?.ok || !data) {
      setBulkFeedback("No se pudo completar la eliminación masiva.");
      return;
    }
    const del = data.deleted ?? 0;
    const prot = data.protectedSkipped ?? 0;
    setBulkFeedback(
      prot > 0
        ? `Eliminados: ${del}. Protegidos (conversación o historial): ${prot}.`
        : `Eliminados: ${del}.`
    );
    clearSelection();
    setOffset(0);
    void refetch();
  }

  const pageAllSelected =
    contacts.length > 0 &&
    (selectAllFiltered || contacts.every((c) => selectedIds.has(c.id)));
  const selectedCount = selectAllFiltered ? total : selectedIds.size;

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:gap-4 sm:px-6 sm:py-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[17px] font-bold tracking-tight">Contactos</h2>
          <Button size="sm" onClick={() => setCreando(true)}>
            <UserPlus className="mr-1.5 h-4 w-4" strokeWidth={1.8} />
            Nuevo contacto
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setImportando(true)}>
            <Upload className="mr-1.5 h-4 w-4" strokeWidth={1.8} />
            Importar
          </Button>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:gap-2.5">
          <div className="relative w-full sm:w-auto">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              ref={inputRef}
              placeholder="Buscar nombre, empresa o teléfono…"
              aria-label="Buscar contacto"
              defaultValue=""
              onChange={(e) => {
                setOffset(0);
                setQuery(e.target.value);
              }}
              className="w-full pl-8 sm:w-64"
            />
          </div>
          {stages.length > 0 && (
            <select
              value={stage}
              onChange={(e) => {
                setOffset(0);
                setStage(e.target.value);
              }}
              aria-label="Filtrar por etapa del embudo"
              className="h-9 rounded-md border border-input bg-card px-2 text-xs"
            >
              <option value="all">Toda etapa</option>
              {stages.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
          <select
            value={priority}
            onChange={(e) => {
              setOffset(0);
              setPriority(e.target.value);
            }}
            aria-label="Filtrar por prioridad"
            className="h-9 rounded-md border border-input bg-card px-2 text-xs"
          >
            <option value="all">Toda prioridad</option>
            <option value="alta">Alta</option>
            <option value="media">Media</option>
            <option value="baja">Baja</option>
            <option value="sin_prioridad">Sin prioridad</option>
          </select>
          <select
            value={pais}
            onChange={(e) => {
              setOffset(0);
              setPais(e.target.value);
            }}
            aria-label="Filtrar por país"
            className="h-9 rounded-md border border-input bg-card px-2 text-xs"
          >
            <option value="all">Todo país</option>
            {facets.paises.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select
            value={zona}
            onChange={(e) => {
              setOffset(0);
              setZona(e.target.value);
            }}
            aria-label="Filtrar por zona"
            className="h-9 rounded-md border border-input bg-card px-2 text-xs"
          >
            <option value="all">Toda zona</option>
            {facets.zonas.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          <select
            value={rubro}
            onChange={(e) => {
              setOffset(0);
              setRubro(e.target.value);
            }}
            aria-label="Filtrar por rubro"
            className="h-9 rounded-md border border-input bg-card px-2 text-xs"
          >
            <option value="all">Todo rubro</option>
            {facets.rubros.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <select
            value={responsable}
            onChange={(e) => {
              setOffset(0);
              setResponsable(e.target.value);
            }}
            aria-label="Filtrar por responsable"
            className="h-9 rounded-md border border-input bg-card px-2 text-xs"
          >
            <option value="all">Todo responsable</option>
            {facets.responsables.map((resp) => (
              <option key={resp} value={resp}>
                {resp}
              </option>
            ))}
          </select>
          <select
            value={seguimiento}
            onChange={(e) => {
              setOffset(0);
              setSeguimiento(e.target.value);
            }}
            aria-label="Filtrar por próximo seguimiento"
            className="h-9 rounded-md border border-input bg-card px-2 text-xs"
          >
            <option value="all">Todo seguimiento</option>
            <option value="vencidos">Seguimiento vencido</option>
            <option value="hoy">Seguimiento hoy</option>
            <option value="proximos_7">Próximos 7 días</option>
            <option value="sin_fecha">Sin fecha</option>
          </select>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => {
                setOffset(0);
                setShowArchived(e.target.checked);
              }}
              className="accent-primary"
            />
            Ver archivados
          </label>
          {hasActiveFilters && (
            <Button size="sm" variant="ghost" onClick={clearFilters}>
              Limpiar
            </Button>
          )}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        {contacts.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={pageAllSelected}
                  onChange={togglePage}
                  aria-label="Seleccionar página actual"
                  className="accent-primary"
                />
                Seleccionar página
              </label>
              {selectedCount > 0 && (
                <span className="text-muted-foreground">
                  <strong>{selectedCount}</strong>{" "}
                  {selectedCount === 1 ? "seleccionado" : "seleccionados"}
                </span>
              )}
              {!selectAllFiltered &&
                selectedIds.size > 0 &&
                total > contacts.length && (
                  <button
                    type="button"
                    onClick={() => setSelectAllFiltered(true)}
                    className="font-medium text-brand hover:underline"
                  >
                    Seleccionar los {total} resultados filtrados
                  </button>
                )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {bulkFeedback && (
                <span className="text-muted-foreground">{bulkFeedback}</span>
              )}
              {selectedCount > 0 && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={bulkBusy}
                    onClick={() => void runBulkArchive(!showArchived)}
                  >
                    {showArchived ? (
                      <ArchiveRestore className="mr-1.5 h-3.5 w-3.5" />
                    ) : (
                      <Archive className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    {showArchived ? "Desarchivar" : "Archivar"}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={bulkBusy}
                    onClick={() => void openBulkDeletePreview()}
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    Eliminar
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={bulkBusy}
                    onClick={clearSelection}
                  >
                    Limpiar selección
                  </Button>
                </>
              )}
            </div>
          </div>
        )}

        {contacts.length === 0 ? (
          hasActiveFilters ? (
            <EmptyState
              icon={Search}
              className="h-full"
              title="Sin resultados"
              description="Ningún contacto coincide con los filtros combinados actuales."
            />
          ) : (
            <EmptyState
              icon={Users}
              className="h-full"
              title="Sin contactos"
              description="Cada persona que escriba a tu WhatsApp quedará registrada aquí automáticamente."
            />
          )
        ) : (
          <ul className="space-y-2">
            {contacts.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card px-3 py-3 sm:flex-nowrap sm:gap-x-4 sm:px-4"
              >
                <input
                  type="checkbox"
                  checked={selectAllFiltered || selectedIds.has(c.id)}
                  onChange={() => toggleOne(c.id)}
                  aria-label={`Seleccionar a ${c.name}`}
                  className="h-4 w-4 shrink-0 accent-primary"
                />
                <ContactAvatar name={c.name} seed={c.id} />
                {/* El 60% mínimo es lo que empuja los botones a su propio
                    renglón en el teléfono en vez de exprimir el nombre. */}
                <div className="min-w-[60%] flex-1 sm:min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">
                      {c.name}
                    </span>
                    {c.priority && <PriorityBadge value={c.priority} />}
                    {c.stageName && (
                      <Badge variant="outline">{c.stageName}</Badge>
                    )}
                    {c.archivedAt && (
                      <Badge variant="secondary">Archivado</Badge>
                    )}
                    {c.aiPaused && (
                      <Badge
                        variant="warning"
                        title="El agente no le responde a este contacto: lo atiendes tú"
                      >
                        <BotOff className="mr-1 h-3 w-3" strokeWidth={1.8} />
                        Sin agente
                      </Badge>
                    )}
                    {/* Solo la fuente que alguien capturó: presentar una
                        deducción como dato la volvería un número inventado en
                        cuanto se cuente por fuente. */}
                    {c.source?.source === "capturada" && (
                      <Badge variant="secondary">
                        {SOURCE_LABELS[c.source.value]}
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {formatPhone(c.phone)}
                    {fichaText(c.ficha, "empresa")
                      ? ` · ${fichaText(c.ficha, "empresa")}`
                      : ""}
                    {fichaText(c.ficha, "pais") || fichaText(c.ficha, "zona")
                      ? ` · ${[fichaText(c.ficha, "pais"), fichaText(c.ficha, "zona")].filter(Boolean).join(" / ")}`
                      : ""}
                    {fichaText(c.ficha, "rubro")
                      ? ` · ${fichaText(c.ficha, "rubro")}`
                      : ""}
                    {fichaText(c.ficha, "responsable")
                      ? ` · Resp: ${fichaText(c.ficha, "responsable")}`
                      : ""}
                    {fichaText(c.ficha, "proximo_seguimiento")
                      ? ` · Seg: ${fichaText(c.ficha, "proximo_seguimiento")}`
                      : ""}
                    {c.notes ? ` · ${c.notes.slice(0, 60)}` : ""}
                  </p>
                  {fichaText(c.ficha, "descripcion_empresa") && (
                    <p className="mt-0.5 truncate text-xs text-text-3">
                      {fichaText(c.ficha, "descripcion_empresa")}
                    </p>
                  )}
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditing(c)}
                  >
                    Editar
                  </Button>
                  {/* A quien nunca escribió hay que abrirle la conversación con
                      una plantilla: es regla de Meta, no del CRM. */}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Escribir primero"
                    title="Escribir primero (con plantilla)"
                    onClick={() => setEscribiendo(c)}
                  >
                    <Send className="h-4 w-4" />
                  </Button>
                  <Link href={`/inbox?contact=${c.id}`}>
                    <Button variant="ghost" size="icon" aria-label="Abrir conversación">
                      <MessageSquareText className="h-4 w-4" />
                    </Button>
                  </Link>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={c.archivedAt ? "Desarchivar" : "Archivar"}
                    onClick={() => void patch(c.id, { archived: !c.archivedAt })}
                  >
                    {c.archivedAt ? (
                      <ArchiveRestore className="h-4 w-4" />
                    ) : (
                      <Archive className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs text-muted-foreground sm:px-6">
        <span>
          {total === 0 ? (
            <>Mostrando 0 de <strong>0</strong></>
          ) : (
            <>
              Mostrando {offset + 1}–{Math.min(offset + contacts.length, total)} de{" "}
              <strong>{total}</strong>
            </>
          )}
        </span>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={offset === 0}
            onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
          >
            Anterior
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={offset + PAGE_SIZE >= total}
            onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
          >
            Siguiente
          </Button>
        </div>
      </footer>

      {deletePreview && (
        <BulkDeleteDialog
          preview={deletePreview}
          busy={bulkBusy}
          onCancel={() => setDeletePreview(null)}
          onConfirm={(count) => void confirmBulkDelete(count)}
        />
      )}

      {editing && (
        <EditDialog
          contact={editing}
          onClose={() => setEditing(null)}
          onSave={async (patchBody) => {
            await patch(editing.id, patchBody);
            setEditing(null);
          }}
          onSaveFicha={async (fichaPatch) => {
            await patch(editing.id, { ficha: fichaPatch });
            setEditing((prev) => {
              if (!prev) return null;
              const nextFicha = { ...(prev.ficha ?? {}) };
              for (const [k, v] of Object.entries(fichaPatch)) {
                if (v === null) delete nextFicha[k];
                else nextFicha[k] = v;
              }
              return { ...prev, ficha: nextFicha };
            });
          }}
        />
      )}

      {escribiendo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Escribir primero"
        >
          <div className="w-full max-w-md rounded-lg border bg-popover p-4 shadow-pop">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h3 className="font-semibold">
                Escribir a {escribiendo.name}
              </h3>
              <Button variant="ghost" size="sm" onClick={() => setEscribiendo(null)}>
                Cerrar
              </Button>
            </div>
            <StartConversation
              contactId={escribiendo.id}
              onStarted={() => {
                const contactId = escribiendo.id;
                setEscribiendo(null);
                // La Bandeja resuelve por CONTACTO (`?contact=`), no por
                // conversación: con `?conversation=` no seleccionaría nada.
                router.push(`/inbox?contact=${contactId}`);
              }}
            />
          </div>
        </div>
      )}

      {importando && (
        <ImportContactsDialog
          onClose={() => setImportando(false)}
          onImported={() => void refetch()}
        />
      )}

      {creando && (
        <NewContactDialog
          onClose={() => setCreando(false)}
          onCreated={() => {
            setCreando(false);
            void refetch();
          }}
          onOpenExisting={(contactId) => {
            setCreando(false);
            router.push(`/inbox?contact=${contactId}`);
          }}
        />
      )}
    </div>
  );
}

function BulkDeleteDialog({
  preview,
  busy,
  onCancel,
  onConfirm,
}: {
  preview: {
    totalSelected: number;
    deletableCount: number;
    protectedCount: number;
  };
  busy: boolean;
  onCancel: () => void;
  onConfirm: (confirmCount: number) => void;
}) {
  const [confirmed, setConfirmed] = useState(false);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Confirmar eliminación masiva"
        className="w-full max-w-md rounded-lg border bg-popover p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="mb-2 font-semibold text-foreground">
          Confirmar eliminación masiva
        </h3>
        <div className="space-y-2 text-sm text-text-2">
          <p>
            Contactos seleccionados: <strong>{preview.totalSelected}</strong>.
          </p>
          <p>
            Se eliminarán permanentemente:{" "}
            <strong>{preview.deletableCount}</strong>.
          </p>
          {preview.protectedCount > 0 && (
            <p className="rounded-md border border-warning-soft bg-warning-tint px-3 py-2 text-xs text-warning-text">
              <strong>{preview.protectedCount}</strong>{" "}
              {preview.protectedCount === 1
                ? "contacto tiene"
                : "contactos tienen"}{" "}
              conversaciones o historial comercial y quedarán{" "}
              <strong>protegidos</strong> (no se eliminarán; puedes
              archivarlos).
            </p>
          )}
        </div>

        {preview.deletableCount > 0 && (
          <label className="mt-4 flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 accent-primary"
            />
            <span>
              Confirmo eliminar permanentemente{" "}
              <strong>{preview.deletableCount}</strong>{" "}
              {preview.deletableCount === 1 ? "contacto" : "contactos"}.
            </span>
          </label>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Cancelar
          </Button>
          {preview.deletableCount > 0 && (
            <Button
              variant="destructive"
              disabled={!confirmed || busy}
              onClick={() => onConfirm(preview.deletableCount)}
            >
              {busy
                ? "Eliminando…"
                : `Eliminar ${preview.deletableCount}`}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function EditDialog({
  contact,
  onClose,
  onSave,
  onSaveFicha,
}: {
  contact: ContactDto;
  onClose: () => void;
  onSave: (patch: {
    name: string;
    notes: string;
    aiPaused?: boolean;
    ficha?: Record<string, FichaValue | null>;
  }) => Promise<void>;
  onSaveFicha: (fichaPatch: Record<string, FichaValue | null>) => Promise<void>;
}) {
  const [name, setName] = useState(contact.name);
  const [notes, setNotes] = useState(contact.notes ?? "");
  const [descripcionEmpresa, setDescripcionEmpresa] = useState(
    fichaText(contact.ficha, "descripcion_empresa")
  );
  const [aiPaused, setAiPaused] = useState(contact.aiPaused ?? false);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-overlay p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-lg border bg-popover p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="mb-4 font-semibold">Editar contacto</h3>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-sm font-medium" htmlFor="edit-name">
              Nombre
            </label>
            <Input
              id="edit-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium" htmlFor="edit-company-desc">
              Descripción de la empresa
            </label>
            <Textarea
              id="edit-company-desc"
              rows={2}
              maxLength={500}
              placeholder="Actividad principal, tamaño o contexto de la empresa…"
              value={descripcionEmpresa}
              onChange={(e) => setDescripcionEmpresa(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium" htmlFor="edit-notes">
              Notas
            </label>
            <Textarea
              id="edit-notes"
              rows={4}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          {/* 027 */}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={aiPaused}
              onChange={(e) => setAiPaused(e.target.checked)}
              className="mt-0.5 accent-primary"
            />
            <span>
              El agente no le responde
              <span className="block text-[11px] text-text-3">
                Sus mensajes llegan a la Bandeja y los atiendes tú.
              </span>
            </span>
          </label>
          <div className="rounded-md border">
            <FichaPanel ficha={contact.ficha ?? {}} onSave={onSaveFicha} />
          </div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            disabled={!name.trim()}
            onClick={() => {
              const prevDesc = fichaText(contact.ficha, "descripcion_empresa");
              const nextDesc = descripcionEmpresa.trim();
              void onSave({
                name: name.trim(),
                notes,
                // Solo si cambió: mandarlo siempre reescribiría el interruptor
                // de la Bandeja cada vez que alguien corrige un nombre.
                ...(aiPaused !== (contact.aiPaused ?? false) ? { aiPaused } : {}),
                ...(nextDesc !== prevDesc
                  ? { ficha: { descripcion_empresa: nextDesc || null } }
                  : {}),
              });
            }}
          >
            Guardar
          </Button>
        </div>
      </div>
    </div>
  );
}
