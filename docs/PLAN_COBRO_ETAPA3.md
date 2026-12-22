# Plan técnico · Etapa 3: cobro

**Proyecto:** TotalRH Demo (Lovable `dfcc6581…`, Supabase `dzplslzugrlwlrfjetjw`)
**Fecha:** 16/12/2026
**Objetivo:** que una empresa que se dio de alta sola pueda contratar y pagar TotalRH sin intervención de soporte, y que el sistema la habilite o la bloquee según sus pagos.

## 1. Decisiones (16/12/2026)

- **Medio de pago:** débito automático con una suscripción de Mercado Pago. La empresa carga la tarjeta una vez en Mercado Pago y se le cobra sola cada mes.
- **Precio:** tramos fijos por cantidad de empleados activos. Si la empresa crece, el mes siguiente pasa al tramo de arriba; si achica, al de abajo.
- **Facturas (ARCA):** manuales por ahora. El panel de soporte lista los pagos del mes con CUIT y monto, para hacerlas a mano o pasárselas al contador, y permite marcarlas como facturadas.
- **Gracia:** 15 días. Si un cobro falla o no llega, la empresa sigue trabajando 15 días con un aviso para actualizar el pago. Después se bloquea igual que una prueba vencida: los datos se conservan.
- **No hay etapa 4.** Coseguro y Rupont quedan como instalaciones propias, sin multiempresa ni cobro.

## 2. Qué ve cada uno

**La empresa (admin):**
- Durante la prueba, un aviso con los días que quedan y un botón **Contratar**.
- Una pantalla **Suscripción** con el tramo según sus empleados, el precio, el estado del débito, la fecha del próximo cobro y el historial de pagos.
- Al tocar **Contratar**, va a Mercado Pago, carga la tarjeta y vuelve a TotalRH. Cuando Mercado Pago confirma, la empresa pasa a **activa** y la prueba termina.
- Puede **cambiar la tarjeta** y **dar de baja** el débito con un botón. Con la baja, sigue habilitada hasta el fin del mes pagado.
- Con la empresa bloqueada (prueba vencida o sin pago), sólo ve la pantalla de bloqueo, que tiene el botón para contratar o regularizar.

**El público:** la página principal muestra los precios por tramo.

**Soporte:**
- Un editor de tramos y precios. Un cambio de precio se aplica a las suscripciones existentes desde el cobro siguiente, con aviso por email a cada empresa.
- En la lista de organizaciones, el estado de la suscripción y la fecha hasta la que está paga.
- Los **pagos del mes para facturar**: empresa, CUIT, monto, fecha y número de operación. Se pueden descargar en Excel y marcar como facturados con el número de factura.
- Las acciones de la etapa 2 siguen. **Activar** a mano sirve para clientes que pagan por fuera de Mercado Pago: quedan sin vencimiento de pago.

## 3. Modelo

### 3.1 Tablas nuevas

| Tabla | Para qué | Quién la ve | Quién la cambia |
|---|---|---|---|
| `cobro_tramos` | Tramos: desde, hasta (vacío = sin tope), precio mensual en pesos. | Cualquiera, también sin sesión, para mostrar precios. | Sólo soporte. |
| `suscripciones` | Una por organización: id de la suscripción de Mercado Pago, estado (`pendiente`, `autorizada`, `pausada`, `cancelada`), tramo, monto, email del pagador y próximo cobro. | El admin de esa organización y soporte. | Sólo el servidor. |
| `cobro_pagos` | Cada cobro: id del pago en Mercado Pago (único), monto, estado, fecha, período pagado, y si está facturado y con qué número. | El admin de esa organización y soporte. | El servidor; soporte sólo marca la factura. |
| `cobro_eventos` | Registro de cada aviso recibido de Mercado Pago, con su id único para no procesarlo dos veces. | Sólo soporte. | Sólo el servidor. |

### 3.2 Cambios en organizaciones

- Columna nueva `pago_hasta timestamptz`: hasta cuándo está pago el servicio. Vacía en las activadas a mano por soporte, que no vencen.
- **`org_habilitada`** suma una condición: una organización `activa` con `pago_hasta` está habilitada mientras `pago_hasta + 15 días` esté en el futuro. Como todas las políticas ya pasan por esa función, el bloqueo por falta de pago funciona en todas las tablas sin tocarlas.
- **`mi_organizacion_estado`** agrega: el estado del cobro (`al_dia`, `en_gracia`, `vencido`), los días de gracia que quedan y el próximo cobro, para que la pantalla muestre el aviso correcto.
- **`tramo_de_organizacion(org)`** cuenta los empleados activos y devuelve el tramo y el precio. El precio siempre lo calcula el servidor; nunca viene del navegador.

## 4. Funciones del servidor (edge functions)

La lógica pura va en `supabase/functions/_shared/cobro-rules.ts`, con pruebas: elegir el tramo, calcular el período pagado, verificar la firma, decidir el estado.

| Función | Qué hace |
|---|---|
| `cobro-suscribir` | Con la sesión del admin: calcula el tramo, crea la suscripción en Mercado Pago (o la reutiliza si quedó pendiente) y devuelve el link para cargar la tarjeta. También sirve para cambiar la tarjeta y para dar de baja. Funciona aunque la organización esté bloqueada: es la salida del bloqueo. |
| `cobro-webhook` | Recibe los avisos de Mercado Pago. Verifica la firma (`x-signature`, HMAC con el secreto del webhook), descarta los repetidos y **vuelve a consultar el estado real** en la API de Mercado Pago antes de tocar nada. Con un pago aprobado, registra el pago, extiende `pago_hasta` un mes y deja la organización `activa`. |
| `cobro-diario` | Una vez por día (pg_cron): recalcula el tramo de cada suscripción y, si cambió, actualiza el monto en Mercado Pago y avisa por email. Manda los avisos de gracia (días 1, 7 y 13) y de prueba por terminar (7, 3 y 1 días antes). |

**Secretos** (los carga la persona en Lovable → Cloud → Secrets; nunca pasan por el chat ni por Git):
- `MP_ACCESS_TOKEN`: el access token de la aplicación de Mercado Pago. Primero el de prueba, después el de producción.
- `MP_WEBHOOK_SECRET`: la clave secreta de los webhooks, de la misma aplicación.

## 5. Seguridad

- El navegador nunca manda el monto ni el tramo: los calcula el servidor con los empleados reales.
- Ninguna cuenta de una empresa puede escribir en `suscripciones`, `cobro_pagos` ni `pago_hasta`. Sólo el servidor y, para la factura, soporte. Las pruebas verifican que un admin **no puede** cambiarse el `pago_hasta` ni el estado.
- El webhook no confía en lo que recibe: valida la firma y consulta a Mercado Pago. Un aviso falso o repetido no cambia nada.
- El id de la organización viaja como `external_reference` de la suscripción, y el webhook confirma que coincida con la suscripción guardada.
- Los datos de la tarjeta nunca pasan por TotalRH: los carga la empresa en Mercado Pago.

## 6. Tandas

| # | Tanda | Necesita de vos |
|---|---|---|
| 1 | **Base:** tablas, `pago_hasta`, gracia en `org_habilitada`, `tramo_de_organizacion`, estado del cobro, editor de tramos para soporte. Ensayo local y en la base real deshecho. | Nada. |
| 2 | **Servidor:** `_shared/cobro-rules.ts` con pruebas, `cobro-suscribir`, `cobro-webhook`, `cobro-diario`. Ensayo con la API de Mercado Pago simulada. | Nada. |
| 3 | **Pantallas:** Suscripción, avisos de prueba y de gracia, bloqueo con "Contratar", precios en la página principal, pagos para facturar en soporte, textos legales de contratación y baja. | Los precios de cada tramo. |
| 4 | **Prueba con Mercado Pago de prueba:** una suscripción completa con usuarios y tarjetas de prueba de Mercado Pago, aprobada, rechazada, baja y cambio de tramo. | Crear la aplicación en Mercado Pago Developers, cargar los dos secretos de prueba y hacer el pago de prueba en Mercado Pago. |
| 5 | **Salida a producción:** secretos de producción, webhook apuntando a la Demo, y un primer cobro real chico. | Cargar los secretos de producción. |

## 7. Pendiente de decidir

- **Precios por tramo.** Propuesta de tramos: hasta 10, 11 a 25, 26 a 50, 51 a 100 y más de 100 empleados. Hasta tener precios, el botón **Contratar** no aparece.
- Si los precios incluyen IVA o se suma aparte.
- Si se ofrece un descuento por pago anual (sería un link de pago aparte; no entra en este plan).

## 8. Avance

**Tanda 1 (16/12/2026): base del cobro.** Aplicada en la Demo el 17/12/2026 (Lovable `0044_cobro_base`, idéntica al archivo; tipos regenerados). Verificado: revisión 0, RLS en las 4 tablas, 5 tramos en 0, Grupo Demo `sin_cobro` y la prueba `prueba`, ambas habilitadas; anon no ejecuta ninguna función de cobro y authenticated no ejecuta las de servicio. Sin cambios en pantallas, no hizo falta publicar. Migración `20261217120000_cobro_base.sql`, vuelta atrás `docs/multiempresa/vuelta_atras_e3_t1.sql`.

- Tablas `cobro_tramos` (5 tramos sin precio), `suscripciones`, `cobro_pagos` y `cobro_eventos`. Las empresas no las leen directo: ven lo suyo con `mi_cobro()`, que sólo puede usar el admin y que funciona aunque la empresa esté bloqueada.
- `cobro_pagos` usa `organizacion_ref` y guarda nombre y CUIT: al borrar una organización, los pagos quedan para la contabilidad.
- Una organización con débito activo no se puede borrar (primero hay que cancelarlo en Mercado Pago), ni activar a mano.
- Al autorizar el débito en prueba, la empresa pasa a activa, paga hasta el fin de la prueba y conserva los días gratis; el primer cobro de Mercado Pago es ese día. Si falla, tiene la gracia.
- Un pago aprobado extiende un mes desde `pago_hasta` si está dentro de la gracia (el período sigue alineado con el día de cobro), o desde hoy si ya estaba bloqueada. Un aviso repetido no extiende dos veces; una devolución no descuenta sola.
- Con la baja del débito, la empresa sigue hasta el fin del mes pagado más los 15 días de gracia.
- **Ensayo local:** circuito completo (prueba → débito → pagos → gracia → bloqueo → pago tarde), 11 intentos de una empresa de tocar el cobro (todos rechazados), soporte, borrado, y la vuelta atrás deja las funciones idénticas.
- **Ensayo en la base real (deshecho):** migración en 223 ms, revisión 0, Grupo Demo y las organizaciones actuales siguen habilitadas igual, el mismo circuito dio lo esperado, y leer todas las tablas con una cuenta por rol tardó 2,2 s (antes 2,5 s).

**Tanda 2 (17/12/2026): servidor.** Desplegada en la Demo el 22/12/2026 (las cinco funciones y el cron `cobro-diario-daily`, 12:00 UTC). Verificado: sin sesión responden 401, el webhook sin secreto responde 500 y no toca nada. Sin precio en el tramo, `cobro-diario` no manda avisos de prueba.

- `_shared/cobro-rules.ts`: reglas puras (estados de Mercado Pago, firma `x-signature`, lectura de avisos, quién puede contratar, inicio del cobro, días de gracia y de prueba, emails). `_shared/cobro-mp.ts`: cliente de la API y la lógica (contratar, sincronizar, cobros, baja, ajuste de monto) sobre una interfaz `CobroDb`; `_shared/cobro-db.ts` la implementa con Supabase.
- `cobro-suscribir` (sesión del admin; acciones `contratar`, `sincronizar`, `baja`). El monto sale del tramo; del navegador sólo el email de la cuenta de Mercado Pago (por defecto, el del admin). Reutiliza un pendiente igual; si cambió el email o el precio, lo cancela y crea otro. Freno de 20 s entre intentos. Sólo devuelve links `https://` de Mercado Pago.
- `cobro-webhook` (`verify_jwt = false` en `supabase/config.toml`): firma con `MP_WEBHOOK_SECRET`, descarta repetidos con `cobro_eventos`, vuelve a consultar a Mercado Pago y acepta sólo suscripciones guardadas con la misma `external_reference`. Si falla responde 500 y el evento queda abierto para el reintento. Si un cobro llega antes que la autorización, primero sincroniza la suscripción (así no se pierden días de prueba).
- `cobro-diario` (cron de Lovable, como `demo-cleanup`, una vez por día): sincroniza los débitos, ajusta el monto si cambió el tramo o el precio (con email), y manda los avisos de gracia (días 1, 7, 13) y de prueba (7, 3, 1 días antes), una sola vez cada uno.
- Borrar una organización (soporte o limpieza de demos) primero cancela su débito en Mercado Pago; si no puede, no borra. `demo-admin` suma la acción `cancelar_debito` para soporte.
- **Pruebas:** `src/test/cobro.test.ts` (22). **Ensayo integrado:** la lógica real contra la base local con las migraciones reales y un Mercado Pago simulado, 31 comprobaciones (contratar, firma inválida, autorización, cobro, repetidos, rechazo, gracia, devolución, cambio de tramo, suscripción ajena, cobro antes que la autorización, Mercado Pago caído, baja, borrado, recontratar vencida).
- **Para desplegar:** las tres funciones nuevas, más `demo-admin` y `demo-cleanup` (usan el borrado nuevo), y el cron diario de `cobro-diario`. Sin los secretos de Mercado Pago, `cobro-suscribir` responde un error genérico y el webhook 500; no cambia nada para las empresas.
- **Queda para la tanda 3:** que el panel de soporte cancele el débito antes de suspender o dar de baja a mano (hoy `soporte_cambiar_organizacion` no lo impide; Mercado Pago seguiría cobrando y el pago quedaría registrado sin reactivarla). Una prueba vencida que autoriza el débito tiene la gracia mientras se hace el primer cobro: si ese cobro falla, se bloquea a los 15 días.
