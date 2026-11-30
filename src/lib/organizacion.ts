// Organizaciones del usuario (multiempresa, tanda 7). Puro: se prueba en src/test/organizacion.test.ts.

export interface FilaOrganizacion {
  id: string;
  nombre: string;
  slug: string;
  rol: string;
  actual: boolean;
}

export type MiOrganizacion = FilaOrganizacion;

/** mis_organizaciones() devuelve una fila por rol: una sola entrada por organización, por nombre. */
export function organizacionesUnicas(filas: FilaOrganizacion[]): MiOrganizacion[] {
  const porId = new Map<string, MiOrganizacion>();
  for (const f of filas) {
    const previa = porId.get(f.id);
    if (!previa) porId.set(f.id, { ...f });
    else if (f.actual) previa.actual = true;
  }
  return [...porId.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

/** Pantalla de inicio según el rol en la organización: la terminal va directo a fichar. */
export function inicioSegunRol(rol: string | null | undefined) {
  return rol === "registro_asistencia" ? "/registro-asistencia" : "/muro";
}
