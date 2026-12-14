// Alta de empresa desde la web, con el email verificado por código (multiempresa, etapa 2).
//
// pedir: valida los datos, guarda el alta pendiente y manda un código de 6 dígitos.
// crear: con el código correcto crea la cuenta, la organización en prueba y la deja como administradora.
//
// La contraseña llega recién en "crear" y va directo al servicio de cuentas: no se guarda en ninguna tabla.
// Si el email ya tiene cuenta se responde lo mismo que siempre y el aviso va por email, para no
// revelarle a un tercero quién usa el sistema.
import {
  adminClient, checkBloqueo, corsHeaders, getConfig, getIp, json, logIntento, sha256, soloEnDemo,
} from "../_shared/demo-security.ts";
import { codigoVencido, expiraCodigo } from "../_shared/demo-rules.ts";
import { APP_URL, REPLY_TO } from "../_shared/demo-accounts.ts";
import { errorPublico } from "../_shared/errores.ts";
import { esEmailSoporte, SOPORTE_EMAIL } from "../_shared/soporte.ts";
import { esPasswordDebil, formatoCuil, MENSAJE_PASSWORD_DEBIL, soloDigitos } from "../_shared/registro-rules.ts";
import {
  CODIGO_MINUTOS, DIAS_PRUEBA, emailBienvenida, emailCodigo, emailYaTieneCuenta, LIMITES, MAX_INTENTOS_CODIGO, pareceBot,
  problemaPasswordAlta, TERMINOS_VERSION, validarAltaEmpresa, type DatosAltaEmpresa, type Email,
} from "../_shared/alta-empresa-rules.ts";

const SOLICITUD = "alta-solicitud";
const CODIGO = "alta-codigo";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CUIT_REPETIDO = `Ya hay una cuenta con ese CUIT. Si es tu empresa, escribinos a ${REPLY_TO} y te ayudamos a entrar.`;

async function enviar(remitente: string | null, para: string, email: Email) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) throw new Error("RESEND_API_KEY no está configurada");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: `TotalRH <${remitente || "no-reply@totalrh.com.ar"}>`, to: [para], reply_to: REPLY_TO, ...email }),
  });
  if (!res.ok) throw new Error(`Resend [${res.status}]: ${await res.text()}`);
}

const desde = (minutos: number) => new Date(Date.now() - minutos * 60_000).toISOString();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const fueraDeDemo = soloEnDemo();
  if (fueraDeDemo) return fueraDeDemo;

  try {
    const admin = adminClient();
    const body = await req.json().catch(() => null);
    const ip = getIp(req);

    /** Intentos registrados de un tipo, según el filtro. Si no se pueden contar, no se sigue. */
    const contar = async (tipo: string, minutos: number, filtro: { ip?: string; email?: string; resultado?: string }) => {
      let q = admin.from("demo_intentos").select("id", { count: "exact", head: true }).eq("tipo", tipo).gte("created_at", desde(minutos));
      for (const [k, v] of Object.entries(filtro)) q = q.eq(k, v);
      const { count, error } = await q;
      if (error) throw error;
      return count ?? 0;
    };

    // ── pedir: guarda el alta pendiente y manda el código ──
    if (body?.action === "pedir") {
      const d = (body.datos ?? {}) as DatosAltaEmpresa;
      const errores = validarAltaEmpresa(d);
      if (Object.keys(errores).length) return json({ error: "Revisá los datos marcados", errores }, 400);
      if (pareceBot(body.sitio, body.segundos)) return json({ error: "No pudimos procesar el pedido. Esperá unos segundos y probá de nuevo." }, 400);

      const email = d.email.trim().toLowerCase();
      const cuit = soloDigitos(d.cuit);
      const nombre = d.nombre.trim();
      // La cuenta de soporte no puede crearse desde la web
      if (esEmailSoporte(email)) return json({ error: "Revisá los datos marcados", errores: { email: "Ese email no se puede usar" } }, 400);

      const bloqueado = await checkBloqueo(admin, [`ip:${ip}`, `email:${email}`]);
      if (bloqueado) return bloqueado;
      // Primero se registra y después se cuenta: así los pedidos simultáneos no pasan juntos el límite
      const { data: pedido, error: errPedido } = await admin.from("demo_intentos")
        .insert({ ip, email, tipo: SOLICITUD, resultado: "recibida" }).select("id").single();
      if (errPedido) throw errPedido;
      const ok = { resultado: "recibida" };
      const [porIp, porEmail, porEmailDia, total] = await Promise.all([
        contar(SOLICITUD, 60, { ip, ...ok }), contar(SOLICITUD, 15, { email, ...ok }),
        contar(SOLICITUD, 24 * 60, { email, ...ok }), contar(SOLICITUD, 60, ok),
      ]);
      if (porIp > LIMITES.ipHora || porEmail > LIMITES.email15min || porEmailDia > LIMITES.emailDia || total > LIMITES.totalHora) {
        if (total > LIMITES.totalHora) console.error("alta-empresa: se alcanzó el tope total de pedidos por hora");
        // Los rechazados no cuentan, así insistir no alarga la espera
        await admin.from("demo_intentos").update({ resultado: "limite" }).eq("id", pedido.id);
        return json({ error: "Se pidieron muchos códigos. Esperá un rato e intentá de nuevo." }, 429);
      }

      const { data: repetido, error: errCuit } = await admin.from("organizaciones").select("id").eq("cuit", cuit).maybeSingle();
      if (errCuit) throw errCuit;
      if (repetido) return json({ error: CUIT_REPETIDO, errores: { cuit: CUIT_REPETIDO } }, 409);

      const { data: yaTiene, error: errEmail } = await admin.rpc("email_registrado", { _email: email });
      if (errEmail) throw errEmail;

      // Las altas que nunca se confirmaron no se guardan más de una semana
      await admin.from("altas_empresa").delete().is("consumido_at", null).lt("created_at", desde(7 * 24 * 60));

      const id = crypto.randomUUID();
      const codigo = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
      const { error: errAlta } = await admin.from("altas_empresa").insert({
        id, empresa: d.empresa.trim(), cuit, nombre, email, telefono: d.telefono?.trim() || null,
        // Con cuenta previa se guarda un código que nadie recibe: la pantalla se comporta igual
        codigo_hash: await sha256(yaTiene ? `${id}:${crypto.randomUUID()}` : `${id}:${codigo}`),
        expira_at: expiraCodigo(CODIGO_MINUTOS).toISOString(),
        terminos_version: TERMINOS_VERSION, ip,
      });
      if (errAlta) throw errAlta;

      const cfg = await getConfig(admin);
      try {
        await enviar(cfg.email_remitente, email, yaTiene ? emailYaTieneCuenta(nombre, APP_URL, REPLY_TO) : emailCodigo(nombre, codigo));
      } catch (e) {
        console.error("alta-empresa, envío del código:", e);
        return json({ error: "No pudimos enviar el email. Verificá la dirección e intentá de nuevo." }, 502);
      }
      return json({ success: true, alta_id: id, minutos: CODIGO_MINUTOS });
    }

    // ── crear: con el código correcto, crea la cuenta y la organización ──
    if (body?.action === "crear") {
      const id = String(body.alta_id ?? "");
      const codigo = String(body.codigo ?? "").trim();
      const password = String(body.password ?? "");
      if (!UUID.test(id) || !/^\d{6}$/.test(codigo)) return json({ error: "El código tiene 6 números", errores: { codigo: "El código tiene 6 números" } }, 400);
      const pw = problemaPasswordAlta(password);
      if (pw) return json({ error: pw, errores: { password: pw } }, 400);

      const bloqueado = await checkBloqueo(admin, [`ip:${ip}`]);
      if (bloqueado) return bloqueado;
      if ((await contar(CODIGO, 60, { ip, resultado: "fallo" })) >= LIMITES.fallosIpHora) {
        return json({ error: "Demasiados intentos fallidos desde tu conexión. Probá de nuevo en una hora." }, 429);
      }
      const fallo = async (error: string, email: string | null) => {
        await logIntento(admin, ip, email, CODIGO, "fallo");
        return json({ error, errores: { codigo: error } }, 400);
      };

      const { data: alta, error: errAlta } = await admin.from("altas_empresa").select("*").eq("id", id).maybeSingle();
      if (errAlta) throw errAlta;
      if (!alta) return await fallo("El código no es correcto o venció. Pedí uno nuevo.", null);
      if (alta.intentos >= MAX_INTENTOS_CODIGO) return await fallo("Demasiados intentos con este código. Pedí uno nuevo.", alta.email);
      if (codigoVencido(alta.expira_at)) return await fallo("El código venció. Pedí uno nuevo.", alta.email);

      // Cada prueba ocupa un intento antes de comparar, para que pedidos simultáneos no pasen el tope
      const { data: turno, error: errTurno } = await admin.from("altas_empresa")
        .update({ intentos: alta.intentos + 1 }).eq("id", id).eq("intentos", alta.intentos).select("id");
      if (errTurno) throw errTurno;
      if (!turno?.length) return json({ error: "Ya estamos procesando tu pedido. Esperá unos segundos." }, 409);

      if (alta.codigo_hash !== (await sha256(`${id}:${codigo}`))) return await fallo("El código no es correcto", alta.email);
      if (alta.consumido_at) return json({ error: "Tu empresa ya está creada. Ingresá con tu email y tu contraseña.", creada: true }, 409);

      const { data: creado, error: errUser } = await admin.auth.admin.createUser({
        email: alta.email, password, email_confirm: true, user_metadata: { nombre: alta.nombre, alta_empresa: true },
      });
      if (errUser || !creado?.user) {
        // El código era correcto: no se le cuenta el intento a quien tiene que elegir otra contraseña
        await admin.from("altas_empresa").update({ intentos: alta.intentos }).eq("id", id);
        if (esPasswordDebil(errUser)) return json({ error: MENSAJE_PASSWORD_DEBIL, errores: { password: MENSAJE_PASSWORD_DEBIL } }, 422);
        console.error("alta-empresa, crear cuenta:", errUser);
        const msg = errorPublico(errUser, "No se pudo crear la cuenta. Probá de nuevo.");
        return json({ error: msg }, 409);
      }

      const { data: org, error: errOrg } = await admin.rpc("crear_organizacion", {
        _nombre: alta.empresa, _cuit: alta.cuit, _origen: "registro", _dias_prueba: DIAS_PRUEBA,
        _admin: creado.user.id, _contacto_nombre: alta.nombre, _contacto_email: alta.email,
      });
      if (errOrg || !org) {
        console.error("alta-empresa, crear organización:", errOrg);
        await admin.auth.admin.deleteUser(creado.user.id);
        await admin.from("altas_empresa").update({ intentos: alta.intentos }).eq("id", id);
        return errOrg?.code === "23505" ? json({ error: CUIT_REPETIDO }, 409) : json({ error: "No se pudo crear la empresa. Probá de nuevo en un rato." }, 500);
      }

      const { error: errFin } = await admin.from("altas_empresa").update({ consumido_at: new Date().toISOString(), organizacion_id: org }).eq("id", id);
      if (errFin) console.error("alta-empresa, marcar el alta:", errFin);
      await logIntento(admin, ip, alta.email, CODIGO, "ok");

      // Los emails no frenan el alta: la empresa ya está creada
      const vence = new Date(Date.now() + DIAS_PRUEBA * 86_400_000).toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" });
      const cfg = await getConfig(admin);
      const envios = await Promise.allSettled([
        enviar(cfg.email_remitente, alta.email, emailBienvenida(alta.nombre, alta.empresa, alta.email, vence, APP_URL, REPLY_TO)),
        enviar(cfg.email_remitente, SOPORTE_EMAIL, {
          subject: `Nueva empresa en prueba: ${alta.empresa}`,
          text: `${alta.empresa} (CUIT ${formatoCuil(alta.cuit)}) creó su cuenta.\nContacto: ${alta.nombre}\nEmail: ${alta.email}\nTeléfono: ${alta.telefono ?? "-"}\nPrueba hasta: ${vence}`,
        }),
      ]);
      envios.forEach((r) => { if (r.status === "rejected") console.error("alta-empresa, email:", r.reason); });

      return json({ success: true, email: alta.email, empresa: alta.empresa });
    }

    return json({ error: "Acción no válida" }, 400);
  } catch (e) {
    console.error("alta-empresa", e);
    return json({ error: errorPublico(e) }, 500);
  }
});
