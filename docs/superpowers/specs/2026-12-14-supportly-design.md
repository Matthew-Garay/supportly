# Supportly — diseño corto (fase 1 de CLAUDE.md)

## Intención
Soporte remoto sencillo para Windows, sin Electron, que funcione bien. Sustituye a HelpTunnel
(`C:\Matthew Garay Proyectos\Puente`, Electron), que queda intacto como respaldo.
Nombre: "RayoDesk" (elegido el 2026-12-15; antes Echamano y ManoDesk). Sin uso encontrado en web ni GitHub; falta revisar marca (IMPI) y dominio.

## Objetivos (v1)
- Código de 9 dígitos + contraseña de 6 caracteres.
- Quien recibe ayuda acepta, puede quitar el control y terminar la sesión cuando quiera.
- Ver y controlar la pantalla (ratón y teclado).
- Chat.

## No objetivos (v1)
Archivos, portapapeles, sonido, temas/acentos, lista de equipos, modos de calidad, varios monitores,
acceso sin nadie delante, macOS/Linux.

## Anti-objetivos
Que haga falta un servidor propio; que pese como Electron; perder la seguridad de HelpTunnel
(contraseña nueva tras cada sesión, bloqueo 5 min tras 5 intentos fallidos).

## Enfoques
1. **Tauri 2 (Rust + WebView2 del sistema)** — elegido. Reutiliza la interfaz y la conexión
   PeerJS/WebRTC de HelpTunnel; solo se reescribe en Rust lo que hacía Electron (config, SendInput).
2. Rust + Slint nativo (plan de `remote-support-app`): reescribir video, WebRTC e interfaz; semanas.
3. Asistencia rápida de Windows: no hace falta programar, pero no es una app propia.

## Cómo se construye
- `src/` web (HTML/CSS/JS) tomado de `Puente/src/renderer`, recortado a v1; PeerJS empaquetado local.
- Captura: `getDisplayMedia` con selección automática de pantalla completa (como RustDesk: sin selector de Windows; el consentimiento es el aviso «Permitir»).
  Validado el 2026-12-15 con dos copias en el mismo equipo (imagen, ratón, chat, permisos).
- `src-tauri/`: comandos `get_config`, `set_config` (JSON en AppData, misma validación que
  `Puente/src/main.js`) y `send_input` (SendInput, portado de `Puente/src/input-win.js`).
- Señalización: red pública de PeerJS + STUN públicos, como hoy.
- Entrega: `.exe` portable e instalador NSIS con `tauri build`.

## Lo que queda al constructor
Mapa exacto de coordenadas con escalado DPI, recorte concreto de `app.js`, textos de la interfaz.
