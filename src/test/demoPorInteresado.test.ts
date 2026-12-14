// Demo por interesado (multiempresa, etapa 2, tanda 5): las edge functions demo-verify-code y demo-cleanup
// sobre una base en memoria. El SQL de preparar_demo y sembrar_datos_ejemplo se prueba aparte, en la base.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

type Fila = Record<string, unknown>;
const ORG_DEMO = "de000000-0000-4000-8000-000000000001";
const LEAD = "abcdef12-0000-4000-8000-000000000001";
const CODIGO = "123456";

const bd = vi.hoisted(() => ({
  tablas: {} as Record<string, Fila[]>, usuarios: [] as Fila[], rpc: [] as string[], emails: [] as Fila[],
  archivos: [] as { org: string; bucket: string; archivo: string }[], falla: {} as Record<string, { code?: string; message: string }>,
  cron: null as Response | null,
}));

vi.mock("../../supabase/functions/_shared/cron-auth.ts", () => ({ authenticateCronRequest: () => bd.cron }));
vi.mock("https://deno.land/std@0.168.0/http/server.ts", () => ({ serve: (f: unknown) => (globalThis as unknown as { Deno: { serve: (f: unknown) => void } }).Deno.serve(f) }));
vi.mock("https://esm.sh/@supabase/supabase-js@2", () => {
  class Consulta {
    filtros: ((f: Fila) => boolean)[] = []; accion = "select"; datos: Fila = {}; conflicto: string[] = []; una = false;
    constructor(private tabla: string) { bd.tablas[tabla] ??= []; }
    select() { return this; }
    insert(d: Fila) { this.accion = "insert"; this.datos = d; return this; }
    upsert(d: Fila, o: { onConflict: string }) { this.accion = "upsert"; this.datos = d; this.conflicto = o.onConflict.split(","); return this; }
    update(d: Fila) { this.accion = "update"; this.datos = d; return this; }
    delete() { this.accion = "delete"; return this; }
    eq(c: string, v: unknown) { this.filtros.push((f) => f[c] === v); return this; }
    neq(c: string, v: unknown) { this.filtros.push((f) => f[c] !== v); return this; }
    lt(c: string, v: string) { this.filtros.push((f) => f[c] != null && String(f[c]) < v); return this; }
    gt(c: string, v: string) { this.filtros.push((f) => String(f[c]) > v); return this; }
    gte(c: string, v: string) { this.filtros.push((f) => String(f[c]) >= v); return this; }
    in(c: string, v: unknown[]) { this.filtros.push((f) => v.includes(f[c])); return this; }
    order() { return this; }
    limit() { return this; }
    single() { this.una = true; return this; }
    maybeSingle() { this.una = true; return this; }
    then(ok: (r: unknown) => void) {
      const t = bd.tablas[this.tabla];
      let r = t.filter((f) => this.filtros.every((x) => x(f)));
      if (this.accion === "upsert") {
        const previa = t.find((f) => this.conflicto.every((c) => f[c] === this.datos[c]));
        if (previa) Object.assign(previa, this.datos);
        else t.push({ id: crypto.randomUUID(), ...this.datos });
      } else if (this.accion === "insert") t.push({ id: crypto.randomUUID(), ...this.datos });
      else if (this.accion === "update") r.forEach((f) => Object.assign(f, this.datos));
      else if (this.accion === "delete") bd.tablas[this.tabla] = t.filter((f) => !r.includes(f));
      r = r.map((f) => ({ ...f }));
      ok({ data: this.una ? r[0] ?? null : r, count: r.length, error: null });
    }
  }
  return {
    createClient: () => ({
      from: (t: string) => new Consulta(t),
      rpc: async (n: string, a: Fila) => {
        bd.rpc.push(`${n}:${a._org ?? a._lead}`);
        if (bd.falla[n]) return { data: null, error: bd.falla[n] };
        if (n === "preparar_demo") {
          const expira = new Date(Date.now() + Number(a._dias) * 86400000).toISOString();
          let o = bd.tablas.organizaciones.find((x) => x.lead === a._lead);
          if (!o) bd.tablas.organizaciones.push(o = { id: `org-${bd.tablas.organizaciones.length}`, lead: a._lead, origen: "demo", estado: "prueba" });
          o.prueba_hasta = expira;
          return { data: [{ organizacion_id: o.id, expira }], error: null };
        }
        if (n === "archivos_organizacion") return { data: bd.archivos.filter((x) => x.org === a._org), error: null };
        if (n === "borrar_organizacion") {
          const ids = bd.tablas.user_roles.filter((r) => r.organizacion_id === a._org).map((r) => r.user_id);
          bd.usuarios = bd.usuarios.filter((u) => !ids.includes(u.id));
          for (const t of ["user_roles", "demo_cuentas"]) bd.tablas[t] = (bd.tablas[t] ?? []).filter((f) => f.organizacion_id !== a._org);
          bd.tablas.organizaciones = bd.tablas.organizaciones.filter((o) => o.id !== a._org);
        }
        return { data: true, error: null };
      },
      storage: { from: (bucket: string) => ({ remove: async (l: string[]) => { bd.archivos = bd.archivos.filter((x) => x.bucket !== bucket || !l.includes(x.archivo)); return { error: null }; } }) },
      auth: { admin: {
        createUser: async (u: Fila) => {
          if (bd.usuarios.some((x) => x.email === u.email)) return { data: { user: null }, error: { message: "already registered" } };
          const user = { id: crypto.randomUUID(), ...u };
          bd.usuarios.push(user);
          return { data: { user }, error: null };
        },
        updateUserById: async (id: string, d: Fila) => {
          const u = bd.usuarios.find((x) => x.id === id);
          if (!u) return { error: { status: 404 } };
          Object.assign(u, d);
          return { error: null };
        },
        deleteUser: async (id: string) => { const n = bd.usuarios.length; bd.usuarios = bd.usuarios.filter((u) => u.id !== id); return { error: n === bd.usuarios.length ? { status: 404, message: "not found" } : null }; },
        listUsers: async () => ({ data: { users: bd.usuarios } }),
      } },
    }),
  };
});

let atender: (r: Request) => Promise<Response>;
const cargar = async (fn: string) => {
  vi.resetModules();
  const ruta = `../../supabase/functions/${fn}/index.ts`;
  await import(/* @vite-ignore */ ruta);
};
const llamar = async (body: unknown = {}) => {
  const r = await atender(new Request("http://x", { method: "POST", headers: { "x-forwarded-for": "1.1.1.1" }, body: JSON.stringify(body) }));
  return { status: r.status, ...(await r.json()) } as Fila & { status: number; error?: string };
};
const nuevoCodigo = () => (bd.tablas.demo_codigos ??= []).push({
  id: crypto.randomUUID(), lead_id: LEAD, codigo_hash: createHash("sha256").update(CODIGO).digest("hex"), consumido: false, intentos: 0,
  expira_at: new Date(Date.now() + 600000).toISOString(),
});
const verificar = () => { nuevoCodigo(); return llamar({ email: "ana@sur.com", codigo: CODIGO }); };
const ayer = new Date(Date.now() - 86400000).toISOString();

beforeEach(() => {
  Object.assign(bd, {
    tablas: {
      configuracion_grupo: [{ organizacion_id: ORG_DEMO, demo_acceso_dias: 3, demo_max_intentos_codigo: 5, demo_max_fallos_ip_hora: 10, demo_bloqueo_minutos: 60 }],
      demo_leads: [{ id: LEAD, nombre: "Ana Pérez", email: "ana@sur.com", accesos: 0 }],
      organizaciones: [{ id: ORG_DEMO, origen: "manual", estado: "activa", prueba_hasta: null }], user_roles: [], demo_cuentas: [],
    },
    usuarios: [], rpc: [], emails: [], archivos: [], falla: {}, cron: null,
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("Deno", {
    env: { get: (k: string) => (k === "SUPABASE_URL" ? "https://dzplslzugrlwlrfjetjw.supabase.co" : "x") },
    serve: (f: typeof atender) => { atender = f; },
  });
  vi.stubGlobal("fetch", async (_: string, o: { body: string }) => { bd.emails.push(JSON.parse(o.body)); return new Response("{}", { status: 200 }); });
});

describe("demo-verify-code", () => {
  beforeEach(() => cargar("demo-verify-code"));

  it("crea una organización propia con una cuenta por rol, y ninguna en Grupo Demo", async () => {
    expect(await verificar()).toMatchObject({ status: 200, success: true, credencialesEnviadas: true });
    expect(bd.usuarios).toHaveLength(6);
    expect(new Set(bd.tablas.user_roles.map((r) => r.organizacion_id))).toEqual(new Set(["org-1"]));
    expect(bd.tablas.user_roles.map((r) => r.role).sort()).toEqual(["admin", "contador", "empleado", "gerente", "registro_asistencia", "rrhh"]);
    expect(bd.tablas.demo_cuentas.every((c) => c.organizacion_id === "org-1")).toBe(true);
    // Los datos de ejemplo van después de crear las cuentas
    expect(bd.rpc).toEqual([`preparar_demo:${LEAD}`, "sembrar_datos_ejemplo:org-1"]);
    expect(String(bd.emails[0].text)).toContain("admin.abcdef@demototalrh.com");
  });

  it("si vuelve a pedirla conserva la organización y las cuentas, con contraseñas nuevas", async () => {
    await verificar();
    const antes = bd.usuarios.map((u) => ({ id: u.id, password: u.password }));
    expect((await verificar()).status).toBe(200);
    expect(bd.tablas.organizaciones).toHaveLength(2);
    expect(bd.usuarios.map((u) => u.id)).toEqual(antes.map((u) => u.id));
    expect(bd.usuarios.every((u, i) => u.password !== antes[i].password)).toBe(true);
    expect(bd.tablas.user_roles).toHaveLength(6);
  });

  it("quien tenía cuentas en Grupo Demo pasa a su propia organización", async () => {
    bd.usuarios.push({ id: "viejo", email: "admin.abcdef@demototalrh.com" });
    bd.tablas.demo_cuentas.push({ id: "c", lead_id: LEAD, rol: "admin", user_id: "viejo", organizacion_id: ORG_DEMO, empleado_id: null });
    expect((await verificar()).status).toBe(200);
    expect(bd.usuarios.some((u) => u.id === "viejo")).toBe(false);
    expect(bd.tablas.demo_cuentas).toHaveLength(6);
  });

  it("rehace una cuenta que quedó de un intento cortado, sin sus permisos anteriores", async () => {
    bd.usuarios.push({ id: "suelta", email: "rrhh.abcdef@demototalrh.com" });
    expect((await verificar()).status).toBe(200);
    expect(bd.usuarios.some((u) => u.id === "suelta")).toBe(false);
    expect(bd.usuarios).toHaveLength(6);
  });

  it("si ya es cliente no le toca las cuentas", async () => {
    bd.falla.preparar_demo = { code: "DE001", message: "x" };
    expect(await verificar()).toMatchObject({ status: 409, error: expect.stringContaining("ya usa TotalRH") });
    expect(bd.usuarios).toHaveLength(0);
    expect(bd.emails).toHaveLength(0);
  });

  it("si falla la base no manda credenciales ni muestra el detalle interno", async () => {
    bd.falla.sembrar_datos_ejemplo = { message: "relation secreta does not exist" };
    const r = await verificar();
    expect(r.status).toBe(500);
    expect(r.error).not.toContain("secreta");
    expect(bd.emails).toHaveLength(0);
  });
});

describe("demo-cleanup", () => {
  beforeEach(async () => {
    await cargar("demo-cleanup");
    bd.tablas.organizaciones.push(
      { id: "vencida", origen: "demo", estado: "prueba", prueba_hasta: ayer },
      { id: "vigente", origen: "demo", estado: "prueba", prueba_hasta: new Date(Date.now() + 86400000).toISOString() },
      { id: "cliente", origen: "demo", estado: "activa", prueba_hasta: ayer },
      { id: "registrada", origen: "registro", estado: "prueba", prueba_hasta: ayer },
    );
    bd.tablas.user_roles.push({ user_id: "u1", organizacion_id: "vencida" }, { user_id: "u2", organizacion_id: "cliente" });
    bd.usuarios.push({ id: "u1" }, { id: "u2" }, { id: "u3" });
    bd.archivos.push({ org: "vencida", bucket: "muro", archivo: "vencida/a.png" }, { org: "vencida", bucket: "chat", archivo: "vencida/b.pdf" }, { org: "cliente", bucket: "muro", archivo: "cliente/a.png" });
  });

  it("borra sólo las demos vencidas, con sus cuentas y archivos", async () => {
    expect(await llamar()).toMatchObject({ success: true, organizaciones: 1, errores: 0 });
    expect(bd.tablas.organizaciones.map((o) => o.id)).toEqual([ORG_DEMO, "vigente", "cliente", "registrada"]);
    expect(bd.usuarios.map((u) => u.id)).toEqual(["u2", "u3"]);
    expect(bd.archivos.map((a) => a.archivo)).toEqual(["cliente/a.png"]);
  });

  it("también vence las cuentas viejas de Grupo Demo, y no las que siguen vigentes", async () => {
    bd.tablas.demo_cuentas.push(
      { id: "c1", user_id: "u3", organizacion_id: ORG_DEMO, empleado_id: "e1", expira_at: ayer },
      { id: "c2", user_id: "u2", organizacion_id: ORG_DEMO, empleado_id: null, expira_at: "2999-01-01" },
    );
    bd.tablas.empleados = [{ id: "e1", organizacion_id: ORG_DEMO }, { id: "e2", organizacion_id: ORG_DEMO }];
    expect(await llamar()).toMatchObject({ borradas: 1 });
    expect(bd.tablas.demo_cuentas.map((c) => c.id)).toEqual(["c2"]);
    expect(bd.tablas.empleados.map((e) => e.id)).toEqual(["e2"]);
  });

  it("si no puede borrar los archivos no borra la organización, y lo informa", async () => {
    bd.falla.archivos_organizacion = { message: "x" };
    expect(await llamar()).toMatchObject({ success: false, organizaciones: 0, errores: 1 });
    expect(bd.rpc).not.toContain("borrar_organizacion:vencida");
  });

  it("sin la clave del programador no hace nada", async () => {
    bd.cron = new Response("{}", { status: 401 });
    expect((await llamar()).status).toBe(401);
    expect(bd.rpc).toHaveLength(0);
  });
});
