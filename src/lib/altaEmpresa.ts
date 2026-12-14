// El alta puede quedar a mitad de camino: en el celular, ir a leer el email suele recargar la página.
// Se guarda en la pestaña lo necesario para seguir en el paso del código (nunca la contraseña).
import { CODIGO_MINUTOS } from "../../supabase/functions/_shared/alta-empresa-rules";

const CLAVE = "totalrh_alta_empresa";

export interface AltaEnCurso {
  id: string;
  empresa: string;
  cuit: string;
  nombre: string;
  email: string;
  telefono: string;
  pedidoAt: number;
}

export function guardarAlta(a: AltaEnCurso) {
  try { sessionStorage.setItem(CLAVE, JSON.stringify(a)); } catch { /* sin almacenamiento: sigue en memoria */ }
}

export function borrarAlta() {
  try { sessionStorage.removeItem(CLAVE); } catch { /* nada que borrar */ }
}

/** El alta en curso, sólo mientras el código todavía sirve. */
export function leerAlta(ahora = Date.now()): AltaEnCurso | null {
  try {
    const a = JSON.parse(sessionStorage.getItem(CLAVE) ?? "null") as AltaEnCurso | null;
    if (!a?.id || !a.email || !(ahora - a.pedidoAt < CODIGO_MINUTOS * 60_000)) return null;
    return a;
  } catch {
    return null;
  }
}
