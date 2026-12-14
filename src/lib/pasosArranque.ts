// Primeros pasos de una empresa nueva. Cada paso se marca solo, según lo que ya hay cargado.

export interface DatosArranque {
  sucursales: { latitud: number | null; longitud: number | null }[];
  empleados: number;
  /** Cuentas de empleados y solicitudes de alta, sin contar a quien mira. */
  cuentas: number;
  horarios: number;
  fichadas: number;
}

export interface PasoArranque { titulo: string; detalle: string; a: string; hecho: boolean }

export function pasosArranque(d: DatosArranque): PasoArranque[] {
  return [
    {
      titulo: "Ubicá tus sucursales", a: "/empresas",
      detalle: "Agregá cada sucursal con su ubicación en el mapa, para el fichado por cercanía.",
      hecho: d.sucursales.length > 0 && d.sucursales.every((s) => s.latitud !== null && s.longitud !== null),
    },
    { titulo: "Cargá a tu personal", a: "/legajos", detalle: "Importá todos los legajos desde un Excel o cargalos uno por uno.", hecho: d.empleados > 0 },
    { titulo: "Cargá los horarios", a: "/asistencia?tab=planillas", detalle: "Con el horario de cada uno se calculan las tardanzas y las horas extra.", hecho: d.horarios > 0 },
    { titulo: "Invitá a tu equipo", a: "/altas", detalle: "Compartí el enlace para que cada persona cree su cuenta.", hecho: d.cuentas > 0 },
    { titulo: "Registrá la primera fichada", a: "/asistencia", detalle: "Con QR, ubicación o reconocimiento facial.", hecho: d.fichadas > 0 },
  ];
}
