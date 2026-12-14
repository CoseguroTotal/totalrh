import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { DIAS_PRUEBA, TERMINOS_VERSION } from "../../supabase/functions/_shared/alta-empresa-rules";

/**
 * Responsable del servicio. Los datos en null todavía no los definió el titular y no se muestran:
 * completalos antes de vender (Ley 25.326 y Ley 24.240 piden identificar al responsable).
 * Al cambiar estos textos hay que actualizar TERMINOS_VERSION.
 */
const RESPONSABLE: { nombre: string; email: string; razonSocial: string | null; cuit: string | null; domicilio: string | null } = {
  nombre: "Sky Studio",
  email: "info@skystudio.ar",
  razonSocial: null,
  cuit: null,
  domicilio: null,
};

type Seccion = { t: string; p: string[] };

const TERMINOS: Seccion[] = [
  { t: "Qué es TotalRH", p: [
    "TotalRH es un sistema web de gestión de personal. Estos términos rigen el uso del servicio por parte de la empresa que se registra y de las personas a las que les da acceso.",
    "Quien crea la cuenta declara que puede actuar en nombre de la empresa y que los datos que informa son verdaderos.",
  ] },
  { t: "Prueba gratis", p: [
    `La prueba dura ${DIAS_PRUEBA} días corridos desde el alta, sin costo y sin pedir un medio de pago. Se permite una por CUIT.`,
    "Al terminar, si la empresa no contrató, el acceso se bloquea. Los datos se conservan para que pueda retomarlos al contratar, o pedir una copia o su eliminación.",
  ] },
  { t: "Contratación y precio", p: [
    "Pasar a un plan pago es una decisión de la empresa: la prueba no se convierte sola en un servicio pago ni genera cargos.",
    "El precio y las condiciones se informan y se aceptan antes de contratar.",
  ] },
  { t: "Uso de la cuenta", p: [
    "La empresa decide quién entra y con qué permisos, y responde por el uso que esas personas hacen del sistema. Cada usuario tiene que cuidar su contraseña y no compartirla.",
    "No está permitido usar el servicio para actividades ilegales, cargar datos sin derecho a hacerlo, intentar acceder a información de otras empresas ni afectar el funcionamiento del sistema. Ante un incumplimiento podemos suspender la cuenta.",
  ] },
  { t: "Los datos son de la empresa", p: [
    "La información que carga la empresa le pertenece. La usamos únicamente para prestar el servicio, según la política de privacidad.",
    "La empresa puede pedir en cualquier momento una copia de sus datos o que los eliminemos.",
  ] },
  { t: "Cálculos y obligaciones laborales", p: [
    "Las liquidaciones, vacaciones y demás cálculos son una herramienta de ayuda. La empresa es responsable de revisarlos con su contador o asesor y de cumplir con sus obligaciones laborales, impositivas y de la seguridad social.",
  ] },
  { t: "Disponibilidad", p: [
    "Trabajamos para que el servicio esté siempre disponible, pero puede haber interrupciones por mantenimiento o por causas ajenas. Durante la prueba el servicio se ofrece tal como está.",
  ] },
  { t: "Cambios y ley aplicable", p: [
    "Si cambiamos estos términos de forma importante, lo avisamos por email o dentro del sistema antes de que entren en vigencia.",
    "Se aplican las leyes de la República Argentina.",
  ] },
];

const PRIVACIDAD: Seccion[] = [
  { t: "Quién es responsable de los datos", p: [
    "De los datos de contacto de quien registra la empresa (nombre, email, teléfono, empresa y CUIT), el responsable es quien presta TotalRH.",
    "De los datos del personal que la empresa carga en el sistema, la responsable es la empresa empleadora. TotalRH los trata por cuenta de ella y siguiendo sus instrucciones (art. 25 de la Ley 25.326).",
  ] },
  { t: "Qué datos se tratan", p: [
    "Del alta: los datos de contacto, la fecha y la versión de los términos aceptados y la dirección IP desde la que se pidió.",
    "Del personal, según los módulos que use la empresa: datos de identidad y contacto, del legajo y la relación laboral, fichadas con su ubicación, licencias, liquidaciones y comunicaciones internas.",
    "Algunos son sensibles, como los datos de salud de una licencia médica o los datos biométricos del fichado facial. La empresa tiene que cargarlos sólo si los necesita y con el consentimiento de la persona cuando corresponda.",
  ] },
  { t: "Para qué se usan", p: [
    "Para prestar el servicio, dar soporte, cuidar la seguridad (por ejemplo, limitar intentos de acceso) y contactar a quien registró la empresa sobre su cuenta o su prueba.",
    "No vendemos los datos ni los usamos para publicidad de terceros.",
  ] },
  { t: "Con quién se comparten", p: [
    "Con los proveedores que hacen funcionar el sistema: el alojamiento y la base de datos, y el envío de emails. Pueden tener servidores fuera de la Argentina y sólo usan los datos para prestar ese servicio.",
    "También con una autoridad competente, cuando una ley u orden judicial lo exija.",
  ] },
  { t: "Cómo se protegen", p: [
    "La información de cada empresa está aislada de las demás, viaja cifrada y sólo la ven los usuarios que la empresa autoriza, según su rol. Nuestro equipo de soporte accede sólo cuando hace falta para resolver un problema o un pedido de la empresa. Las contraseñas se guardan con un cifrado que no permite recuperarlas.",
  ] },
  { t: "Cuánto tiempo se guardan", p: [
    "Mientras la empresa use el servicio. Las altas que no se confirman con el código se eliminan después de una semana.",
    "Si la prueba termina sin contratar, los datos se conservan bloqueados hasta que la empresa contrate o pida eliminarlos.",
  ] },
  { t: "Tus derechos", p: [
    "Podés pedir el acceso, la corrección o la eliminación de tus datos. Si sos empleado de una empresa que usa TotalRH, hacé el pedido a tu empleador, que es el responsable de tu legajo.",
    "La Agencia de Acceso a la Información Pública, órgano de control de la Ley 25.326, recibe las denuncias y reclamos por incumplimiento de las normas de protección de datos personales.",
  ] },
];

/** Términos del servicio y política de privacidad para las empresas que se registran. */
export default function Legales({ doc }: { doc: "terminos" | "privacidad" }) {
  const esTerminos = doc === "terminos";
  const [a, m, d] = TERMINOS_VERSION.split("-");
  const datos = [
    RESPONSABLE.razonSocial, RESPONSABLE.cuit && `CUIT ${RESPONSABLE.cuit}`, RESPONSABLE.domicilio,
  ].filter(Boolean).join(" · ");
  return (
    <div className="min-h-screen bg-background px-4 py-10">
      <article className="mx-auto max-w-2xl space-y-8">
        <header className="space-y-2">
          <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />TotalRH</Link>
          <h1 className="text-2xl font-semibold sm:text-3xl">{esTerminos ? "Términos del servicio" : "Política de privacidad"}</h1>
          <p className="text-sm text-muted-foreground">Vigente desde el {d}/{m}/{a}</p>
        </header>
        {(esTerminos ? TERMINOS : PRIVACIDAD).map((s) => (
          <section key={s.t} className="space-y-2">
            <h2 className="text-lg font-medium">{s.t}</h2>
            {s.p.map((x) => <p key={x} className="text-sm leading-relaxed text-muted-foreground">{x}</p>)}
          </section>
        ))}
        <section className="space-y-2 rounded-xl border bg-card p-5">
          <h2 className="text-lg font-medium">Contacto</h2>
          <p className="text-sm text-muted-foreground">
            TotalRH es un servicio de {RESPONSABLE.nombre}{datos && ` (${datos})`}. Escribinos a{" "}
            <a href={`mailto:${RESPONSABLE.email}`} className="text-primary underline underline-offset-2">{RESPONSABLE.email}</a>.
          </p>
        </section>
        <p className="text-sm">
          <Link to={esTerminos ? "/privacidad" : "/terminos"} className="text-primary underline underline-offset-2">
            {esTerminos ? "Ver la política de privacidad" : "Ver los términos del servicio"}
          </Link>
        </p>
      </article>
    </div>
  );
}
