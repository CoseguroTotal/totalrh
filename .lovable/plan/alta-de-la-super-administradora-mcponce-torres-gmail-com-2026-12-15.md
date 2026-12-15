# Alta de la super administradora mcponce.torres@gmail.com

## Situación actual (verificada)

- El sistema ya reconoce ese email como super administradora: panel de soporte, lista de organizaciones, pedidos de demo y acceso aun a organizaciones suspendidas. No hay que cambiar ninguna regla.
- Hoy no existe ninguna cuenta con ese email.
- Para poder entrar, la cuenta necesita pertenecer a una organización. Elegiste Grupo Demo, con rol Administrador.
- El alta pública de empresas rechaza ese email a propósito, así que la cuenta sólo puede crearse desde el backend.

## Qué voy a hacer

1. Crear la cuenta con ese email, ya confirmada, con una contraseña provisoria generada al azar.
2. Darle el rol Administrador en Grupo Demo y dejar esa organización como la seleccionada.
3. Enviarle la contraseña provisoria por email a esa misma casilla, con el remitente que ya usa la app. La contraseña no se muestra en este chat ni queda guardada en ningún archivo.
4. Comprobar en la base que la cuenta existe, que tiene un solo rol (Administrador en Grupo Demo) y que el sistema la reconoce como soporte.
5. Borrar la herramienta de un solo uso que usé para crearla.

## Qué tiene que hacer ella

- Entrar con su email y la contraseña provisoria que le llega por correo.
- Cambiarla enseguida. Hoy el cambio de contraseña está en Autogestión → Clave; voy a confirmar que una cuenta administradora sin legajo llega a esa pantalla y, si no llega, te aviso antes de tocar nada.

## Qué no cambia

- Ninguna pantalla, regla de permisos ni dato de las otras organizaciones.
- Los demás usuarios de Grupo Demo.

## Detalles técnicos

- Función de backend temporal `alta-soporte`, de un solo uso: email fijo en el código (`SOPORTE_EMAIL` de `_shared/soporte.ts`), protegida por un secreto generado para esta ocasión, idempotente (si la cuenta ya existe no hace nada).
- Usa `auth.admin.createUser` con `email_confirm: true`, inserta en `user_roles` (`role = admin`, `organizacion_id = de000000-0000-4000-8000-000000000001`) y en `usuario_organizacion_activa`.
- Envía el correo con el mismo mecanismo que `alta-empresa` (remitente de `configuracion_grupo`).
- Tras verificar: se elimina la función desplegada, su carpeta en `supabase/functions/` y el secreto. No queda migración ni cambio de esquema.
- Si el envío del correo falla, la cuenta se revierte (se borra) y te informo el error, para no dejar una cuenta con una contraseña que nadie conoce.
