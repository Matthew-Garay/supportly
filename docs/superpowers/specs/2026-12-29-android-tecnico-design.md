# Supportly en Android: atender desde el celular (fase 3A)

## Intención
El dueño quiere dar soporte a clientes con PC Windows desde su teléfono Android. Después (fase 3B) vendrá
lo contrario: dar soporte a un Android. Esta fase solo cubre al **técnico en Android**.

## Objetivos
- La misma app Supportly compilada para Android (APK instalable a mano), con la misma seguridad
  (SPAKE2 en Rust ligado a las huellas DTLS) y el mismo protocolo: el cliente Windows no cambia.
- Ver la pantalla del PC a pantalla completa y controlarla con gestos táctiles; teclado del teléfono con ñ y acentos.
- APK en la página de descargas.

## No objetivos
- Recibir ayuda en Android (3B: necesita captura nativa MediaProjection + WebRTC nativo + servicio de
  accesibilidad; el WebView de Android no tiene getDisplayMedia).
- Play Store (fase 5). iOS.

## Antiobjetivos
- Romper o cambiar el comportamiento en Windows.
- Que un toque caiga en otro sitio del PC (con o sin zoom).

## Enfoques
1. **Elegido: la app Tauri 2 compilada para Android**, mismo repo y mismo frontend. Reutiliza red, SPAKE2 y la interfaz.
2. Página web en Chrome: descartada (código cargado de internet, va contra las reglas; SPAKE2 está en Rust).
3. App nativa Kotlin: descartada (reescribirlo todo).

## Diseño
- **Rust:** `main.rs` pasa a `lib.rs` con `run()` y `#[cfg_attr(mobile, tauri::mobile_entry_point)]`;
  `main.rs` solo llama a `run()`. Lo propio de escritorio (argumentos de WebView2, tamaño de ventana,
  compact/fullscreen/attention, administrador, SendInput) queda tras `cfg(desktop)`/`cfg(windows)`;
  en Android esos comandos no hacen nada o devuelven error. PAKE y la configuración son comunes.
- **Detección en JS:** `IS_ANDROID` (user agent). En Android: se oculta "Tu equipo", la red se registra
  igual (PeerJS necesita un ID propio) pero toda conexión entrante se rechaza con el motivo nuevo
  `unsupported` ("Ese equipo no puede recibir ayuda todavía").
- **Gestos sobre el vídeo** (solo puntero táctil; el ratón sigue como hoy):
  - toque = clic izquierdo en ese punto; mantener ~500 ms = clic derecho;
  - mantener y arrastrar = botón pulsado mientras se mueve (arrastrar ventanas, seleccionar);
  - dos dedos en vertical/horizontal = rueda; pellizcar = zoom local de la imagen (1×–5×) y desplazar con dos dedos.
  - El zoom es una transformación CSS del vídeo; `videoPoint` usa `getBoundingClientRect`, que ya incluye la
    transformación, así que el punto enviado sigue siendo exacto.
- **Teclado:** botón que enfoca un campo oculto; cada carácter escrito se envía como `{k:'ch'}`;
  Retroceso y Enter como `kd/ku` (Backspace, Enter). El campo se vacía tras cada envío.
- **Barra:** la flotante actual, solo iconos en móvil, más el botón Teclado. Archivo solo si el selector
  de archivos del WebView funciona (se comprueba; si no, se oculta).
- **Diseño responsive:** la vista de inicio ya pasa a una columna por debajo de 760 px.

## Pruebas
- Emulador Android (imagen ya instalada en el PC) como técnico contra Supportly Windows en este PC:
  conexión, vídeo, toque en el punto exacto (comprobado con el cursor del PC), zoom, teclado.
- `cargo test` y la prueba de dos ventanas en Windows siguen pasando.
- El dueño prueba en su teléfono real.

## Decisiones del constructor
- Umbrales de gestos (500 ms, 10 px de tolerancia) y límites de zoom.
- Si el emulador no puede ejecutarse en este PC, se prueba con lo posible y se dice qué faltó.
