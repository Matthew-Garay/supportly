# Supportly Android (técnico) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Compilar Supportly para Android como técnico: ver y controlar un PC Windows con gestos y el teclado del teléfono.

**Architecture:** Mismo proyecto Tauri 2: el núcleo Rust pasa a `lib.rs` (entrada móvil), lo de escritorio queda tras `cfg`. El frontend detecta Android, oculta "Tu equipo", rechaza conexiones entrantes y traduce gestos táctiles a los mismos eventos `{t:'in'}` que ya usa el ratón.

**Tech Stack:** Tauri 2, Rust (targets Android), Android SDK/NDK, JS sin dependencias, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-29-android-tecnico-design.md`

## Global Constraints
- El cliente Windows y el protocolo (PROTOCOL = 2) no cambian; Windows debe comportarse igual que antes.
- Sin dependencias JS nuevas; sin código cargado de internet (CSP actual).
- Umbrales: clic derecho al mantener 500 ms; tolerancia de movimiento 10 px; zoom 1×–5×.
- Motivo de rechazo nuevo: `unsupported` → "Ese equipo no puede recibir ayuda todavía."
- El keystore de firma nunca se sube al repo.

## Review Focus
- Toque con zoom aplicado: el punto enviado debe coincidir con el punto tocado (prueba en `videoPoint` con transformación, tarea 4).
- Dos dedos que empiezan a la vez con un dedo ya en "mantener": no debe quedar el botón del PC pulsado (tarea 4: `cancel` suelta el botón).
- Teclado del teléfono con autocorrección que reemplaza palabras: solo se envían inserciones; borrar = Backspace (tarea 5).
- Girar el teléfono durante la sesión: el vídeo se reajusta y los puntos siguen exactos (tarea 6, prueba manual en emulador).
- Conexión entrante a un Android: el otro lado ve el mensaje claro, no un fallo genérico (tarea 3).

---

### Task 1: Núcleo Rust compilable para móvil
**Files:** Create `src-tauri/src/lib.rs`; Modify `src-tauri/src/main.rs`, `src-tauri/Cargo.toml`
**Interfaces:** Produces `supportly_lib::run()`; crate `[lib] name = "supportly_lib", crate-type = ["staticlib","cdylib","rlib"]`.
- [ ] Mover todo `main.rs` a `lib.rs` como `pub fn run()` con `#[cfg_attr(mobile, tauri::mobile_entry_point)]`; `main.rs` = `fn main() { supportly_lib::run() }` con `windows_subsystem` igual que hoy.
- [ ] En `setup`: argumentos de WebView2, tamaño, centrado y `additional_browser_args` solo `#[cfg(desktop)]`; en móvil `WebviewWindowBuilder::new(app,"main",default).build()`.
- [ ] `compact`, `fullscreen`, `attention`: cuerpo de escritorio tras `#[cfg(desktop)]`, en móvil `Ok(())`.
- [ ] Run `cargo test` → 14 passed. Run `cargo build` y `node tools/e2e.mjs …` → mismas líneas que antes.
- [ ] Commit.

### Task 2: Proyecto Android y APK que arranca
**Files:** Create `src-tauri/gen/android/**` (generado; revisar .gitignore actual, que excluye `src-tauri/gen`)
- [ ] Instalar NDK (sdkmanager), targets `aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`, fijar `ANDROID_HOME`, `NDK_HOME`, `JAVA_HOME` (JBR de Android Studio o JDK 17/21).
- [ ] `npx tauri android init`; decidir si `gen/android` se versiona (sí: lo necesita CI y los cambios de manifiesto; quitarlo del .gitignore).
- [ ] `npx tauri android build --debug --target x86_64` → APK; instalar en el emulador con `adb install`; la app abre y muestra "Listo para recibir…/Conectando".
- [ ] Commit.

### Task 3: Modo Android en la interfaz
**Files:** Modify `src/app.js`, `src/index.html`, `src/style.css`
**Interfaces:** Produces `const IS_ANDROID: boolean`; `body.android` clase CSS; motivo `DENIED.unsupported`.
- [ ] `IS_ANDROID = /Android/i.test(navigator.userAgent)`; en `init` añade `document.body.classList.add('android')`.
- [ ] CSS: `.android .mine { display:none }`, home a una columna, status abajo.
- [ ] `handleIncoming`: si `IS_ANDROID`, `deny(conn,'unsupported')` al abrir; `DENIED.unsupported` con el texto de Global Constraints.
- [ ] Verificar en Windows con la prueba de dos ventanas (sin cambios) y en emulador (inicio sin "Tu equipo").
- [ ] Commit.

### Task 4: Gestos táctiles y zoom
**Files:** Create `src/gestures.js`, `tools/gestures.test.mjs`; Modify `src/app.js`, `src/index.html` (script antes de app.js)
**Interfaces:** Produces `window.Gestures.create({ holdMs=500, slop=10, now=()=>performance.now(), setTimer, clearTimer }) -> { down(id,x,y), move(id,x,y), up(id,x,y), cancel() }` que llama a `on(action)` con acciones:
`{type:'click',x,y,b:0}`, `{type:'press',x,y,b}` / `{type:'drag',x,y}` / `{type:'release',x,y,b}`, `{type:'wheel',dy,dx}`, `{type:'zoom',scale,cx,cy}`, `{type:'pan',dx,dy}`.
- [ ] Tests (`node --test tools/gestures.test.mjs`): toque corto → `click`; mantener 500 ms sin moverse → `press b:2` + `release b:2` al soltar; mantener y mover >10 px → `press b:0`, `drag…`, `release b:0`; dos dedos en paralelo → `wheel`; dos dedos que se separan → `zoom` con scale>1; segundo dedo durante un `press` → `release` antes de cualquier `wheel`/`zoom`; mover >10 px antes de 500 ms con un dedo → nada se pulsa (es desplazamiento si hay zoom: `pan`).
- [ ] Implementar `gestures.js` hasta pasar.
- [ ] Cablear en `app.js` solo para `pointerType==='touch'` (el ratón sigue igual): acciones → `sendIn` con `videoPoint`; `zoom/pan` → `transform: translate() scale()` del vídeo (limitado a 1–5×), reinicio al terminar la sesión. Test manual: con zoom 3× tocar una esquina del PC y comprobar que el cursor del PC cae ahí.
- [ ] Commit.

### Task 5: Teclado del teléfono
**Files:** Modify `src/index.html` (botón `#btn-kbd` en la barra + `<input id="kbd-sink">` oculto), `src/app.js`, `src/style.css`
- [ ] Botón visible solo en `.android`; al pulsar enfoca `#kbd-sink`.
- [ ] `beforeinput`: `insertText` → `sendIn({k:'ch',ch})` por carácter; `deleteContentBackward` → `kd/ku Backspace`; `insertLineBreak`/Enter → `kd/ku Enter`; vaciar el campo después.
- [ ] Prueba en emulador: escribir `ñ á ü @` en el Bloc de notas del PC (ventana de prueba, no el escritorio del dueño).
- [ ] Commit.

### Task 6: Prueba de punta a punta, APK de publicación y descarga
**Files:** Modify `docs/index.html`, `README.md`, `.github/workflows/build.yml` (opcional, si compila en CI), `.gitignore` (keystore)
- [ ] Emulador (técnico) ↔ Supportly Windows (cliente) en este PC: conecta, vídeo, toque exacto, zoom, giro, teclado, desconectar.
- [ ] Keystore propio fuera del repo; `npx tauri android build --apk` firmado (arm64 + armv7 + x86_64 o universal).
- [ ] Subir `Supportly-Android.apk` a una release nueva; botón en la página de descargas; README.
- [ ] Commit, push, comprobar descarga.
