import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Camera, CheckCircle2, Clock, Loader2, MapPin, QrCode, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { invocarFuncion } from "@/lib/sesion";
import { useConfigGrupo } from "@/hooks/useConfigGrupo";
import { cn } from "@/lib/utils";
import { horaCorta } from "@/lib/asistencia";

// El lector de QR (zxing) pesa ~400 kB: se descarga recién al abrir la cámara
const QrScanner = lazy(() => import("@/components/QrScanner"));
import {
  comoHabilitarUbicacion, obtenerUbicacion, permisoUbicacion, ubicacionVigente,
  UbicacionError, type PermisoUbicacion, type UbicacionActual,
} from "@/lib/ubicacion";

type Resultado = { ok: boolean; msg: string; detalle?: string };
type EstadoUbicacion = { estado: "buscando" } | { estado: "lista"; precision: number } | { estado: "error"; msg: string; motivo?: string };

const comoHabilitar = () => comoHabilitarUbicacion(typeof navigator !== "undefined" ? navigator.userAgent : "");

/** Lee el error de la edge function (en los 4xx viene en el cuerpo). */
async function errorDeFuncion(data: { error?: string; motivo?: string } | null, error: unknown): Promise<Resultado> {
  let cuerpo = data;
  if (!cuerpo?.error) {
    try { cuerpo = await (error as { context?: Response }).context?.json(); } catch { cuerpo = null; }
  }
  const msg = cuerpo?.error ?? "No se pudo registrar la fichada";
  return { ok: false, msg, detalle: cuerpo?.motivo === "sin_ubicacion" ? comoHabilitar() : undefined };
}

/** Un error al pedir la ubicación, con los pasos para habilitarla si hace falta. */
function errorDeUbicacion(e: unknown): Resultado {
  const motivo = e instanceof UbicacionError ? e.motivo : undefined;
  return { ok: false, msg: (e as Error).message, detalle: motivo && motivo !== "sin_soporte" ? comoHabilitar() : undefined };
}

function textoResultado(data: { tipo: string; hora: string; repetida?: boolean; distancia?: number | null }): Resultado {
  const tipo = data.tipo === "salida" ? "Salida" : "Entrada";
  if (data.repetida) return { ok: true, msg: `Ya registraste tu ${data.tipo} a las ${horaCorta(data.hora)}` };
  return {
    ok: true,
    msg: `${tipo} registrada a las ${horaCorta(data.hora)}`,
    detalle: data.distancia != null ? `A ${data.distancia} m de tu sucursal` : undefined,
  };
}

const esperar = (ms: number) => new Promise<null>((r) => setTimeout(() => r(null), ms));

/**
 * Fichar desde el celular: con el QR de la terminal y/o con la ubicación (geocerca de la sucursal),
 * según lo que RRHH haya habilitado en Configuración → Asistencia.
 * La ubicación se empieza a pedir al abrir el escáner: el GPS tarda y el QR de la terminal vence.
 */
export default function PanelFichar({ variante = "tab" }: { variante?: "hero" | "tab" }) {
  const { data: config } = useConfigGrupo();
  const [scanning, setScanning] = useState(false);
  const [enviando, setEnviando] = useState<null | "qr" | "geo">(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [permiso, setPermiso] = useState<PermisoUbicacion>("desconocido");
  const [ubic, setUbic] = useState<EstadoUbicacion | null>(null);
  const ubicRef = useRef<{ promesa: Promise<UbicacionActual>; at: number } | null>(null);

  const qrActivo = config?.fichado_qr_activo !== false;
  const geoActivo = !!config?.fichado_geo_activo;
  const exigirUbicacionQr = !!config?.geo_exigir_en_qr;
  const pideUbicacion = geoActivo || (qrActivo && exigirUbicacionQr);

  useEffect(() => {
    if (pideUbicacion) permisoUbicacion().then(setPermiso);
  }, [pideUbicacion]);

  /** Empieza a pedir la ubicación y la deja guardada para el momento de fichar. */
  const pedirUbicacion = useCallback(() => {
    const promesa = obtenerUbicacion(20000);
    ubicRef.current = { promesa, at: Date.now() };
    setUbic({ estado: "buscando" });
    promesa.then(
      (u) => {
        setPermiso("concedido");
        if (ubicRef.current?.promesa === promesa) setUbic({ estado: "lista", precision: u.precision });
      },
      (e) => {
        if (e instanceof UbicacionError && e.motivo === "permiso") setPermiso("bloqueado");
        if (ubicRef.current?.promesa === promesa) {
          ubicRef.current = null;
          setUbic({ estado: "error", msg: (e as Error).message, motivo: e instanceof UbicacionError ? e.motivo : undefined });
        }
      },
    );
    return promesa;
  }, []);

  const abrirEscaner = () => {
    setResultado(null);
    setScanning(true);
    pedirUbicacion();
  };

  const cerrarEscaner = () => {
    setScanning(false);
    setUbic(null);
    ubicRef.current = null;
  };

  const ficharQr = useCallback(async (codigo: string) => {
    if (enviando) return;
    setEnviando("qr");
    setResultado(null);
    try {
      // La ubicación acompaña al QR: obligatoria si RRHH lo pidió; si no, se manda cuando se puede
      const pre = ubicRef.current;
      const promesa = pre && ubicacionVigente(pre.at, Date.now()) ? pre.promesa : pedirUbicacion();
      let ubicacion: UbicacionActual | null = null;
      if (exigirUbicacionQr) {
        try { ubicacion = await promesa; } catch (e) { setResultado(errorDeUbicacion(e)); return; }
      } else {
        ubicacion = await Promise.race([promesa.catch(() => null), esperar(4000)]);
      }
      const { data, error } = await invocarFuncion("validate-attendance-token", { action: "qr-fichar", codigo, ubicacion });
      if (error || data?.error) { setResultado(await errorDeFuncion(data, error)); return; }
      setResultado(textoResultado(data));
      cerrarEscaner();
    } finally {
      setEnviando(null);
    }
  }, [enviando, exigirUbicacionQr, pedirUbicacion]);

  const ficharGeo = async () => {
    setEnviando("geo");
    setResultado(null);
    try {
      let ubicacion: UbicacionActual;
      try { ubicacion = await obtenerUbicacion(20000); } catch (e) { setResultado(errorDeUbicacion(e)); return; }
      setPermiso("concedido");
      const { data, error } = await invocarFuncion("validate-attendance-token", { action: "geo-fichar", ubicacion });
      if (error || data?.error) { setResultado(await errorDeFuncion(data, error)); return; }
      setResultado(textoResultado(data));
    } finally {
      setEnviando(null);
    }
  };

  if (!qrActivo && !geoActivo) {
    return (
      <div className="rounded-2xl border bg-muted/30 p-4 sm:p-5 text-center text-sm text-muted-foreground">
        El fichado desde la app está desactivado. Consultá con Recursos Humanos.
      </div>
    );
  }

  const hero = variante === "hero";

  return (
    <div className={cn("space-y-4 shadow-sm", hero ? "rounded-2xl border bg-gradient-to-br from-primary/10 to-accent/10 p-4 sm:p-6" : "rounded-xl border bg-card p-4 sm:p-6")}>
      <div>
        <h2 className={cn("font-semibold flex items-center gap-2", hero ? "text-base sm:text-lg" : "text-sm")}>
          <Clock className="h-5 w-5 text-primary" />Fichar ahora
        </h2>
        <p className="mt-1 text-xs sm:text-sm text-muted-foreground">
          {geoActivo && qrActivo ? "Fichá con tu ubicación o escaneando el QR de la terminal."
            : geoActivo ? "Fichá con la ubicación de tu celular: tenés que estar en tu sucursal."
              : "Escaneá el QR de tu sucursal. El código cambia cada pocos segundos."}
          {qrActivo && exigirUbicacionQr && " Para fichar con QR también se pide tu ubicación."}
        </p>
      </div>

      {pideUbicacion && permiso !== "concedido" && (
        <div role="alert" className={cn("flex gap-2 rounded-lg border p-3 text-xs sm:text-sm",
          permiso === "bloqueado" ? "border-destructive/30 bg-destructive/10 text-destructive" : "border-warning/30 bg-warning/10")}>
          {permiso === "bloqueado" ? <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" /> : <MapPin className="h-4 w-4 shrink-0 mt-0.5 text-warning" />}
          <div className="space-y-1">
            <p className="font-medium">
              {permiso === "bloqueado"
                ? "La ubicación está bloqueada: sin ella no podés fichar."
                : "Para fichar tenés que tener la ubicación del celular activada. Cuando te lo pida, tocá «Permitir»."}
            </p>
            {permiso === "bloqueado" && <p className="text-muted-foreground">{comoHabilitar()}</p>}
          </div>
        </div>
      )}

      {scanning ? (
        <div className="space-y-3">
          <Suspense fallback={<div className="flex aspect-square w-full items-center justify-center rounded-xl bg-muted"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}>
            <QrScanner onScan={ficharQr} paused={!!enviando} />
          </Suspense>
          {ubic && (
            <div className={cn("flex items-start justify-center gap-2 text-xs sm:text-sm",
              ubic.estado === "error" ? "text-destructive" : ubic.estado === "lista" ? "text-success" : "text-muted-foreground")}>
              {ubic.estado === "buscando" && <><Loader2 className="h-4 w-4 animate-spin" />Buscando tu ubicación…</>}
              {ubic.estado === "lista" && <><MapPin className="h-4 w-4" />Ubicación lista (±{Math.round(ubic.precision)} m)</>}
              {ubic.estado === "error" && (
                <div className="space-y-1 text-center">
                  <p>{ubic.msg}</p>
                  <Button variant="outline" size="sm" onClick={pedirUbicacion}>Volver a intentar</Button>
                </div>
              )}
            </div>
          )}
          <Button variant="outline" className="w-full" onClick={cerrarEscaner}>Cancelar</Button>
        </div>
      ) : (
        <div className={cn("grid gap-2", geoActivo && qrActivo && "sm:grid-cols-2")}>
          {geoActivo && (
            <Button className="h-14 w-full gap-2 text-base" onClick={ficharGeo} disabled={!!enviando}>
              {enviando === "geo" ? <Loader2 className="h-5 w-5 animate-spin" /> : <MapPin className="h-5 w-5" />}
              {enviando === "geo" ? "Verificando ubicación…" : "Fichar con mi ubicación"}
            </Button>
          )}
          {qrActivo && (
            <Button variant={geoActivo ? "outline" : "default"} className="h-14 w-full gap-2 text-base" disabled={!!enviando}
              onClick={abrirEscaner}>
              {geoActivo ? <QrCode className="h-5 w-5" /> : <Camera className="h-5 w-5" />}Escanear QR
            </Button>
          )}
        </div>
      )}

      {enviando === "qr" && (
        <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Registrando…</p>
      )}

      {resultado && (
        <div className={cn("rounded-xl border p-4 text-center", resultado.ok ? "border-success/30 bg-success/10" : "border-destructive/30 bg-destructive/10")}>
          {resultado.ok ? <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-success" /> : <XCircle className="mx-auto mb-2 h-8 w-8 text-destructive" />}
          <p className={cn("text-sm font-medium", resultado.ok ? "text-success" : "text-destructive")}>{resultado.msg}</p>
          {resultado.detalle && <p className="mt-0.5 text-xs text-muted-foreground">{resultado.detalle}</p>}
        </div>
      )}
    </div>
  );
}
