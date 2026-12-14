import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Download, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type TipoFila = "nuevo" | "cambia" | "igual" | "error";
interface FilaVista { n: number; tipo: TipoFila; titulo: string; detalle: string[]; avisos: string[] }

const ESTILO: Record<TipoFila, { uno: string; varios: string; clase: string }> = {
  error: { uno: "Con error", varios: "con error", clase: "bg-destructive/15 text-destructive" },
  nuevo: { uno: "Nuevo", varios: "nuevos", clase: "bg-success/15 text-success" },
  cambia: { uno: "Cambia", varios: "con cambios", clase: "bg-primary/15 text-primary" },
  igual: { uno: "Sin cambios", varios: "sin cambios", clase: "bg-muted text-muted-foreground" },
};
const ORDEN: TipoFila[] = ["error", "nuevo", "cambia", "igual"];
const MAX_VISIBLES = 200;

interface Props<T extends FilaVista> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  titulo: string;
  descripcion: string;
  descargas: { texto: string; descargar: () => Promise<void> }[];
  /** Lee el archivo y dice qué pasaría con cada fila, sin guardar nada. */
  analizar: (archivo: File) => Promise<T[]>;
  /** Guarda las filas nuevas y las que cambian. Si falla, el mensaje del error se muestra tal cual. */
  importar: (filas: T[]) => Promise<void>;
}

/** Importación en dos pasos: subir el archivo y revisar qué va a cambiar antes de guardar. */
export default function ImportarExcelDialog<T extends FilaVista>({ open, onOpenChange, titulo, descripcion, descargas, analizar, importar }: Props<T>) {
  const [filas, setFilas] = useState<T[] | null>(null);
  const [nombre, setNombre] = useState("");
  const [ver, setVer] = useState<TipoFila | null>(null);
  const [ocupado, setOcupado] = useState<"" | "descarga" | "lectura" | "guardado">("");
  const [error, setError] = useState<string | null>(null);
  const [arrastrando, setArrastrando] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const volver = () => { setFilas(null); setError(null); setVer(null); setNombre(""); };
  useEffect(() => { if (open) volver(); }, [open]);

  const hacer = async (que: typeof ocupado, f: () => Promise<void>) => {
    setOcupado(que);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Algo no salió bien. Probá de nuevo.");
    } finally {
      setOcupado("");
    }
  };

  const leer = (archivo: File | undefined) => {
    if (!archivo || ocupado) return;
    hacer("lectura", async () => {
      const r = await analizar(archivo);
      setNombre(archivo.name);
      setFilas(r);
      setVer(r.some((f) => f.tipo === "error") ? "error" : null);
    });
  };

  const cuenta = (t: TipoFila) => filas?.filter((f) => f.tipo === t).length ?? 0;
  const aGuardar = filas?.filter((f) => f.tipo === "nuevo" || f.tipo === "cambia") ?? [];
  const visibles = filas?.filter((f) => !ver || f.tipo === ver) ?? [];
  const errores = cuenta("error");

  return (
    <Dialog open={open} onOpenChange={(o) => { if (ocupado !== "guardado") onOpenChange(o); }}>
      <DialogContent className="flex max-h-[90vh] max-w-3xl flex-col">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription className="break-words">{filas ? `${nombre}: revisá los cambios. Todavía no se guardó nada.` : descripcion}</DialogDescription>
        </DialogHeader>

        {!filas ? (
          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-sm font-medium">1. Descargá la plantilla y completala</p>
              <div className="flex flex-wrap gap-2">
                {descargas.map((d) => (
                  <Button key={d.texto} variant="outline" size="sm" disabled={!!ocupado} onClick={() => hacer("descarga", d.descargar)}>
                    <Download className="mr-1.5 h-4 w-4" />{d.texto}
                  </Button>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">2. Subila</p>
              <button type="button" disabled={!!ocupado} onClick={() => input.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }} onDragLeave={() => setArrastrando(false)}
                onDrop={(e) => { e.preventDefault(); setArrastrando(false); leer(e.dataTransfer.files[0]); }}
                className={cn("flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed p-8 text-sm transition-colors hover:border-primary", arrastrando && "border-primary bg-primary/5")}>
                {ocupado === "lectura" ? <Loader2 className="h-6 w-6 animate-spin text-primary" /> : <Upload className="h-6 w-6 text-primary" />}
                <span className="font-medium">{ocupado === "lectura" ? "Leyendo la planilla…" : "Elegí el archivo o arrastralo acá"}</span>
                <span className="text-xs text-muted-foreground">Antes de guardar vas a ver qué cambia.</span>
              </button>
              <input ref={input} type="file" accept=".xlsx,.xls" className="hidden" aria-label="Archivo de Excel"
                onChange={(e) => { leer(e.target.files?.[0]); e.target.value = ""; }} />
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar filas">
              <Button size="sm" variant={ver === null ? "default" : "secondary"} className="rounded-full" aria-pressed={ver === null} onClick={() => setVer(null)}>
                Todas ({filas.length})
              </Button>
              {ORDEN.filter((t) => cuenta(t)).map((t) => (
                <Button key={t} size="sm" variant={ver === t ? "default" : "secondary"} className="rounded-full" aria-pressed={ver === t} onClick={() => setVer(t)}>
                  {cuenta(t)} {cuenta(t) === 1 && t === "nuevo" ? "nuevo" : ESTILO[t].varios}
                </Button>
              ))}
            </div>
            <ul className="min-h-0 flex-1 divide-y overflow-y-auto rounded-xl border">
              {visibles.slice(0, MAX_VISIBLES).map((f) => (
                <li key={f.n} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2.5 text-sm sm:flex-nowrap">
                  <span className="w-14 shrink-0 text-xs leading-5 text-muted-foreground">Fila {f.n}</span>
                  <div className="order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1">
                    <p className="font-medium">{f.titulo}</p>
                    {f.detalle.map((d) => (
                      <p key={d} className={cn("break-words text-xs", f.tipo === "error" ? "text-destructive" : "text-muted-foreground")}>{d}</p>
                    ))}
                    {f.avisos.map((a) => (
                      <p key={a} className="mt-0.5 flex items-start gap-1 text-xs"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-warning" />{a}</p>
                    ))}
                  </div>
                  <span className={cn("ml-auto shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium", ESTILO[f.tipo].clase)}>{ESTILO[f.tipo].uno}</span>
                </li>
              ))}
              {visibles.length > MAX_VISIBLES && <li className="px-3 py-2.5 text-xs text-muted-foreground">Y {visibles.length - MAX_VISIBLES} filas más.</li>}
            </ul>
            {errores > 0 && (
              <p className="text-xs text-muted-foreground">
                {errores === 1 ? "La fila con error no se importa. Podés corregirla" : `Las ${errores} filas con error no se importan. Podés corregirlas`} en el Excel y volver a subirlo.
              </p>
            )}
          </div>
        )}

        {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

        {filas && (
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" disabled={!!ocupado} onClick={volver}><FileSpreadsheet className="mr-1.5 h-4 w-4" />Subir otro archivo</Button>
            <Button disabled={!!ocupado || !aGuardar.length} onClick={() => hacer("guardado", () => importar(aGuardar))}>
              {ocupado === "guardado" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {aGuardar.length ? `Importar ${aGuardar.length} ${aGuardar.length === 1 ? "empleado" : "empleados"}` : "No hay cambios para importar"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
