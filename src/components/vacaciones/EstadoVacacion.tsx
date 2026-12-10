import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { badgeEstadoVac, etiquetaEstadoVac, siguientesEstados } from "@/lib/vacacionesEstados";

interface Props {
  estado: string;
  /** RRHH puede cambiar el estado (admin, gerente o RRHH). */
  puedeCambiar?: boolean;
  disabled?: boolean;
  onCambiar?: (nuevo: string) => void;
}

/** Estado de unas vacaciones. Para RRHH, mientras están en trámite, es un menú para pasarlas de estado. */
export default function EstadoVacacion({ estado, puedeCambiar, disabled, onCambiar }: Props) {
  const siguientes = siguientesEstados(estado);
  const clase = cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap", badgeEstadoVac(estado));

  if (!puedeCambiar || !onCambiar || siguientes.length === 0) {
    return <span className={clase}>{etiquetaEstadoVac(estado)}</span>;
  }

  return (
    <Select value={estado} onValueChange={(v) => v !== estado && onCambiar(v)} disabled={disabled}>
      <SelectTrigger aria-label="Cambiar estado" title="Cambiar estado" className={cn(clase, "h-7 w-auto gap-1 border-0 shadow-none focus:ring-1")}>
        {etiquetaEstadoVac(estado)}
      </SelectTrigger>
      <SelectContent>
        {[estado, ...siguientes].map((e) => (
          <SelectItem key={e} value={e}>{e === estado ? `${etiquetaEstadoVac(e)} (actual)` : `Pasar a ${etiquetaEstadoVac(e)}`}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
