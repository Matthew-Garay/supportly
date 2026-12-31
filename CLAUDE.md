# Supportly — reglas del proyecto

App de soporte remoto tipo TeamViewer, gratuita y de código abierto (MIT).

## Reglas
- Tauri 2 + Rust.
- Sin servidor propio, sin cuentas, sin abrir puertos y sin programas extra. Conexión WebRTC + PeerJS, con
  STUN/TURN públicos, configurables en un solo archivo: `src/network.js`.
- Sin telemetría ni código cargado de internet. Todo el código y las fuentes van dentro de la app; la CSP
  solo permite scripts propios.
- Nada simulado. No decir que algo funciona si no se probó; anotar qué se probó y cómo.
- Antes de programar cada fase, verificar en la documentación actual que sea viable.
- Commits directos a `main`, con la identidad noreply de GitHub del autor y sin coautoría de IA.

## Fases
1. **Windows** (hecha, v0.1.0): código + contraseña, SPAKE2 ligado a DTLS, aceptación manual, permisos en Rust,
   pantalla a 30 img/s, ratón y teclado, archivos, modo administrador, pruebas y GitHub Actions.
2. **Interfaz**: pulido visual, accesibilidad e idiomas.
3. **Android**.
   - 3A (hecha, v0.2.0): el teléfono AYUDA a un PC. Gestos en `src/gestures.js` (probados con node), teclado por
     campo oculto con diferencias, zoom local con transform CSS. Conexiones entrantes rechazadas con `unsupported`.
   - 3B (pendiente): el teléfono RECIBE ayuda. El WebView de Android no tiene getDisplayMedia: hace falta
     MediaProjection + WebRTC nativo + AccessibilityService (dispatchGesture); Play Store pone condiciones a esto.
4. **macOS y Linux**.
5. **Publicación**: firma de código, web y distribución.

## Fase 1: decisiones y límites verificados
- Captura: `getDisplayMedia` de WebView2. Con un monitor se comparte sin selector (`--use-fake-ui-for-media-stream`);
  con varios, Windows muestra su selector. `--auto-select-desktop-capture-source` dejó de funcionar en WebView2 159.
  La captura nativa en Rust (xcap + JPEG) se midió en 17 img/s: peor, descartada por ahora.
- TURN: Open Relay (openrelay.metered.ca) está muerto (DNS a 192.0.2.1, sin candidatos relay, comprobado
  2026-12-23). No hay TURN público sin cuenta: por defecto solo STUN; el TURN propio se pone en `src/network.js`.
- Ventanas UAC: van en el escritorio seguro de Windows; ninguna app de usuario puede verlas ni pulsarlas.
- Pruebas: `cargo test` (Rust). Las pruebas de extremo a extremo con dos ventanas se ejecutan a mano en
  Windows (ver README); no hay que inyectar teclado en el escritorio de quien programa.

## Android: compilar y probar
- Variables: `ANDROID_HOME`, `NDK_HOME` (NDK 27.2.12479018), `JAVA_HOME` (JDK 23 funciona con Gradle 9.9).
- `npx tauri android build --apk --target aarch64 armv7 x86_64`. Necesita el script `"tauri": "tauri"` en package.json.
- Firma: `src-tauri/gen/android/keystore.properties` (fuera de git) apunta a `C:\Users\matth\.supportly-firma\`.
  Sin esa clave no se pueden publicar actualizaciones que se instalen encima: hay que guardarla.
- Prueba: emulador AVD `supportly` + `adb forward tcp:9401 localabstract:webview_devtools_remote_<pid>` +
  `node tools/e2e-android.mjs src-tauri/target/debug/supportly.exe` (el cliente Windows registra, no ejecuta).
- El primer arranque de un emulador recién creado congela apps del sistema (carga > 20): no es un fallo nuestro.

