import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cuitEmpresaValido, DIAS_PRUEBA, emailCodigo, emailBienvenida, LIMITES, MAX_INTENTOS_CODIGO, nombrePersonaValido, pareceBot,
  problemaPasswordAlta, validarAltaEmpresa,
} from "../../supabase/functions/_shared/alta-empresa-rules";
import { borrarAlta, guardarAlta, leerAlta } from "@/lib/altaEmpresa";

const DATOS = { empresa: "Textil Norte SRL", cuit: "30-71234567-1", nombre: "Ana Pérez", email: "Ana@Norte.com.ar", telefono: "", terminos: true };

describe("reglas del alta de empresa", () => {
  it("valida el CUIT con su dígito verificador", () => {
    expect(cuitEmpresaValido("30-71234567-1")).toBe(true);
    expect(cuitEmpresaValido("30-71234567-2")).toBe(false);
    expect(cuitEmpresaValido("11111111111")).toBe(false);
    expect(cuitEmpresaValido("")).toBe(false);
  });

  it("marca cada dato que falta y acepta el teléfono vacío", () => {
    expect(validarAltaEmpresa(DATOS)).toEqual({});
    expect(Object.keys(validarAltaEmpresa({}))).toEqual(["empresa", "cuit", "nombre", "email", "terminos"]);
    expect(validarAltaEmpresa({ ...DATOS, telefono: "123" })).toHaveProperty("telefono");
    expect(validarAltaEmpresa({ ...DATOS, terminos: "si" as unknown as boolean })).toHaveProperty("terminos");
  });

  it("no deja poner enlaces ni HTML en el nombre que va en el email", () => {
    expect(nombrePersonaValido("María José O'Connor-Díaz")).toBe(true);
    for (const n of ["Ganaste http://x.com", "evil.com", "<b>Ana</b>", "ana@x.com", "A"]) expect(nombrePersonaValido(n)).toBe(false);
    expect(emailBienvenida("Ana", "<img src=x>", "a@b.com", "1/1/2027", "https://x", "c@d").html).not.toContain("<img");
    expect(emailCodigo("Ana", "123456").html).toContain("123456");
  });

  it("limita el largo de la contraseña a lo que bcrypt usa", () => {
    expect(problemaPasswordAlta("corta1")).toMatch(/8/);
    expect(problemaPasswordAlta("a1".repeat(36))).toBeNull();
    expect(problemaPasswordAlta("a1".repeat(37))).toMatch(/larga/);
    expect(problemaPasswordAlta("añ1".repeat(20))).toMatch(/larga/);
  });

  it("detecta el campo trampa y el envío instantáneo", () => {
    expect(pareceBot("", 10)).toBe(false);
    expect(pareceBot("http://spam", 10)).toBe(true);
    expect(pareceBot("", 1)).toBe(true);
    expect(pareceBot(undefined, undefined)).toBe(true);
  });

  it("retoma el alta sólo mientras el código sirve", () => {
    const alta = { id: "x", empresa: "E", cuit: "1", nombre: "N", email: "e@e.com", telefono: "", pedidoAt: 1000 };
    guardarAlta(alta);
    expect(leerAlta(2000)).toEqual(alta);
    expect(leerAlta(1000 + 16 * 60_000)).toBeNull();
    borrarAlta();
    expect(leerAlta(2000)).toBeNull();
  });
});

// ── La edge function completa, con una base en memoria ──
type Fila = Record<string, unknown>;
const bd = vi.hoisted(() => ({
  tablas: {} as Record<string, Record<string, unknown>[]>, usuarios: [] as Record<string, unknown>[], emails: [] as Record<string, string>[],
  rpc: [] as [string, Record<string, unknown>][], debil: false, errorOrg: null as null | { code: string }, resendOk: true,
}));

vi.mock("https://esm.sh/@supabase/supabase-js@2", () => {
  class Consulta {
    filtros: ((f: Fila) => boolean)[] = [];
    accion = "select"; datos: Fila = {}; una = false;
    constructor(private tabla: string) { bd.tablas[tabla] ??= []; }
    select() { return this; }
    insert(d: Fila) { this.accion = "insert"; this.datos = d; return this; }
    update(d: Fila) { this.accion = "update"; this.datos = d; return this; }
    delete() { this.accion = "delete"; return this; }
    eq(c: string, v: unknown) { this.filtros.push((f) => f[c] === v); return this; }
    in(c: string, v: unknown[]) { this.filtros.push((f) => v.includes(f[c])); return this; }
    is(c: string, v: null) { this.filtros.push((f) => (f[c] ?? null) === v); return this; }
    gt(c: string, v: string) { this.filtros.push((f) => String(f[c]) > v); return this; }
    gte(c: string, v: string) { this.filtros.push((f) => String(f[c]) >= v); return this; }
    lt(c: string, v: string) { this.filtros.push((f) => String(f[c]) < v); return this; }
    order() { return this; }
    limit() { return this; }
    single() { this.una = true; return this; }
    maybeSingle() { this.una = true; return this; }
    then(ok: (r: unknown) => void) {
      const t = bd.tablas[this.tabla];
      let r: Fila[];
      if (this.accion === "insert") {
        r = [{ id: crypto.randomUUID(), created_at: new Date().toISOString(), intentos: 0, consumido_at: null, ...this.datos }];
        t.push(...r);
      } else {
        r = t.filter((f) => this.filtros.every((x) => x(f)));
        if (this.accion === "update") r.forEach((f) => Object.assign(f, this.datos));
        if (this.accion === "delete") bd.tablas[this.tabla] = t.filter((f) => !r.includes(f));
        r = r.map((f) => ({ ...f }));
      }
      ok({ data: this.una ? r[0] ?? null : r, count: r.length, error: null });
    }
  }
  return {
    createClient: () => ({
      from: (t: string) => new Consulta(t),
      rpc: async (n: string, a: Fila) => {
        bd.rpc.push([n, a]);
        if (n === "email_registrado") return { data: bd.usuarios.some((u) => u.email === a._email), error: null };
        return bd.errorOrg ? { data: null, error: bd.errorOrg } : { data: "org-nueva", error: null };
      },
      auth: { admin: {
        createUser: async (u: Fila) => {
          if (bd.debil) return { data: null, error: { code: "weak_password", message: "Password is weak" } };
          const user = { id: crypto.randomUUID(), ...u };
          bd.usuarios.push(user);
          return { data: { user }, error: null };
        },
        deleteUser: async (id: string) => { bd.usuarios = bd.usuarios.filter((u) => u.id !== id); return { error: null }; },
      } },
    }),
  };
});

let atender: (r: Request) => Promise<Response>;
const pedir = async (body: unknown, ip = "1.1.1.1") => {
  const r = await atender(new Request("http://x", { method: "POST", headers: { "x-forwarded-for": ip }, body: JSON.stringify(body) }));
  return { status: r.status, ...(await r.json()) } as { status: number; error?: string; errores?: Record<string, string>; alta_id: string; creada?: boolean; success?: boolean };
};
const solicitar = (datos = {}, ip?: string) => pedir({ action: "pedir", datos: { ...DATOS, ...datos }, sitio: "", segundos: 20 }, ip);
const ultimoCodigo = () => /es: (\d{6})/.exec(bd.emails.at(-1)!.text)![1];
const crear = (alta_id: string, codigo: string, password = "clave-segura-9", ip?: string) => pedir({ action: "crear", alta_id, codigo, password }, ip);
const otro = (codigo: string) => (codigo === "111111" ? "222222" : "111111");

describe("edge function alta-empresa", () => {
  beforeEach(async () => {
    Object.assign(bd, { tablas: {}, usuarios: [], emails: [], rpc: [], debil: false, errorOrg: null, resendOk: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("Deno", {
      env: { get: (k: string) => (k === "SUPABASE_URL" ? "https://dzplslzugrlwlrfjetjw.supabase.co" : "x") },
      serve: (f: typeof atender) => { atender = f; },
    });
    vi.stubGlobal("fetch", async (_: string, o: { body: string }) => { bd.emails.push(JSON.parse(o.body)); return new Response("{}", { status: bd.resendOk ? 200 : 500 }); });
    vi.resetModules();
    // Por variable: tsc no resuelve los imports por URL de las edge functions
    const ruta = "../../supabase/functions/alta-empresa/index.ts";
    await import(/* @vite-ignore */ ruta);
  });

  it("crea la cuenta y la organización en prueba con el código correcto", async () => {
    const p = await solicitar();
    expect(p.status).toBe(200);
    expect(bd.emails[0].to).toEqual(["ana@norte.com.ar"]);
    expect(JSON.stringify(bd.tablas.altas_empresa)).not.toContain(ultimoCodigo());
    const c = await crear(p.alta_id, ultimoCodigo());
    expect(c).toMatchObject({ status: 200, success: true });
    expect(bd.rpc.at(-1)).toEqual(["crear_organizacion", expect.objectContaining({
      _nombre: "Textil Norte SRL", _cuit: "30712345671", _origen: "registro", _dias_prueba: DIAS_PRUEBA, _admin: bd.usuarios[0].id,
    })]);
    expect(bd.tablas.altas_empresa[0].organizacion_id).toBe("org-nueva");
    expect(JSON.stringify(bd.tablas)).not.toContain("clave-segura-9");
  });

  it("no crea dos veces con el mismo código", async () => {
    const p = await solicitar();
    const codigo = ultimoCodigo();
    await crear(p.alta_id, codigo);
    expect(await crear(p.alta_id, codigo)).toMatchObject({ status: 409, creada: true });
    expect(bd.usuarios).toHaveLength(1);
  });

  it("corta después de varios códigos incorrectos, aunque el último sea el bueno", async () => {
    const p = await solicitar();
    const codigo = ultimoCodigo();
    for (let i = 0; i < MAX_INTENTOS_CODIGO; i++) expect((await crear(p.alta_id, otro(codigo))).status).toBe(400);
    const r = await crear(p.alta_id, codigo);
    expect(r.error).toMatch(/Demasiados intentos/);
    expect(bd.usuarios).toHaveLength(0);
  });

  it("los intentos simultáneos tampoco pasan el tope", async () => {
    const p = await solicitar();
    const codigo = ultimoCodigo();
    const r = await Promise.all(Array.from({ length: 20 }, (_, i) => crear(p.alta_id, otro(codigo), undefined, `9.9.9.${i}`)));
    expect(r.every((x) => x.status !== 200)).toBe(true);
    expect(bd.tablas.altas_empresa[0].intentos as number).toBeLessThanOrEqual(MAX_INTENTOS_CODIGO);
  });

  it("rechaza un código vencido", async () => {
    const p = await solicitar();
    bd.tablas.altas_empresa[0].expira_at = new Date(Date.now() - 1000).toISOString();
    expect((await crear(p.alta_id, ultimoCodigo())).error).toMatch(/venció/);
  });

  it("con una contraseña débil deja elegir otra sin pedir otro código", async () => {
    const p = await solicitar();
    const codigo = ultimoCodigo();
    bd.debil = true;
    for (let i = 0; i < MAX_INTENTOS_CODIGO + 1; i++) expect(await crear(p.alta_id, codigo)).toMatchObject({ status: 422, errores: { password: expect.any(String) } });
    bd.debil = false;
    expect((await crear(p.alta_id, codigo)).status).toBe(200);
  });

  it("si el email ya tiene cuenta responde igual y lo avisa por email, sin código", async () => {
    bd.usuarios.push({ id: "u", email: "ana@norte.com.ar" });
    const p = await solicitar();
    expect(p).toMatchObject({ status: 200, success: true, alta_id: expect.any(String) });
    expect(bd.emails[0].subject).toMatch(/Ya tenés una cuenta/);
    expect(bd.emails[0].text).not.toMatch(/\d{6}/);
    expect((await crear(p.alta_id, "123456")).error).toBe("El código no es correcto");
  });

  it("no permite otra prueba con un CUIT que ya está, ni antes ni después del código", async () => {
    bd.tablas.organizaciones = [{ id: "o", cuit: "30712345671" }];
    expect((await solicitar()).status).toBe(409);
    expect(bd.emails).toHaveLength(0);
    bd.tablas.organizaciones = [];
    const p = await solicitar();
    bd.errorOrg = { code: "23505" };
    expect((await crear(p.alta_id, ultimoCodigo())).error).toMatch(/Ya hay una cuenta con ese CUIT/);
    expect(bd.usuarios).toHaveLength(0); // la cuenta no queda huérfana
  });

  it("limita los códigos por email y por conexión, también si llegan juntos", async () => {
    const r = await Promise.all(Array.from({ length: 12 }, (_, i) => solicitar({}, `2.2.2.${i}`)));
    expect(r.filter((x) => x.status === 200).length).toBeLessThanOrEqual(LIMITES.email15min);
    bd.tablas.demo_intentos = [];
    const estados: number[] = [];
    for (let i = 0; i < LIMITES.ipHora + 1; i++) estados.push((await solicitar({ email: `p${i}@x.com` })).status);
    expect(estados).toEqual([...Array(LIMITES.ipHora).fill(200), 429]);
  });

  it("frena a los bots y los datos inválidos sin mandar emails", async () => {
    expect((await pedir({ action: "pedir", datos: DATOS, sitio: "x", segundos: 20 })).status).toBe(400);
    expect((await pedir({ action: "pedir", datos: DATOS, sitio: "", segundos: 0 })).status).toBe(400);
    expect((await solicitar({ cuit: "123" })).errores).toHaveProperty("cuit");
    expect((await pedir(null)).status).toBe(400);
    expect(bd.emails).toHaveLength(0);
  });

  it("avisa si el email no se pudo enviar", async () => {
    bd.resendOk = false;
    expect((await solicitar()).status).toBe(502);
  });
});
