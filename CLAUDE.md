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
1. **Windows** (en curso): código + contraseña, SPAKE2 ligado a DTLS, aceptación manual, permisos en Rust,
   pantalla a 30 img/s, ratón y teclado, archivos, modo administrador, pruebas y GitHub Actions.
2. **Interfaz**: pulido visual, accesibilidad e idiomas.
3. **Android**.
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
