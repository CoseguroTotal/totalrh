# Plan técnico · Etapa 2: alta de empresas, prueba gratis e importación

Fecha: 2026-12-07. Sigue a `PLAN_MULTIEMPRESA_ETAPA1.md`. Esta etapa es la que permite vender a varias empresas desde la misma instalación.

## 1. Decisiones tomadas

| Tema | Decisión |
|---|---|
| Prueba gratis | 30 días. Alcanza para cargar el personal, fichar un mes y hacer una liquidación completa. |
| Alta de empresa | Automática, con el email verificado por código. Soporte ve las altas en un panel y puede suspender una. |
| Al vencer la prueba sin contratar | Acceso bloqueado hasta contratar. Los datos se conservan. |

## 2. Punto de partida

- **Etapa 1 completa en la base.** Aislamiento por organización en 52 tablas, funciones, archivos y edge functions; selector de organización; batería de pruebas con 0 fallas.
  - Pendiente: probar las edge functions y el navegador como la Organización de Prueba B. Las cuentas de B necesitan contraseña.
- **La demo comparte una organización.** Cada interesado que pide la demo recibe 6 cuentas (admin, RRHH, gerente, contador, empleado y terminal) dentro de "Grupo Demo".
  - Todos son admin de la misma organización, así que **cada interesado ve lo que cargan los demás**. Si uno prueba con un empleado real, su DNI queda a la vista de otros interesados.
  - Esto se resuelve en la tanda 5 y es la razón para no dejarla al final.
- **No hay importación de empleados.** Solo existen la de horarios y la del lector biométrico, y ninguna tiene plantilla para descargar.

## 3. Modelo

### 3.1 Organizaciones

Columnas nuevas en `organizaciones`:

| Columna | Para qué |
|---|---|
| `prueba_hasta timestamptz` | Fin de la prueba. NULL en las organizaciones contratadas. |
| `cuit text` | CUIT de la empresa que se registra (validado con dígito verificador). |
| `origen text` | `registro` (alta sola), `demo` (interesado de la demo) o `manual` (creada por soporte). |
| `contacto_email`, `contacto_nombre` | Quién la dio de alta, para soporte y para el cobro de la etapa 3. |
| `suspendida_motivo text` | Por qué soporte la suspendió. |

### 3.2 Cuándo una organización está habilitada

Una sola función decide: `org_habilitada(org)` es verdadera si la organización está `activa`, o en `prueba` con `prueba_hasta` en el futuro.

- **`org_vigente()`**, que usan todas las políticas restrictivas, devuelve NULL si la organización actual no está habilitada. Sin tocar ninguna de las 52 tablas, una organización vencida o suspendida deja de ver y de cargar datos: el bloqueo vive en la base, no solo en la pantalla.
- **Soporte** (`is_superadmin`) sigue entrando a una organización vencida, para ayudar o para exportarle los datos.
- **Las edge functions** (fichaje, alta de empleados, usuarios, avisos) usan `orgDeUsuario`, que también devuelve "sin organización" si no está habilitada.
- **`mi_organizacion_estado()`** le dice al frontend el estado, los días que quedan de prueba y si está bloqueada, para mostrar la pantalla correcta en vez de pantallas vacías.

### 3.3 Crear y borrar una organización

Dos funciones `security definer`, que solo puede ejecutar el servidor:

- **`crear_organizacion(nombre, cuit, origen, dias_prueba, admin_user_id)`** deja una organización lista para usar en una sola transacción:
  - la organización, con un slug único derivado del nombre;
  - la configuración, con su código de registro de empleados;
  - la empresa (razón social y CUIT) y una sucursal "Casa central";
  - los feriados nacionales del año y del siguiente, copiados de una tabla global `feriados_nacionales` que mantiene soporte;
  - la configuración de vacaciones y los conceptos de liquidación por defecto, copiados de plantillas globales;
  - la cuenta que se registró, como admin.
- **`borrar_organizacion(org)`** borra todos los datos de la organización, sus archivos y las cuentas que no pertenezcan a otra organización. Sale de `docs/multiempresa/borrar_org_prueba_b.sql`, que ya está probado.

### 3.4 Datos de ejemplo

`sembrar_datos_ejemplo(org)` carga en una organización nueva un juego fijo de datos ficticios:

- 12 empleados en 2 sucursales, con horarios;
- un mes de fichadas, con tardanzas y ausencias;
- vacaciones, comunicados en el muro, un evento y una encuesta;
- una liquidación cerrada.

Se usa para la demo de cada interesado. Opcionalmente sirve también para que una empresa recién registrada explore antes de cargar lo suyo, con un botón para borrarlos.

## 4. Alta de empresa (lo que ve el interesado)

1. **"Probá gratis 30 días"** en la landing abre `/crear-empresa`.
   - Pide nombre de la empresa, CUIT, nombre y email de quien la da de alta, y una contraseña elegida por él.
   - Hay que aceptar términos y privacidad.
2. **Le llega un código de 6 dígitos por email.** Al ingresarlo:
   - se crea la cuenta con la contraseña que eligió;
   - se crea la organización;
   - entra directo como admin.
3. **Primer ingreso: lista de pasos para arrancar.**
   - Completar la empresa y la ubicación de cada sucursal.
   - Importar empleados desde Excel.
   - Compartir el código de registro para que los empleados creen su cuenta.
   - Configurar el fichado.
4. **Aviso de vencimiento.** Una franja muestra "Te quedan N días de prueba", y a partir de los 7 días restantes suma un botón "Quiero contratar".
5. **Al vencer:** una pantalla "Tu prueba terminó" con el contacto para contratar. Los datos quedan guardados.

**Protección contra abuso.** Reusa lo que ya protege la demo (`demo-security`):
- límite de códigos por IP y por email;
- bloqueos temporales;
- registro de intentos;
- una sola prueba por CUIT y por email.

Además, un campo trampa (honeypot) y un tiempo mínimo de llenado. Cloudflare Turnstile queda como opción si aparecen bots: necesita una clave de tu cuenta.

## 5. Importación de empleados desde Excel

1. **"Descargar plantilla"** genera un Excel con:
   - las columnas: legajo, apellido, nombre, DNI, CUIL, fecha de ingreso, puesto, empresa, sucursal, email y teléfono;
   - una fila de ejemplo;
   - una hoja de instrucciones;
   - las listas de empresas y sucursales existentes.
2. **Al subirlo se muestra una vista previa con cada fila marcada.** Cada fila queda como "nuevo", "se actualiza" (mismo legajo o DNI) o "con error", con el motivo:
   - CUIL inválido;
   - DNI repetido en el archivo;
   - fecha mal escrita;
   - sucursal inexistente.
3. **Se importa con una función de la base** (`importar_empleados`) que vuelve a validar todo del lado del servidor y lo hace en una transacción: o entra todo lo válido, o nada.

**Horarios, con el mismo esquema** (lo pidió Rupont):
- la plantilla trae los empleados activos con su horario actual;
- la vista previa avisa los legajos que no existen;
- hoy esos legajos se saltean sin avisar.

Va también a Coseguro y Rupont como arreglo puntual, porque no depende de multiempresa.

## 6. Demo por interesado

- **`demo-verify-code`** crea una organización propia para cada interesado con `crear_organizacion(origen 'demo')` y `sembrar_datos_ejemplo`. Adentro crea las 6 cuentas por rol, igual que hoy.
- **`demo-cleanup`** borra la organización entera al vencer, con `borrar_organizacion`, en vez de borrar cuenta por cuenta.
- **"Grupo Demo"** queda como organización de soporte y vidriera. Los interesados que ya tienen cuentas ahí las conservan hasta que venzan, y no se crean más cuentas nuevas en ella.
- **Pase a cliente.** Si un interesado de la demo quiere contratar, soporte puede convertir su organización a `activa` (sin los datos de ejemplo) o crearle una nueva.

## 7. Panel de soporte

Una pantalla `/soporte/organizaciones`, solo para superadmin:
- la lista de organizaciones, con estado, origen, fin de la prueba, cantidad de empleados y usuarios, y último ingreso;
- acciones: extender la prueba, activar (contratada), suspender con motivo, reactivar y borrar (con doble confirmación);
- las altas de la última semana, para seguirlas.

El cobro (Mercado Pago, tramos por empleados) es de la etapa 3. Hasta entonces, "contratar" es que soporte la pase a `activa`.

## 8. Tandas

| # | Tanda | Riesgo |
|---|---|---|
| 0 | **Cerrar la etapa 1.** Funciones de fichaje y navegador como B; necesita las contraseñas de B. | Bajo |
| 1 | **Base:** columnas de organizaciones, `org_habilitada`, `org_vigente` con bloqueo, `mi_organizacion_estado`, `feriados_nacionales`, plantillas, `crear_organizacion` y `borrar_organizacion`. Se prueba con B vencida y suspendida. | Alto: si `org_vigente` se equivoca, una organización activa queda vacía. Va con vuelta atrás y ensayo. |
| 2 | **Frontend del estado:** franja de días de prueba, pantalla de prueba terminada y de organización suspendida. | Bajo |
| 3 | **Alta de empresa:** edge function `alta-empresa` (pedir código, verificar y crear), página `/crear-empresa`, emails y protección contra abuso. | Medio |
| 4 | **Arranque y Excel:** lista de pasos, importación de empleados con plantilla y vista previa, plantilla de horarios. | Medio |
| 5 | **Demo por interesado:** datos de ejemplo, `demo-verify-code` y `demo-cleanup` por organización. | Medio: toca la demo, que está abierta al público. Se prueba antes en horario de poco uso. |
| 6 | **Panel de soporte.** | Bajo |
| 7 | **Pruebas de punta a punta:** alta real con un email de prueba, vencimiento, suspensión, aislamiento entre dos altas nuevas y recorrido en el navegador. | — |

**Avance (2026-12-11).** Tandas 1 y 2 listas para aplicar. La tanda 1 suma que una organización bloqueada igual pueda escribirle a soporte (sólo su propia conversación), para pedir contratar desde la pantalla de bloqueo. Vuelta atrás: `docs/multiempresa/vuelta_atras_e2_t1.sql`, ensayada. Pendiente: el email a soporte (`send-email`) no sale desde una organización bloqueada; el aviso en la campanita de soporte sí.

**Avance (2026-12-14).** Tandas 1 y 2 aplicadas y publicadas en la Demo. Tanda 3 lista para aplicar, con vuelta atrás ensayada (`docs/multiempresa/vuelta_atras_e2_t3.sql`). Diferencias con la sección 4:
- La contraseña se elige junto con el código, no en el primer formulario: así no se guarda en ningún lado y, si en el celular se recarga la página al ir a leer el email, no se pierde el alta.
- Si el email ya tiene cuenta, la pantalla responde igual y el aviso va por email.
- `/login` deja de pedir el código de la demo: las empresas registradas y sus empleados tienen que poder entrar.
- `/terminos` y `/privacidad` son un borrador. Faltan razón social, CUIT y domicilio del responsable (`RESPONSABLE` en `src/pages/Legales.tsx`) y la revisión de un abogado.

Pendientes que salieron de esta tanda: recuperar la contraseña de un administrador sin ayuda de soporte, y mostrar el nombre de quien dio el alta mientras no tenga legajo (hoy se ve la primera parte del email).

Coseguro y Rupont siguen sin recibir los cambios multiempresa hasta la etapa 4. Solo reciben arreglos puntuales que no dependen de ella, como la plantilla de horarios.

**Avance (2026-12-14, tanda 4).** Tanda 3 aplicada y publicada en la Demo. Tanda 4 aplicada y publicada en la Demo: importación de empleados (`importar_empleados`), importación de horarios con plantilla y vista previa, primeros pasos en el Muro y nombre filtrado en los emails de la demo. Vuelta atrás: `docs/multiempresa/vuelta_atras_e2_t4.sql`. Decisiones:

- `importar_empleados` es `SECURITY DEFINER`: con las políticas evaluadas por fila, 900 altas tardaban 8 segundos (el límite por pedido). Elige la organización una vez y filtra todo por ella; 1.990 altas tardan 0,2 segundos.
- Una celda vacía nunca borra un dato. No se cambia el DNI de un legajo existente desde el Excel: se marca como error, porque casi siempre es otra persona.
- La importación de horarios no usa funciones nuevas en la base, así se puede llevar a Coseguro y Rupont sin migración.
- Los primeros pasos se ven sólo con la empresa en período de prueba, y sólo para administración y RRHH.

**Avance (2026-12-14, tanda 5).** Aplicada y publicada en la Demo, con un ensayo completo en la base real (deshecho). Falta un pedido de demo real, con su email. Migración `20261214210000_demo_por_interesado.sql`, vuelta atrás `docs/multiempresa/vuelta_atras_e2_t5.sql`, ambas ensayadas en una base local con todas las migraciones. Decisiones:

- `preparar_demo(lead, días)` crea la organización del interesado o le renueva el plazo. La creación y el vínculo con el interesado van en una sola transacción, así un doble clic no genera dos.
- `sembrar_datos_ejemplo` corre después de crear las cuentas, porque el Muro, las tareas y cinco de los doce legajos son de esas personas. El legajo 0001 lleva el nombre del interesado.
- El interesado se vincula con `demo_leads.org_demo` y no con `organizacion_id`: `borrar_organizacion` vacía toda tabla que tenga esa columna, y el contacto tiene que quedar.
- Al volver a pedir la demo antes de que se borre, se conserva lo cargado y cambian las contraseñas.
- Si soporte ya pasó la demo a cliente (`estado` distinto de `prueba`), pedir otro código no toca esa organización ni sus cuentas.
- La franja y la pantalla de vencimiento de una demo invitan a crear la empresa propia. No se ven los primeros pasos ni los días de prueba gratis.

**Avance (2026-12-15, tanda 6).** Aplicada y publicada en la Demo, con un ensayo de cada acción en la base real (deshecho). En la base de la Demo no hay ninguna cuenta con el email de soporte, así que nadie puede abrir el panel todavía: hay que crearla, y la contraseña la elige el dueño. Panel `/soporte/organizaciones`, con un enlace desde la bandeja de Consultas. Migración `20261215120000_panel_soporte.sql`, vuelta atrás `docs/multiempresa/vuelta_atras_e2_t6.sql`, ambas ensayadas en la base local. Decisiones:

- Tres funciones nuevas, sólo para soporte: `soporte_organizaciones()`, `soporte_cambiar_organizacion(org, acción, días, motivo)` y `soporte_altas_recientes(días)`. La base controla quién llama y cada pase de estado; la pantalla sólo muestra los botones posibles.
- **Extender** suma días al vencimiento (desde hoy, si ya venció). **Activar** la deja contratada, sin vencimiento. **Suspender** pide motivo. **Reactivar** vuelve a la prueba si le quedan días (o si es una demo); si no, queda contratada.
- **Borrar** va por `demo-admin`, porque los archivos se borran con la API de Storage. Pide escribir el nombre y tildar que no se puede deshacer, y la función lo vuelve a controlar. Una contratada se suspende antes de borrarla. Grupo Demo no se cambia ni se borra desde el panel.
- **Cambio respecto de la sección 6: una demo no se pasa a cliente.** Sus cuentas tienen emails inventados y sus datos son de ejemplo. El interesado crea su empresa desde "Probá gratis" (la pantalla de demo vencida ya lo invita) y soporte activa esa empresa; la demo se borra sola al vencer.
- El borrado de archivos pasó a `_shared/organizacion-borrar.ts`, compartido por `demo-cleanup` y `demo-admin`. Hay que desplegar las dos.

**Avance (2026-12-16, tanda 7).** Pruebas de punta a punta y optimización. Aplicada y publicada en la Demo; con la base ya optimizada se repitió la prueba de punta a punta (deshecha) y dio igual. **La etapa 2 queda completa en la Demo.**

- **Pruebas en la base real (deshechas):** dos altas nuevas con `crear_organizacion` (174 ms), aislamiento entre ellas (B no ve, no cambia, no borra ni carga nada en A), vencimiento (A queda bloqueada pero puede escribir a soporte), soporte extiende A y suspende B, y borrado sin restos. Todo dio lo esperado.
- **Base:** migración `20261216120000_optimizacion_base.sql`, vuelta atrás `docs/multiempresa/vuelta_atras_e2_t7.sql`.
  - 63 índices para claves foráneas que no tenían, y se quitan dos índices repetidos.
  - 149 políticas calculan el usuario y su rol una vez por consulta, no una vez por fila. Las originales quedan en `multiempresa_respaldo.politicas_e2_t7`.
  - Ensayo en la base real: 640 combinaciones de cuenta y tabla sin ninguna diferencia, y leer todas las tablas pasó de 34,6 a 2,0 segundos. En la base local: 864 combinaciones con escrituras, sin diferencias, y la vuelta atrás deja las políticas idénticas.
  - `search_path` fijo en `es_soporte`, `nuevo_codigo_registro` y `soporte_email`.
- **Navegador:** el lector de QR (zxing) y jsPDF se descargan recién al usarlos (Autogestión pasó de 491 kB a 38 kB). Las bibliotecas base van en archivos propios (`base-react`, `base-supabase`, `base-query`), que el navegador guarda entre publicaciones; el archivo principal bajó de 819 kB a 384 kB.
- **Cambio de contraseña:** los errores de "contraseña actual" se muestran en castellano.
- Sin cambios en seguridad: todas las tablas tienen RLS, las funciones `SECURITY DEFINER` tienen `search_path` fijo y no hay políticas de escritura abiertas. Quedan como detalles menores `pg_net` en el esquema `public` (no se puede mover) y `storage_org` ejecutable sin sesión (sólo devuelve un id de organización).

Orden para aplicar: migración, después `demo-verify-code` y `demo-cleanup`, después publicar. La versión anterior de las funciones sigue andando con la migración aplicada.

El botón para cargar o borrar datos de ejemplo en una empresa recién registrada queda para más adelante.

## 9. Cosas a definir más adelante (no bloquean)

- **Límite de empleados durante la prueba.** Por ahora, sin límite.
- **Términos y privacidad para empresas.** Hoy hay textos pensados para la Demo; para vender hace falta una versión con los datos del responsable y el tratamiento de datos de empleados de terceros (Ley 25.326).
- **Dominio por empresa** (`empresa.totalrh.com.ar`). No hace falta: todas entran por totalrh.com.ar y la organización sale de la cuenta.
