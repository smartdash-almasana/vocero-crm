import { describe, expect, it } from "vitest";
import {
  detectColumns,
  normalizeImportDate,
  normalizeImportPhone,
  normalizeImportPriority,
  parseCsv,
  prepareImport,
  readCommercialImportFile,
  readImportFile,
} from "@/lib/contact-import";

describe("parseCsv", () => {
  it("respeta comillas, comas dentro de un campo y BOM", () => {
    const rows = parseCsv('﻿nombre,telefono\r\n"Pérez, Ana",5215512345678\r\n');
    expect(rows).toEqual([
      ["nombre", "telefono"],
      ["Pérez, Ana", "5215512345678"],
    ]);
  });

  it("detecta el punto y coma de Excel en español", () => {
    expect(parseCsv("nombre;telefono\nAna;573001234567")).toEqual([
      ["nombre", "telefono"],
      ["Ana", "573001234567"],
    ]);
  });

  it("descarta renglones vacíos", () => {
    expect(parseCsv("nombre,telefono\n\n,\nAna,573001234567\n")).toHaveLength(2);
  });
});

describe("detectColumns", () => {
  it("encuentra nombre, apellido y teléfono sin importar acentos ni mayúsculas", () => {
    expect(detectColumns(["Nombre", "Apellido", "Email", "Teléfono"])).toEqual({
      name: 0,
      surname: 1,
      phone: 3,
    });
  });

  it("sin columna de teléfono no adivina", () => {
    expect(detectColumns(["nombre", "monto"])).toBeNull();
  });
});

describe("normalizeImportPhone", () => {
  it("normaliza el 521 de México igual que la ingesta", () => {
    expect(normalizeImportPhone("+52 1 55 1234 5678")).toEqual({
      ok: true,
      phone: "525512345678",
    });
  });

  it("rechaza un número local: sin código de país nunca casaría con quien escriba", () => {
    expect(normalizeImportPhone("55 1234 5678")).toEqual({
      ok: false,
      reason: "sin_codigo_pais",
    });
  });

  it("distingue vacío de inválido", () => {
    expect(normalizeImportPhone("")).toEqual({ ok: false, reason: "sin_telefono" });
    expect(normalizeImportPhone("1234567890123456")).toEqual({
      ok: false,
      reason: "telefono_invalido",
    });
  });
});

describe("prepareImport", () => {
  it("quita repetidos aunque vengan escritos distinto", () => {
    const { valid, problems } = prepareImport([
      { name: "Ana", phone: "5215512345678" },
      { name: "Ana otra vez", phone: "+52 55 1234 5678" },
    ]);
    expect(valid).toEqual([{ name: "Ana", phone: "525512345678" }]);
    expect(problems).toEqual([{ line: 3, name: "Ana otra vez", reason: "repetido" }]);
  });

  it("sin nombre usa el teléfono, como la ingesta", () => {
    expect(prepareImport([{ name: "  ", phone: "573001234567" }]).valid).toEqual([
      { name: "573001234567", phone: "573001234567" },
    ]);
  });
});

describe("readImportFile", () => {
  it("une nombre y apellido y reporta lo que se queda fuera con su renglón", () => {
    const read = readImportFile(
      "nombre,apellido,email,telefono,pais\nAna,Pérez,a@x.com,573001234567,CO\nLuis,Ruiz,l@x.com,,MX\n"
    );
    expect(read).toEqual({
      ok: true,
      total: 2,
      valid: [{ name: "Ana Pérez", phone: "573001234567" }],
      problems: [{ line: 3, name: "Luis Ruiz", reason: "sin_telefono" }],
    });
  });

  it("explica qué columnas faltan en vez de importar basura", () => {
    const read = readImportFile("a,b\n1,2\n");
    expect(read.ok).toBe(false);
  });
});

describe("readCommercialImportFile (segmentación comercial sintética)", () => {
  it("extrae los 10 campos comerciales y valida fechas, prioridades y etapas", () => {
    const csv = [
      "nombre,telefono,empresa,pais,zona,rubro,prioridad,responsable,etapa,proximo_seguimiento,proxima_accion,notas",
      "Ana Pérez,+54 9 11 5555 0001,Textil Sur,AR,AMBA,Textil,ALTA,Javier,Prospecto,2026-12-15,Llamar para demo,Contacto inicial",
      "Luis Gómez,+598 99 123 456,Distribuidora Este,UY,Montevideo,Distribuidora,media,Pablo,Contactado,20/12/2026,Enviar propuesta,Interesado",
    ].join("\n");

    const res = readCommercialImportFile(csv, {
      validStages: ["Prospecto", "Contactado", "Calificado"],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.total).toBe(2);
    expect(res.problems).toEqual([]);
    expect(res.valid).toEqual([
      {
        line: 2,
        name: "Ana Pérez",
        phone: "5491155550001",
        empresa: "Textil Sur",
        pais: "AR",
        zona: "AMBA",
        rubro: "Textil",
        prioridad: "alta",
        responsable: "Javier",
        etapa: "Prospecto",
        proximoSeguimiento: "2026-12-15",
        proximaAccion: "Llamar para demo",
        notas: "Contacto inicial",
      },
      {
        line: 3,
        name: "Luis Gómez",
        phone: "59899123456",
        empresa: "Distribuidora Este",
        pais: "UY",
        zona: "Montevideo",
        rubro: "Distribuidora",
        prioridad: "media",
        responsable: "Pablo",
        etapa: "Contactado",
        proximoSeguimiento: "2026-12-20",
        proximaAccion: "Enviar propuesta",
        notas: "Interesado",
      },
    ]);
  });

  it("rechaza fechas inválidas, prioridades inválidas, etapas inexistentes y teléfonos duplicados", () => {
    const csv = [
      "nombre,telefono,prioridad,etapa,proximo_seguimiento",
      "Ok,5491155550001,alta,Prospecto,2026-12-15",
      "Dup,5491155550001,alta,Prospecto,2026-12-15",
      "BadPrio,5491155550002,urgente,Prospecto,2026-12-15",
      "BadDate,5491155550003,baja,Prospecto,2026-02-30",
      "BadStage,5491155550004,media,EtapaFantasma,2026-12-15",
    ].join("\n");

    const res = readCommercialImportFile(csv, {
      validStages: ["Prospecto"],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.valid).toHaveLength(1);
    expect(res.problems).toEqual([
      { line: 3, name: "Dup", reason: "repetido" },
      { line: 4, name: "BadPrio", reason: "prioridad_invalida" },
      { line: 5, name: "BadDate", reason: "fecha_invalida" },
      { line: 6, name: "BadStage", reason: "etapa_invalida" },
    ]);
  });

  it("valida normalizadores de fecha y prioridad", () => {
    expect(normalizeImportPriority("Baja")).toEqual({ ok: true, value: "baja" });
    expect(normalizeImportPriority("urgente")).toEqual({ ok: false });
    expect(normalizeImportDate("15/12/2026")).toEqual({ ok: true, value: "2026-12-15" });
    expect(normalizeImportDate("mañana")).toEqual({ ok: false });
  });
});
