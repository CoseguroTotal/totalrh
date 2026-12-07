# Tanda 8: Organización de Prueba B y batería de aislamiento

Fecha: 2026-12-07. Base de la Demo (Lovable Cloud).

## Organización de Prueba B

- Se creó con `docs/multiempresa/org_prueba_b.sql`. Se borra con `docs/multiempresa/borrar_org_prueba_b.sql`, que se ensayó: borra todo en una vuelta y la Demo queda igual.
- Ids fijos con prefijo `b0000000`.
- 3 cuentas (admin, rrhh, empleado), con emails en `@prueba-b.invalid` y **sin contraseña**.
- Empresa, sucursal, 3 empleados y un feriado propio.
- Una fichada, un comunicado con comentario, un evento, una tarea, un memorándum, un grupo, una encuesta y un chat de grupo con mensaje.
- Solicitudes de vacaciones y de permiso.
- La empleada cumple años en 3 días, para que se note si las celebraciones se filtran a la Demo.
- Lo que crean las personas se cargó simulando su sesión, así pasó por RLS y triggers. El memorándum salió #1, la numeración por organización de la tanda 7.

## Batería en la base (plan §9, puntos 1 a 4)

Todo corrió dentro de un bloque que se deshace al final, así que no quedó nada en la base.

**Resultado: 775 chequeos de tablas, 0 fallas.**

### Tabla por tabla
Se probaron 5 personas: admin y empleado de la Demo, y admin, rrhh y empleada de B. Cada una contra las 52 tablas con `organizacion_id`:
- el `select` de filas de la otra organización da 0;
- el `update` y el `delete` afectan 0 filas.

### Insert con la organización ajena
- Un feriado que el admin de la Demo carga con el id de B queda en la Demo.
- Una tarea que la admin de B carga con el id de la Demo queda en B.

### Claves foráneas compuestas
Se rechazan con 23503 las cargas que apuntan a un empleado de la otra organización:
- vacaciones, memorándum y novedad de la Demo a la empleada de B;
- sanción de B a un empleado de la Demo;
- liquidación de la Demo a la empleada de B.

### Archivos
En los 7 buckets, nadie ve, modifica ni sube archivos en la carpeta de la otra organización.
- El borrado directo por SQL lo bloquea Supabase. Por la API de Storage rige la misma política restrictiva, que es `ALL`.
- `logos-empresas` es público por diseño: quien tenga el enlace ve el logo.

### Funciones, como admin de la Demo
No devuelven nada de B:
- `chat_directorio`, `muro_perfiles` y `muro_celebraciones`;
- `get_users_with_roles`, `grupos_listado` y `chat_mis_conversaciones`;
- `terminal_ultimas_fichadas`, `muro_lecturas_resumen` y `mis_organizaciones`.

Rechazan los objetos de B:
- `muro_lecturas_detalle` y `encuesta_publicar`;
- `encuesta_responder` y `encuesta_resultados`;
- `chat_iniciar_directa` y `chat_crear_grupo` con alguien de B;
- `muro_confirmar_lectura`, `guardar_liquidacion` y `cambiar_organizacion`.

### Funciones, como admin y empleada de B
- El directorio muestra solo a sus 2 compañeros.
- Ven solo la celebración de B y solo su grupo.
- No ven perfiles de la Demo.

### Notificaciones
- Un evento, un comunicado y una encuesta publicados en la Demo generaron 30 avisos, todos en la Demo.
- Un evento en B generó 2, los dos en B.
- Ninguno cruzó de organización.

### Revisión del catálogo
`multiempresa_revision()` da 0 filas.

## Hallazgo y arreglo

**`es_admin_grupo` no miraba la organización del grupo.** Un moderador (admin o rrhh) de la Demo resultaba admin del grupo de B. Con eso, `grupo_agregar_masivo` le dejaba sumar a los empleados de B a ese grupo. No filtraba datos de B, pero era una escritura desde otra organización.

**Arreglo:** migración `20261207120000_multiempresa_t8_admin_grupo.sql`. Exige que el grupo sea de la organización actual. Vuelta atrás en `vuelta_atras_t8.sql`.

**Ensayo del arreglo:**
- El admin de la Demo sobre el grupo de B da false, y el agregado masivo se rechaza con 42501.
- Sobre sus grupos de la Demo sigue en true.
- La admin de B sigue pudiendo sumar gente; la empleada de B, no.
- La revisión da 0.

Las demás funciones que usan `muro_es_moderador`, `es_admin_grupo`, `es_miembro_grupo` o `chat_es_participante` ya filtran por organización, o quedan cubiertas por la política restrictiva.

## Advisors de seguridad

El conector de Supabase no tiene acceso al proyecto de Lovable Cloud, así que se corrieron por SQL las mismas comprobaciones. No hay hallazgos nuevos de multiempresa. Lo que aparece es anterior o es así por diseño:
- **RLS sin políticas en `push_config`, `push_suscripciones` y `demo_codigos`:** solo las usa el servidor.
- **Sin `search_path` fijo en `nuevo_codigo_registro`, `soporte_email` y `es_soporte`:** son de octubre y no son `security definer`.
- **`storage_org` ejecutable por anon:** la necesita la política restrictiva de Storage, y solo traduce una ruta a un id de organización.
- **Extensión `pg_net` en `public`.**
- **Bucket público `logos-empresas`.**

## Pendiente
- Funciones edge (plan §9.5):
  - la terminal de A no reconoce un rostro de B;
  - un QR de A no sirve en B;
  - un código de registro de B da de alta en B.
- Recorrido en el navegador como B, y el selector de organización con una cuenta en las dos.

Las dos cosas necesitan que las cuentas de B tengan contraseña.
