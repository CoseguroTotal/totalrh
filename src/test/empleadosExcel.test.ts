import { describe, expect, it } from "vitest";
import { filasDeMatriz } from "@/lib/excel";
import { analizarEmpleados, leerFecha, leerImporte, plantillaEmpleados, type EmpleadoImp } from "@/lib/empleadosExcel";

const EMPRESAS = [{ id: "e1", nombre: "Textil Norte SRL" }, { id: "e2", nombre: "Textil Sur" }];
const SUCURSALES = [
  { id: "s1", nombre: "Casa central", empresa_id: "e1" }, { id: "s2", nombre: "Depósito", empresa_id: "e1" }, { id: "s3", nombre: "Casa central", empresa_id: "e2" },
];
const ANA: EmpleadoImp = {
  id: "a", estado: "Activo", legajo: "001", apellido: "Pérez", nombre: "Ana", dni: "30.123.456", cuil: "27-30123456-0", fecha_ingreso: "2022-03-15", puesto: "Vendedora",
  empresa_id: "e1", sucursal_id: "s1", categoria: null, email: "Ana@x.com", telefono: null, fecha_nacimiento: null, sueldo_basico: 950000, codigo_asistencia: "7",
};
const EVA: EmpleadoImp = { ...ANA, id: "v", legajo: "9", apellido: "Ruiz", nombre: "Eva", dni: "20111222", estado: "Baja", codigo_asistencia: null };
const ENC = ["Legajo *", "Apellido *", "Nombre *", "DNI *", "CUIL *", "Fecha de ingreso *", "Puesto *", "Empresa *", "Sucursal *", "Email", "Teléfono", "Sueldo básico", "Código de asistencia"];
// 20-40123456-? con dígito verificador correcto
const LUIS = ["2", "Gómez", "Luis", 40123456, "20-40123456-0", "01/02/2024", "Cortador", "textil norte srl", "DEPOSITO", "", "", "", ""];
const analizar = (filas: unknown[][], ctx = {}) =>
  analizarEmpleados(filasDeMatriz([ENC, ...filas], "Legajo"), { empleados: [ANA, EVA], empresas: EMPRESAS, sucursales: SUCURSALES, hoy: "2026-12-14", ...ctx });
const con = (cambios: Record<number, unknown>) => LUIS.map((v, i) => (i in cambios ? cambios[i] : v));

describe("importar empleados desde Excel", () => {
  it("lee fechas de Excel y escritas a mano", () => {
    expect(leerFecha(44635)).toBe("2022-03-15");
    for (const t of ["15/03/2022", "15-3-2022", "2022-03-15"]) expect(leerFecha(t)).toBe("2022-03-15");
    expect(leerFecha("")).toBeNull();
    for (const t of ["31/02/2022", "15/03/22", "marzo", 12]) expect(leerFecha(t)).toBeUndefined();
  });

  it("lee importes con formato argentino", () => {
    expect(leerImporte("$ 1.250.000,50")).toBe(1250000.5);
    expect(leerImporte("950000")).toBe(950000);
    expect(leerImporte(950000.25)).toBe(950000.25);
    expect(leerImporte("")).toBeNull();
    for (const t of ["mucho", "1,250,000", -5]) expect(leerImporte(t)).toBeUndefined();
  });

  it("arma un empleado nuevo con la empresa y la sucursal por nombre", () => {
    const [f] = analizar([LUIS]);
    expect(f).toMatchObject({ tipo: "nuevo", titulo: "Gómez, Luis · 2", avisos: [] });
    expect(f.datos).toEqual({
      legajo: "2", apellido: "Gómez", nombre: "Luis", dni: "40123456", cuil: "20401234560", fecha_ingreso: "2024-02-01", puesto: "Cortador", empresa_id: "e1", sucursal_id: "s2",
    });
  });

  it("muestra sólo lo que cambia y no borra con celdas vacías", () => {
    const [f] = analizar([["001", "", "", "", "", "", "Encargada", "", "", "", "387 1234567", "", ""]]);
    expect(f.tipo).toBe("cambia");
    expect(f.detalle).toEqual(["Puesto: Vendedora → Encargada", "Teléfono: vacío → 387 1234567"]);
    expect(f.datos).not.toHaveProperty("email");
  });

  it("reconoce a la persona por el DNI o por el legajo sin ceros", () => {
    expect(analizar([["15", "", "", "30123456"]])[0].detalle).toEqual(["Legajo: 001 → 15"]);
    expect(analizar([["1", "", "", "30123456"]])[0]).toMatchObject({ tipo: "igual", datos: { legajo: "001" } });
    // el legajo 1 con otro DNI es otra persona, no el 001
    expect(analizar([con({ 0: "1" })])[0].tipo).toBe("nuevo");
  });

  it("no pisa a otra persona ni duplica a alguien dado de baja", () => {
    expect(analizar([con({ 0: "001" })])[0].detalle[0]).toMatch(/ya es de Pérez, Ana, con otro DNI/);
    expect(analizar([con({ 3: "20111222" })])[0].detalle[0]).toMatch(/legajo 9, dado de baja/);
    expect(analizar([con({ 12: "7" })])[0].detalle[0]).toMatch(/ya lo usa Pérez, Ana/);
  });

  it("explica cada error", () => {
    const motivo = (c: Record<number, unknown>) => analizar([con(c)])[0].detalle.join(" / ");
    expect(motivo({ 4: "20-40123456-1" })).toMatch(/CUIL no es válido/);
    expect(motivo({ 4: "x" })).toMatch(/CUIL no es válido/);
    expect(motivo({ 3: "123" })).toMatch(/7 u 8 números/);
    expect(motivo({ 5: "32/01/2024" })).toMatch(/no se entiende/);
    expect(motivo({ 5: "01/02/2204" })).toMatch(/revisá el año/);
    expect(motivo({ 7: "Otra SA" })).toMatch(/No existe la empresa "Otra SA"/);
    expect(motivo({ 8: "Anexo" })).toMatch(/No existe la sucursal "Anexo" en Textil Norte SRL/);
    expect(motivo({ 9: "luis@" })).toMatch(/email/);
    expect(motivo({ 1: "", 6: "" })).toBe("Falta completar: Apellido, Puesto");
  });

  it("avisa, sin frenar, si el CUIL no corresponde al DNI", () => {
    expect(analizar([con({ 3: "40123457" })])[0]).toMatchObject({ tipo: "nuevo", avisos: [expect.stringMatching(/no corresponde/)] });
  });

  it("marca los repetidos dentro de la planilla", () => {
    const r = analizar([LUIS, con({ 0: "3" })]);
    expect(r.map((f) => f.tipo)).toEqual(["nuevo", "error"]);
    expect(r[1].detalle[0]).toMatch(/fila 2/);
  });

  it("con una sola empresa y sucursal no hace falta escribirlas; con varias, sí", () => {
    const sin = con({ 7: "", 8: "" });
    expect(analizar([sin], { empresas: [EMPRESAS[0]], sucursales: [SUCURSALES[0]] })[0].datos).toMatchObject({ empresa_id: "e1", sucursal_id: "s1" });
    expect(analizar([sin])[0].detalle[0]).toBe("Falta completar: Empresa, Sucursal");
    expect(analizar([con({ 7: "", 8: "Depósito" })])[0].datos).toMatchObject({ empresa_id: "e1", sucursal_id: "s2" });
  });

  it("no acepta cambiar de empresa sin decir la sucursal, salvo que haya una sola", () => {
    const mover = (e: string) => analizar([["001", "", "", "", "", "", "", e]])[0];
    expect(mover("Textil Sur")).toMatchObject({ tipo: "cambia", datos: { empresa_id: "e2", sucursal_id: "s3" } });
    const dos = { sucursales: [...SUCURSALES, { id: "s4", nombre: "Planta", empresa_id: "e2" }] };
    expect(analizar([["001", "", "", "", "", "", "", "Textil Sur"]], dos)[0].detalle[0]).toMatch(/Falta la sucursal/);
  });

  it("la planilla con los empleados actuales, sin tocar, no cambia nada (aunque el CUIL viejo esté mal)", () => {
    const [hoja, lista] = plantillaEmpleados(EMPRESAS, SUCURSALES, [ANA, EVA]);
    expect(hoja.filas).toHaveLength(2);
    expect(lista.filas).toContainEqual(["Textil Norte SRL", "Depósito"]);
    const filas = filasDeMatriz(hoja.filas, "Legajo");
    const r = analizarEmpleados(filas, { empleados: [{ ...ANA, cuil: "20-00000000-0" }, EVA], empresas: EMPRESAS, sucursales: SUCURSALES });
    expect(analizarEmpleados(filas, { empleados: [ANA, EVA], empresas: EMPRESAS, sucursales: SUCURSALES })[0]).toMatchObject({ tipo: "igual", detalle: [] });
    expect(r).toHaveLength(1);
  });
});
