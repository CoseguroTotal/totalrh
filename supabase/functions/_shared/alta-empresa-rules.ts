// Reglas puras del alta de empresa desde la web (testeadas desde src/test/altaEmpresa.test.ts).
// Las usan la edge function alta-empresa y el formulario público /crear-empresa.
import { emailValido, problemaPassword, soloDigitos } from "./registro-rules.ts";

export const DIAS_PRUEBA = 30;
export const CODIGO_MINUTOS = 15;
export const MAX_INTENTOS_CODIGO = 5;
/** Cambia cuando cambian los textos de /terminos o /privacidad: queda guardada con cada alta. */
export const TERMINOS_VERSION = "2026-12-14";

/** Códigos pedidos: frenan el envío masivo de emails y el uso del formulario para molestar a un tercero. */
export const LIMITES = {
  ipHora: 5,
  email15min: 3,
  emailDia: 8,
  /** Entre todas las conexiones, por si el ataque viene repartido. */
  totalHora: 60,
  fallosIpHora: 10,
} as const;

/** Nadie completa el formulario en menos de esto. */
export const MINIMO_SEGUNDOS = 3;

export interface DatosAltaEmpresa {
  empresa: string;
  cuit: string;
  nombre: string;
  email: string;
  telefono: string;
  terminos: boolean;
}

/** CUIT con dígito verificador. Igual que cuit_valido() en la base: un resto 10 no es un CUIT posible. */
export function cuitEmpresaValido(cuit: string) {
  const c = soloDigitos(cuit);
  if (c.length !== 11 || !["20", "23", "24", "27", "30", "33", "34"].includes(c.slice(0, 2))) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const dv = 11 - (pesos.reduce((acc, p, i) => acc + p * Number(c[i]), 0) % 11);
  return dv !== 10 && (dv === 11 ? 0 : dv) === Number(c[10]);
}

/** El nombre va en el email que recibe un tercero: sólo letras, para que no sirva para mandar enlaces. */
export const nombrePersonaValido = (s: string) => {
  const t = (s ?? "").trim();
  return t.length >= 2 && t.length <= 120 && /^[\p{L}\p{M}'’ -]+$/u.test(t);
};

/** Devuelve los errores por campo; vacío si se puede enviar. */
export function validarAltaEmpresa(d: Partial<DatosAltaEmpresa>) {
  const errores: Partial<Record<keyof DatosAltaEmpresa, string>> = {};
  const empresa = String(d.empresa ?? "").trim();
  if (empresa.length < 2 || empresa.length > 120) errores.empresa = "Ingresá el nombre de la empresa";
  if (!cuitEmpresaValido(String(d.cuit ?? ""))) errores.cuit = "El CUIT no es válido. Revisá los 11 números";
  if (!nombrePersonaValido(String(d.nombre ?? ""))) errores.nombre = "Ingresá tu nombre y apellido (sólo letras)";
  const email = String(d.email ?? "").trim();
  if (!emailValido(email) || email.length > 255) errores.email = "Ingresá un email válido";
  const tel = String(d.telefono ?? "").trim();
  if (tel && (soloDigitos(tel).length < 8 || tel.length > 40)) errores.telefono = "Ingresá el teléfono con código de área";
  if (d.terminos !== true) errores.terminos = "Tenés que aceptar los términos y la política de privacidad";
  return errores;
}

/** bcrypt ignora lo que pasa de 72 bytes: se avisa en vez de cortar la contraseña. */
export function problemaPasswordAlta(password: string) {
  const p = problemaPassword(password);
  if (p) return p;
  return new TextEncoder().encode(password).length > 72 ? "La contraseña es demasiado larga (máximo 72 caracteres)" : null;
}

/** Campo trampa completado (un bot) o formulario enviado demasiado rápido. */
export function pareceBot(trampa: unknown, segundos: unknown) {
  return String(trampa ?? "") !== "" || !(Number(segundos) >= MINIMO_SEGUNDOS);
}

export const escaparHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// ── Emails ──

export interface Email { subject: string; html?: string; text: string }

export function plantilla(titulo: string, cuerpo: string) {
  return `
  <div style="font-family:Arial,Helvetica,sans-serif;background:#f5f7f8;padding:32px">
    <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #e3e8ea">
      <div style="background:linear-gradient(135deg,#26A69A,#4FC3F7);padding:24px 28px;color:#fff"><h1 style="margin:0;font-size:20px">${titulo}</h1></div>
      <div style="padding:28px;font-size:15px;color:#28353a;line-height:1.5">${cuerpo}</div>
      <div style="background:#f5f7f8;padding:16px 28px;font-size:11px;color:#8b9ba1;text-align:center">TotalRH - Gestión de Personal. Sky Studio 2026 todos los derechos reservados.</div>
    </div>
  </div>`;
}

const IGNORAR = "Si no pediste esta cuenta, ignorá este mensaje: sin el código no se crea nada.";

export function emailCodigo(nombre: string, codigo: string): Email {
  return {
    subject: "Tu código para crear tu empresa en TotalRH",
    html: plantilla("TotalRH — Confirmá tu email", `
      <p style="margin:0 0 16px">Hola ${escaparHtml(nombre)},</p>
      <p style="margin:0 0 8px">Ingresá este código para crear la cuenta de tu empresa:</p>
      <div style="text-align:center;margin:24px 0"><span style="display:inline-block;font-size:34px;letter-spacing:10px;font-weight:bold;color:#26A69A;background:#e8f6f5;padding:16px 24px;border-radius:12px">${codigo}</span></div>
      <p style="font-size:13px;color:#61737a;margin:0 0 12px">Vence en ${CODIGO_MINUTOS} minutos. No lo compartas con nadie.</p>
      <p style="font-size:13px;color:#61737a;margin:0">${IGNORAR}</p>`),
    text: `Hola ${nombre},\n\nTu código para crear la cuenta de tu empresa en TotalRH es: ${codigo}\nVence en ${CODIGO_MINUTOS} minutos. No lo compartas con nadie.\n\n${IGNORAR}`,
  };
}

/** Quien ya tiene cuenta recibe este aviso en lugar del código; en la pantalla no se distingue. */
export function emailYaTieneCuenta(nombre: string, appUrl: string, contacto: string): Email {
  return {
    subject: "Ya tenés una cuenta en TotalRH",
    html: plantilla("TotalRH — Ya tenés una cuenta", `
      <p style="margin:0 0 16px">Hola ${escaparHtml(nombre)},</p>
      <p style="margin:0 0 16px">Alguien pidió crear una empresa nueva con este email, pero ya tiene una cuenta en TotalRH.</p>
      <p style="margin:0 0 16px"><a href="${appUrl}/login" style="color:#26A69A">Ingresar a TotalRH</a></p>
      <p style="font-size:13px;color:#61737a;margin:0">Para dar de alta otra empresa usá otro email o escribinos a ${contacto}. Si no fuiste vos, ignorá este mensaje.</p>`),
    text: `Hola ${nombre},\n\nAlguien pidió crear una empresa nueva con este email, pero ya tiene una cuenta en TotalRH.\nIngresá en ${appUrl}/login\n\nPara dar de alta otra empresa usá otro email o escribinos a ${contacto}. Si no fuiste vos, ignorá este mensaje.`,
  };
}

export function emailBienvenida(nombre: string, empresa: string, email: string, vence: string, appUrl: string, contacto: string): Email {
  return {
    subject: "Tu empresa ya está en TotalRH",
    html: plantilla("¡Bienvenido a TotalRH!", `
      <p style="margin:0 0 16px">Hola ${escaparHtml(nombre)},</p>
      <p style="margin:0 0 16px"><strong>${escaparHtml(empresa)}</strong> ya tiene su cuenta. La prueba gratis dura ${DIAS_PRUEBA} días, hasta el <strong>${vence}</strong>, con todos los módulos activos.</p>
      <p style="margin:0 0 8px">Para empezar:</p>
      <ol style="margin:0 0 16px;padding-left:20px">
        <li>Completá los datos de la empresa y sus sucursales.</li>
        <li>Cargá los legajos de tu equipo.</li>
        <li>Compartí el código de registro para que cada empleado cree su cuenta.</li>
      </ol>
      <p style="margin:0 0 16px"><a href="${appUrl}/login" style="color:#26A69A">Ingresar a TotalRH</a> con ${escaparHtml(email)} y la contraseña que elegiste.</p>
      <p style="font-size:13px;color:#61737a;margin:0">¿Necesitás una mano? Escribinos a ${contacto} o desde Ayuda, dentro del sistema.</p>`),
    text: `Hola ${nombre},\n\n${empresa} ya tiene su cuenta en TotalRH. La prueba gratis dura ${DIAS_PRUEBA} días, hasta el ${vence}, con todos los módulos activos.\n\nPara empezar:\n1. Completá los datos de la empresa y sus sucursales.\n2. Cargá los legajos de tu equipo.\n3. Compartí el código de registro para que cada empleado cree su cuenta.\n\nIngresá en ${appUrl}/login con ${email} y la contraseña que elegiste.\n\n¿Necesitás una mano? Escribinos a ${contacto} o desde Ayuda, dentro del sistema.`,
  };
}
