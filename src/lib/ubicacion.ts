// Ubicación del celular para fichar dentro de la geocerca de la sucursal.

export interface UbicacionActual { latitud: number; longitud: number; precision: number }

export type MotivoUbicacion = "sin_soporte" | "permiso" | "tiempo" | "no_disponible";

/** Error de ubicación con el motivo, para mostrar cómo resolverlo. */
export class UbicacionError extends Error {
  constructor(public motivo: MotivoUbicacion, mensaje: string) { super(mensaje); this.name = "UbicacionError"; }
}

/** Pide la ubicación precisa del dispositivo. Rechaza con un mensaje claro para el usuario. */
export function obtenerUbicacion(timeoutMs = 15000): Promise<UbicacionActual> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new UbicacionError("sin_soporte", "Este dispositivo no permite obtener la ubicación."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        recordarUbicacion(true);
        resolve({ latitud: pos.coords.latitude, longitud: pos.coords.longitude, precision: pos.coords.accuracy });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) recordarUbicacion(false);
        if (err.code === err.PERMISSION_DENIED) reject(new UbicacionError("permiso", "La ubicación está bloqueada. Habilitala para poder fichar."));
        else if (err.code === err.TIMEOUT) reject(new UbicacionError("tiempo", "No pudimos obtener la ubicación a tiempo. Activá la ubicación (GPS) del celular y probá de nuevo."));
        else reject(new UbicacionError("no_disponible", "No pudimos obtener la ubicación. Activá la ubicación (GPS) del celular y probá de nuevo."));
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 }
    );
  });
}

/** Igual que obtenerUbicacion pero sin fallar: devuelve null si no se pudo (ubicación opcional). */
export async function ubicacionSiEsPosible(timeoutMs = 8000) {
  try { return await obtenerUbicacion(timeoutMs); } catch { return null; }
}

export type PermisoUbicacion = "concedido" | "preguntar" | "bloqueado" | "desconocido";

const CLAVE_CONCEDIDA = "totalrh.ubicacion.concedida";

/** Guarda en el celular si el empleado ya habilitó la ubicación, para no volver a avisarle. */
export function recordarUbicacion(concedida: boolean) {
  try {
    if (concedida) localStorage.setItem(CLAVE_CONCEDIDA, "1");
    else localStorage.removeItem(CLAVE_CONCEDIDA);
  } catch { /* almacenamiento bloqueado: se vuelve a avisar, nada más */ }
}

const ubicacionRecordada = () => { try { return localStorage.getItem(CLAVE_CONCEDIDA) === "1"; } catch { return false; } };

/**
 * Estado del permiso de ubicación, sin pedirlo. Si el navegador no lo informa (Safari viejo) o dice
 * "preguntar" pero el empleado ya la habilitó antes en este celular, se toma como concedido:
 * una vez habilitada no se le vuelve a avisar. Sólo vuelve a avisar si queda bloqueada.
 */
export async function permisoUbicacion(): Promise<PermisoUbicacion> {
  let estado: PermisoUbicacion = "desconocido";
  try {
    if (navigator.permissions?.query) {
      const s = await navigator.permissions.query({ name: "geolocation" as PermissionName });
      estado = s.state === "granted" ? "concedido" : s.state === "denied" ? "bloqueado" : "preguntar";
    }
  } catch { /* el navegador no lo informa */ }
  if (estado === "bloqueado") recordarUbicacion(false);
  if (estado === "concedido") recordarUbicacion(true);
  if ((estado === "preguntar" || estado === "desconocido") && ubicacionRecordada()) return "concedido";
  return estado;
}

/** Pasos para habilitar la ubicación según el teléfono. */
export function comoHabilitarUbicacion(userAgent: string): string {
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return "En el iPhone: Ajustes → Privacidad y seguridad → Localización → activala. Después, en Ajustes → Safari → Ubicación, elegí «Preguntar» o «Permitir», y volvé a abrir esta página.";
  }
  return "En Android: activá «Ubicación» desde el panel de arriba. Después, en el navegador, tocá el ícono a la izquierda de la dirección → Permisos → Ubicación → Permitir, y recargá la página.";
}

/** Una ubicación pedida al abrir el escáner sirve para fichar durante este tiempo. */
export const VIGENCIA_UBICACION_MS = 2 * 60_000;

export const ubicacionVigente = (pedidaAt: number | null | undefined, ahora: number) =>
  pedidaAt != null && ahora - pedidaAt < VIGENCIA_UBICACION_MS;

export const enlaceMapa = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;
