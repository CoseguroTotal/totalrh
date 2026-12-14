import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, Building2, CheckCircle2, Eye, EyeOff, Loader2, MailCheck, UserPlus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { MarcaLockup } from "@/components/Marca";
import { supabase } from "@/integrations/supabase/client";
import { invocar } from "@/hooks/useRegistro";
import { borrarAlta, guardarAlta, leerAlta, type AltaEnCurso } from "@/lib/altaEmpresa";
import { cn } from "@/lib/utils";
import {
  DIAS_PRUEBA, problemaPasswordAlta, validarAltaEmpresa, type DatosAltaEmpresa,
} from "../../supabase/functions/_shared/alta-empresa-rules";
import { PASSWORD_MINIMO } from "../../supabase/functions/_shared/registro-rules";

type Errores = Record<string, string>;
type Respuesta = { errores?: Errores; alta_id?: string; creada?: boolean };

const VACIO: DatosAltaEmpresa = { empresa: "", cuit: "", nombre: "", email: "", telefono: "", terminos: false };
const ESPERA_REENVIO = 45;

const PRIMEROS_PASOS = [
  { a: "/empresas", icono: Building2, titulo: "Completá tu empresa", detalle: "Datos, sucursales y la ubicación para el fichado." },
  { a: "/legajos", icono: Users, titulo: "Cargá los legajos", detalle: "Uno por uno, con los datos de cada empleado." },
  { a: "/altas", icono: UserPlus, titulo: "Invitá a tu equipo", detalle: "Compartí el código para que cada uno cree su cuenta." },
];

function Campo({ id, etiqueta, error, ayuda, ...input }: { id: string; etiqueta: string; error?: string; ayuda?: string } & React.ComponentProps<typeof Input>) {
  return (
    <div>
      <Label htmlFor={id}>{etiqueta}</Label>
      <Input id={id} className={cn("mt-1.5", error && "border-destructive")} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} {...input} />
      {error ? <p id={`${id}-error`} className="mt-1 text-xs text-destructive">{error}</p> : ayuda && <p className="mt-1 text-xs text-muted-foreground">{ayuda}</p>}
    </div>
  );
}

const Aviso = ({ children }: { children: React.ReactNode }) => (
  <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{children}</p>
);

/** Alta pública de una empresa: datos → código por email y contraseña → adentro como administrador. */
export default function CrearEmpresa() {
  const [alta, setAlta] = useState<AltaEnCurso | null>(() => leerAlta());
  const [d, setD] = useState<DatosAltaEmpresa>(() => (alta
    ? { empresa: alta.empresa, cuit: alta.cuit, nombre: alta.nombre, email: alta.email, telefono: alta.telefono, terminos: true }
    : VACIO));
  const [paso, setPaso] = useState<"datos" | "codigo" | "listo">(alta ? "codigo" : "datos");
  const [codigo, setCodigo] = useState("");
  const [password, setPassword] = useState("");
  const [verClave, setVerClave] = useState(false);
  const [sitio, setSitio] = useState("");
  const [errores, setErrores] = useState<Errores>({});
  const [error, setError] = useState<string | null>(null);
  const [creada, setCreada] = useState(false);
  const [entro, setEntro] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [esperar, setEsperar] = useState(0);
  const inicio = useRef(Date.now());

  useEffect(() => {
    if (esperar <= 0) return;
    const t = setTimeout(() => setEsperar((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [esperar]);

  const limpiar = (k: string) => setErrores((x) => { const { [k]: _, ...resto } = x; return resto; });
  const set = <K extends keyof DatosAltaEmpresa>(k: K, v: DatosAltaEmpresa[K]) => { setD((x) => ({ ...x, [k]: v })); limpiar(k); };

  const pedirCodigo = async () => {
    setError(null);
    const e = validarAltaEmpresa(d) as Errores;
    setErrores(e);
    if (Object.keys(e).length) return;
    setEnviando(true);
    const { data, error: err } = await invocar<Respuesta>("alta-empresa", {
      action: "pedir", datos: d, sitio, segundos: Math.round((Date.now() - inicio.current) / 1000),
    });
    setEnviando(false);
    if (err || !data?.alta_id) {
      setErrores(data?.errores ?? {});
      setError(err ?? "No pudimos procesar el pedido. Probá de nuevo.");
      // El error está en un dato del primer paso (p. ej. al reenviar): se vuelve para corregirlo
      if (data?.errores) setPaso("datos");
      return;
    }
    const nueva: AltaEnCurso = {
      id: data.alta_id, empresa: d.empresa.trim(), cuit: d.cuit, nombre: d.nombre.trim(), email: d.email.trim().toLowerCase(), telefono: d.telefono, pedidoAt: Date.now(),
    };
    guardarAlta(nueva);
    setAlta(nueva);
    setCodigo("");
    setPaso("codigo");
    setEsperar(ESPERA_REENVIO);
    window.scrollTo({ top: 0 });
  };

  const crear = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setError(null);
    const e: Errores = {};
    if (!/^\d{6}$/.test(codigo)) e.codigo = "El código tiene 6 números";
    const pw = problemaPasswordAlta(password);
    if (pw) e.password = pw;
    setErrores(e);
    if (Object.keys(e).length || !alta) return;
    setEnviando(true);
    const { data, error: err } = await invocar<Respuesta>("alta-empresa", { action: "crear", alta_id: alta.id, codigo, password });
    if (err) {
      setEnviando(false);
      setErrores(data?.errores ?? {});
      setCreada(!!data?.creada);
      // Si el mensaje ya está al lado del campo no se repite abajo
      setError(data?.errores ? null : err);
      return;
    }
    borrarAlta();
    const { error: errLogin } = await supabase.auth.signInWithPassword({ email: alta.email, password });
    setEnviando(false);
    setEntro(!errLogin);
    setPassword("");
    setPaso("listo");
    window.scrollTo({ top: 0 });
  };

  const corregir = () => { borrarAlta(); setPaso("datos"); setError(null); setErrores({}); setCreada(false); };

  return (
    <div className="min-h-screen bg-background px-4 py-8">
      <div className="mx-auto w-full max-w-lg space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <MarcaLockup className="h-28" />
          <h1 className="text-xl font-semibold">
            {paso === "listo" ? `¡Listo! ${alta?.empresa} ya está en TotalRH` : paso === "codigo" ? "Confirmá tu email" : `Probá TotalRH gratis ${DIAS_PRUEBA} días`}
          </h1>
          {paso === "datos" && <p className="text-sm text-muted-foreground">Todos los módulos activos. No pedimos tarjeta.</p>}
        </div>

        {paso === "datos" && (
          <form className="space-y-4 rounded-2xl border bg-card p-5 shadow-sm" noValidate onSubmit={(ev) => { ev.preventDefault(); pedirCodigo(); }}>
            <Campo id="empresa" etiqueta="Nombre de la empresa" autoComplete="organization" maxLength={120} autoFocus
              value={d.empresa} onChange={(e) => set("empresa", e.target.value)} error={errores.empresa} />
            <Campo id="cuit" etiqueta="CUIT" inputMode="numeric" maxLength={13} placeholder="30-12345678-9"
              value={d.cuit} onChange={(e) => set("cuit", e.target.value)} error={errores.cuit} ayuda="De la empresa o tuyo, si sos monotributista." />
            <Campo id="nombre" etiqueta="Tu nombre y apellido" autoComplete="name" maxLength={120}
              value={d.nombre} onChange={(e) => set("nombre", e.target.value)} error={errores.nombre} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="email" etiqueta="Email" type="email" autoComplete="email" autoCapitalize="none" maxLength={255} placeholder="vos@empresa.com.ar"
                value={d.email} onChange={(e) => set("email", e.target.value)} error={errores.email} />
              <Campo id="telefono" etiqueta="Teléfono (opcional)" type="tel" autoComplete="tel" maxLength={40}
                value={d.telefono} onChange={(e) => set("telefono", e.target.value)} error={errores.telefono} />
            </div>
            {/* Campo trampa: una persona no lo ve ni llega con el teclado; los bots lo completan */}
            <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
              <label htmlFor="dato-extra">No completar</label>
              <input id="dato-extra" name="dato-extra" tabIndex={-1} autoComplete="off" value={sitio} onChange={(e) => setSitio(e.target.value)} />
            </div>
            <div>
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm">
                <Checkbox checked={d.terminos} onCheckedChange={(v) => set("terminos", v === true)} className="mt-0.5" aria-label="Acepto los términos y la política de privacidad" />
                <span>
                  Acepto los <Link to="/terminos" target="_blank" className="text-primary underline underline-offset-2">términos del servicio</Link> y
                  la <Link to="/privacidad" target="_blank" className="text-primary underline underline-offset-2">política de privacidad</Link> en nombre de la empresa.
                </span>
              </label>
              {errores.terminos && <p className="mt-1 text-xs text-destructive">{errores.terminos}</p>}
            </div>
            {error && <Aviso>{error}</Aviso>}
            <Button type="submit" className="h-11 w-full gap-2" disabled={enviando}>
              {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <>Enviarme el código<ArrowRight className="h-4 w-4" /></>}
            </Button>
          </form>
        )}

        {paso === "codigo" && alta && (
          <form className="space-y-4 rounded-2xl border bg-card p-5 shadow-sm" noValidate onSubmit={crear}>
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <span>Te enviamos un email a <b className="text-foreground break-all">{alta.email}</b>. Puede demorar un minuto; si no lo ves, revisá el correo no deseado.</span>
            </p>
            <div>
              <Label htmlFor="codigo">Código de 6 números</Label>
              <Input id="codigo" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus placeholder="000000" aria-invalid={!!errores.codigo}
                className={cn("mt-1.5 h-12 text-center text-2xl font-semibold tracking-[0.4em]", errores.codigo && "border-destructive")}
                value={codigo} onChange={(e) => { setCodigo(e.target.value.replace(/\D/g, "")); limpiar("codigo"); }} />
              {errores.codigo && <p className="mt-1 text-xs text-destructive">{errores.codigo}</p>}
            </div>
            {/* Para que el navegador guarde la contraseña con el email correcto */}
            <input type="text" name="username" autoComplete="username" value={alta.email} readOnly hidden />
            <div>
              <Label htmlFor="password">Elegí tu contraseña</Label>
              <div className="relative mt-1.5">
                <Input id="password" type={verClave ? "text" : "password"} autoComplete="new-password" aria-invalid={!!errores.password}
                  className={cn("pr-10", errores.password && "border-destructive")} value={password} onChange={(e) => { setPassword(e.target.value); limpiar("password"); }} />
                <button type="button" onClick={() => setVerClave((v) => !v)} aria-label={verClave ? "Ocultar contraseña" : "Mostrar contraseña"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground">
                  {verClave ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className={cn("mt-1 text-xs", errores.password ? "text-destructive" : "text-muted-foreground")}>
                {errores.password ?? `Al menos ${PASSWORD_MINIMO} caracteres, con letras y números.`}
              </p>
            </div>
            {error && <Aviso>{error}</Aviso>}
            {creada ? (
              <Button asChild className="h-11 w-full"><Link to="/login" onClick={borrarAlta}>Ir a iniciar sesión</Link></Button>
            ) : (
              <Button type="submit" className="h-11 w-full" disabled={enviando}>
                {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : "Crear mi empresa"}
              </Button>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <Button type="button" variant="link" className="h-auto p-0" onClick={corregir} disabled={enviando}>Corregir mis datos</Button>
              <Button type="button" variant="link" className="h-auto p-0" onClick={pedirCodigo} disabled={enviando || esperar > 0}>
                {esperar > 0 ? `Reenviar código en ${esperar} s` : "Reenviar código"}
              </Button>
            </div>
          </form>
        )}

        {paso === "listo" && (
          <div className="space-y-4">
            <p className="flex items-start gap-2 rounded-2xl border border-success/30 bg-success/10 p-4 text-sm">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-success" />
              <span>Tenés {DIAS_PRUEBA} días de prueba con todos los módulos. {entro ? "Ya entraste como administrador: empezá por acá." : "Ingresá con tu email y la contraseña que elegiste."}</span>
            </p>
            {entro && PRIMEROS_PASOS.map((p) => (
              <Link key={p.a} to={p.a} className="flex items-center gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-primary">
                <p.icono className="h-5 w-5 shrink-0 text-primary" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{p.titulo}</span>
                  <span className="block text-xs text-muted-foreground">{p.detalle}</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </Link>
            ))}
            <Button asChild className="h-11 w-full"><Link to={entro ? "/muro" : "/login"}>{entro ? "Ir al inicio" : "Iniciar sesión"}</Link></Button>
          </div>
        )}

        {paso === "datos" && (
          <div className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
            <Link to="/login" className="hover:text-foreground">¿Tu empresa ya usa TotalRH? <span className="text-primary">Iniciá sesión</span></Link>
            <Link to="/" className="flex items-center gap-1.5 hover:text-foreground"><ArrowLeft className="h-4 w-4" />Volver al inicio</Link>
          </div>
        )}
      </div>
    </div>
  );
}
