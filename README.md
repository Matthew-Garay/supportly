<div align="center">

<img src="app-icon.svg" alt="Logo de Supportly" width="88">

# Supportly

**Soporte remoto para Windows, gratuito y de código abierto. Una persona dicta un código y una contraseña; la otra los escribe y, si la primera acepta, ve y controla su pantalla.**

Windows &nbsp;·&nbsp; Tauri y Rust &nbsp;·&nbsp; WebRTC cifrado &nbsp;·&nbsp; Sin cuentas ni telemetría

[Descargar](https://matthew-garay.github.io/supportly/) · [Versiones](https://github.com/Matthew-Garay/supportly/releases/latest)

</div>

<br>

## Usarlo

**Quien recibe ayuda**
1. Abre Supportly y dicta su **código** (9 números) y su **contraseña** (6 caracteres), o pulsa
   *Copiar código y contraseña*.
2. Cuando alguien se conecta, aparece un aviso con el nombre de quien llama y una advertencia contra
   estafas. Elige si permite ratón y teclado y si permite recibir archivos, y pulsa **Permitir**
   (si no responde en 30 s, se rechaza solo).
3. Durante la sesión ve un panel pequeño, siempre visible, para quitar o devolver permisos, chatear,
   compartir otra pantalla (si tiene varias) y **Terminar sesión**.

**Quien ayuda**
1. Escribe código y contraseña y pulsa **Conectar**. Los equipos a los que ya se conectó aparecen en
   **Recientes** (solo nombre y código, nunca la contraseña): un clic rellena el código.
2. Ve la pantalla y la controla. Barra flotante arriba: *Atajos* (Administrador de tareas, Win+R…),
   *Archivo* (hasta 300 MB, llegan a `Descargas\Supportly`), *Chat*, *Pantalla completa*
   y *Desconectar*.

La interfaz sigue el tema claro u oscuro de Windows.

**Desde Android (para ayudar)**
Instala `Supportly-Android.apk` (Android 7 o superior). El teléfono solo puede ayudar: no comparte su
pantalla todavía. En la sesión: toque = clic, mantener = clic derecho, mantener y arrastrar = arrastrar,
dos dedos = rueda, pellizcar = acercar la imagen. El botón *Teclado* abre el teclado del teléfono
(ñ, acentos, borrar y Enter).

## Seguridad

- **La contraseña nunca viaja.** Los dos equipos ejecutan SPAKE2 (curva Ed25519, crate `spake2`)
  en Rust. Quien no conoce la contraseña no obtiene la clave y no puede probar contraseñas sin
  conexión.
- **Protección contra intermediarios**, incluido el servidor de señalización: cada lado firma con
  HMAC-SHA256 (clave SPAKE2) las huellas DTLS de la conexión de datos y de la de vídeo. WebRTC cifra
  con esas huellas; si alguien las sustituye, la firma no cuadra y la sesión se corta. La imagen se
  envía en negro hasta que se verifican las huellas de la conexión de vídeo.
- 5 intentos fallidos (contraseña o firma) bloquean las conexiones durante 5 minutos.
- Una sesión a la vez. Tiempos límite: saludo 20 s, aceptación 30 s, verificación de la imagen 30 s.
- La contraseña cambia sola al terminar cada sesión.
- **Los permisos los decide Rust.** El ratón y el teclado remotos y la recepción de archivos se
  rechazan en Rust si el cliente no los permite. Dar un permiso se rechaza durante 2,5 s después de
  cualquier acción remota, para que el técnico no pueda pulsar a distancia el interruptor del panel.
  Al terminar se sueltan todas las teclas y botones.
- Sin código cargado de internet: PeerJS y las fuentes van dentro de la app y la política de
  seguridad (CSP) solo permite scripts propios.

## Límites conocidos

- **Ventanas de permisos de Windows (UAC):** se muestran en el *escritorio seguro*, que ninguna app
  de usuario puede ver ni pulsar. El técnico ve la pantalla en negro o congelada mientras están
  abiertas: quien recibe ayuda debe pulsar *Sí* o *No*. El botón **Abrir como administrador**
  sí permite controlar programas que ya se ejecutan como administrador (Administrador de tareas,
  regedit, instaladores).
- **Conexión retransmitida (TURN):** no existe un servidor TURN público y gratuito que funcione sin
  cuenta (Open Relay de Metered dejó de funcionar en 2026). Sin TURN, la conexión directa falla
  entre algunas redes (p. ej. datos móviles en los dos lados o redes de empresa). Si tienes un TURN,
  añádelo en `src/network.js`.
- **Varios monitores:** con más de uno, Windows muestra su selector para elegir qué pantalla
  compartir. Si dos monitores tienen exactamente el mismo tamaño, el control del ratón se asume en
  el principal.
- **SmartScreen:** el ejecutable no está firmado; Windows avisará de "editor desconocido".
- Solo con alguien delante: no hay acceso sin supervisión.

## Configurar la red

Todo está en [`src/network.js`](src/network.js): servidor PeerJS y servidores STUN/TURN.

## Compilar

Requisitos: Rust estable, Node.js 20+, y en Windows las Build Tools de Visual Studio (C++).

```
npm ci
npm test              # gestos táctiles (node) y pruebas de Rust (SPAKE2, permisos, teclado, monitores, archivos)
npx tauri build       # src-tauri/target/release/supportly.exe y el instalador en bundle/nsis
node tools/e2e.mjs src-tauri/target/debug/supportly.exe capturas   # prueba completa con dos ventanas (tras cargo build)
npx tauri android build --apk --target aarch64 armv7 x86_64   # APK (necesita SDK, NDK y keystore.properties propio)
node tools/e2e-android.mjs src-tauri/target/debug/supportly.exe   # emulador como técnico contra Windows (ver cabecera)
```

GitHub Actions compila en cada envío a `main` y publica como artefactos el instalador y la versión
portable.

## Licencia

[MIT](LICENSE). Incluye PeerJS (MIT) y las fuentes Atkinson Hyperlegible (SIL Open Font License).

## Contacto

<div align="center">

<a href="https://matthew-garay.github.io/supportly/" title="Página del proyecto"><img src="assets/contact/web.svg" alt="Página del proyecto" width="52" height="52"></a>&nbsp;&nbsp;&nbsp;&nbsp;<a href="https://github.com/Matthew-Garay" title="GitHub"><img src="assets/contact/github.svg" alt="GitHub" width="52" height="52"></a>&nbsp;&nbsp;&nbsp;&nbsp;<a href="https://www.linkedin.com/in/matthewgarayperez/" title="LinkedIn"><img src="assets/contact/linkedin.svg" alt="LinkedIn" width="52" height="52"></a>&nbsp;&nbsp;&nbsp;&nbsp;<a href="mailto:1911.garay.perez@gmail.com" title="Gmail"><img src="assets/contact/gmail.svg" alt="Gmail" width="52" height="52"></a>

</div>

<br>

---

<div align="center">

<sub><b>Supportly</b> &nbsp;·&nbsp; Versión 0.1.0 &nbsp;·&nbsp; <a href="LICENSE">Licencia MIT</a></sub>

</div>
