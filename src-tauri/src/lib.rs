// Núcleo común de escritorio y Android (en Android la entrada la pone Tauri con mobile_entry_point).

mod input;
mod pake;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use input::{Ev, Input, Rect};
use pake::Pake;
use std::time::Instant;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{Manager, State, WebviewWindow};
#[cfg(desktop)]
use tauri::{LogicalSize, PhysicalPosition, UserAttentionType};

#[derive(Serialize, Deserialize, Default, Clone)]
struct Config {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
}

fn config_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let mut dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    // Segundo perfil en el mismo equipo, para probar dos copias a la vez: SUPPORTLY_PROFILE=b
    if let Ok(p) = std::env::var("SUPPORTLY_PROFILE") {
        if !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric()) {
            dir.push(p);
        }
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("config.json"))
}

/// Lo que llega de la ventana se valida aquí: código de 9 dígitos y nombre corto.
fn clean(mut c: Config) -> Config {
    if !(c.id.len() == 9 && c.id.bytes().all(|b| b.is_ascii_digit())) {
        c.id.clear(); // la ventana genera uno nuevo
    }
    c.name = c.name.trim().chars().take(40).collect();
    if c.name.is_empty() {
        let user = std::env::var("USERNAME").unwrap_or_default();
        let mut chars = user.chars();
        c.name = match chars.next() {
            Some(f) => f.to_uppercase().chain(chars).take(40).collect(),
            None => "Equipo".into(),
        };
    }
    c
}

#[tauri::command]
fn load_config(app: tauri::AppHandle) -> Result<Config, String> {
    let saved = std::fs::read_to_string(config_path(&app)?).ok();
    Ok(clean(saved.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()))
}

#[tauri::command]
fn save_config(app: tauri::AppHandle, config: Config) -> Result<Config, String> {
    let c = clean(config);
    let json = serde_json::to_string_pretty(&c).map_err(|e| e.to_string())?;
    std::fs::write(config_path(&app)?, json).map_err(|e| e.to_string())?;
    Ok(c)
}

/// Elige el monitor que se está compartiendo por su tamaño (el de la captura), prefiriendo el principal.
// shortcut: con dos monitores del mismo tamaño se asume el principal; si molesta, preguntar el monitor en la ventana.
#[tauri::command]
fn start_input(window: WebviewWindow, state: State<Mutex<Input>>, width: f64, height: f64) -> Result<(), String> {
    let rect = |m: &tauri::Monitor| Rect { x: m.position().x as f64, y: m.position().y as f64, w: m.size().width as f64, h: m.size().height as f64 };
    let monitors: Vec<Rect> = window.available_monitors().map_err(|e| e.to_string())?.iter().map(rect).collect();
    let primary = window.primary_monitor().ok().flatten().map(|m| rect(&m));
    let chosen = input::pick_rect(&monitors, primary, width, height).ok_or("no hay monitor")?;
    let mut input = state.lock().map_err(|e| e.to_string())?;
    input.release_all();
    input.rect = Some(chosen);
    Ok(())
}

/// El cliente cambia sus permisos. Si el técnico acaba de mover el ratón, no se pueden ampliar
/// (error "remote"): así no puede devolverse el control pulsando el interruptor a distancia.
#[tauri::command]
fn set_perms(state: State<Mutex<Input>>, control: bool, files: bool) -> Result<(), String> {
    let mut input = state.lock().map_err(|e| e.to_string())?;
    input.set_perms(control, files, Instant::now()).map_err(String::from)
}

/// Fin de sesión: quita todos los permisos y suelta teclas y botones.
#[tauri::command]
fn end_session(state: State<Mutex<Input>>, pake: State<Mutex<Pake>>) {
    if let Ok(mut input) = state.lock() {
        input.end();
    }
    if let Ok(mut p) = pake.lock() {
        p.clear();
    }
}

#[tauri::command]
fn send_input(state: State<Mutex<Input>>, ev: Ev) {
    if let Ok(mut input) = state.lock() {
        input.remote(ev, Instant::now());
    }
}

// ---------- SPAKE2 (ver pake.rs). La clave nunca sale de Rust. ----------
#[tauri::command]
fn pake_start(pake: State<Mutex<Pake>>, password: String, tech: bool) -> Result<String, String> {
    if password.chars().count() > 64 {
        return Err("contraseña demasiado larga".into());
    }
    Ok(B64.encode(pake.lock().map_err(|e| e.to_string())?.start(&password, tech)))
}

#[tauri::command]
fn pake_finish(pake: State<Mutex<Pake>>, msg: String) -> Result<(), String> {
    let bytes = B64.decode(msg.as_bytes()).map_err(|_| "mensaje no válido")?;
    pake.lock().map_err(|e| e.to_string())?.finish(&bytes)
}

#[tauri::command]
fn pake_confirm(pake: State<Mutex<Pake>>, label: String, fps: Vec<String>) -> Result<String, String> {
    Ok(B64.encode(pake.lock().map_err(|e| e.to_string())?.confirm(&label, &fps)?))
}

#[tauri::command]
fn pake_verify(pake: State<Mutex<Pake>>, label: String, fps: Vec<String>, tag: String) -> bool {
    let Ok(tag) = B64.decode(tag.as_bytes()) else { return false };
    pake.lock().map(|p| p.verify(&label, &fps, &tag)).unwrap_or(false)
}

#[tauri::command]
fn monitor_count() -> i32 {
    #[cfg(windows)]
    unsafe {
        windows_sys::Win32::UI::WindowsAndMessaging::GetSystemMetrics(80) // SM_CMONITORS
    }
    #[cfg(not(windows))]
    1
}

/// Panel pequeño, siempre visible, abajo a la derecha, mientras a uno le ayudan.
#[tauri::command]
fn compact(window: WebviewWindow, on: bool) -> Result<(), String> {
    #[cfg(mobile)]
    let _ = (window, on); // en el teléfono la ventana es la pantalla entera
    #[cfg(desktop)]
    {
    let r = |e: tauri::Error| e.to_string();
    if on {
        window.unmaximize().map_err(r)?;
        window.set_size(LogicalSize::new(380.0, 600.0)).map_err(r)?;
        if let Some(m) = window.current_monitor().map_err(r)? {
            let area = m.work_area();
            let size = window.outer_size().map_err(r)?;
            let margin = (16.0 * m.scale_factor()) as i32;
            window
                .set_position(PhysicalPosition::new(
                    area.position.x + area.size.width as i32 - size.width as i32 - margin,
                    area.position.y + area.size.height as i32 - size.height as i32 - margin,
                ))
                .map_err(r)?;
        }
        window.set_always_on_top(true).map_err(r)?;
    } else {
        window.set_always_on_top(false).map_err(r)?;
        window.set_size(LogicalSize::new(980.0, 620.0)).map_err(r)?;
        window.center().map_err(r)?;
    }
    }
    Ok(())
}

#[tauri::command]
fn fullscreen(window: WebviewWindow, on: bool) -> Result<(), String> {
    #[cfg(desktop)]
    return window.set_fullscreen(on).map_err(|e| e.to_string());
    #[cfg(mobile)]
    {
        let _ = (window, on);
        Ok(())
    }
}

/// Trae la ventana al frente y hace parpadear la barra de tareas.
#[tauri::command]
fn attention(window: WebviewWindow) {
    #[cfg(mobile)]
    let _ = window;
    #[cfg(desktop)]
    {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.request_user_attention(Some(UserAttentionType::Informational));
    }
}

/// ¿La app corre como administrador? Hace falta para que el técnico pueda usar ventanas con permisos elevados.
#[tauri::command]
fn is_admin() -> bool {
    #[cfg(windows)]
    unsafe {
        windows_sys::Win32::UI::Shell::IsUserAnAdmin() != 0
    }
    #[cfg(not(windows))]
    false
}

/// Vuelve a abrir la app como administrador (Windows pide confirmación) y cierra esta copia.
#[tauri::command]
fn relaunch_admin(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let wide = |s: &std::ffi::OsStr| s.encode_wide().chain(Some(0)).collect::<Vec<u16>>();
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let (verb, file) = (wide("runas".as_ref()), wide(exe.as_os_str()));
        let r = unsafe {
            windows_sys::Win32::UI::Shell::ShellExecuteW(
                std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), 1,
            )
        };
        // Más de 32 = se abrió. Si la persona dijo «No» en Windows, seguimos como estábamos.
        if r as isize <= 32 {
            return Err("Windows no dio permiso de administrador.".into());
        }
        app.exit(0);
    }
    Ok(())
}

fn downloads_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().download_dir().map_err(|e| e.to_string())?.join("Supportly"))
}

/// Nombre de archivo seguro en Windows: sin rutas, caracteres prohibidos ni nombres reservados.
fn safe_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let mut s: String = base
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c })
        .take(180)
        .collect();
    while s.ends_with(['.', ' ']) {
        s.pop();
    }
    if s.is_empty() {
        s = "archivo".into();
    }
    let stem = s.split('.').next().unwrap_or("").to_ascii_lowercase();
    let reserved = ["con", "prn", "aux", "nul"].contains(&stem.as_str())
        || ((stem.starts_with("com") || stem.starts_with("lpt")) && stem.len() == 4 && stem.as_bytes()[3].is_ascii_digit());
    if reserved {
        s.insert(0, '_');
    }
    s
}

/// Guarda un archivo recibido en Descargas\Supportly sin pisar otro. Cuerpo = bytes; nombre en la cabecera x-name.
#[tauri::command]
fn save_file(app: tauri::AppHandle, state: State<Mutex<Input>>, request: tauri::ipc::Request) -> Result<String, String> {
    // El permiso de archivos lo decide Rust, no la ventana.
    if !state.lock().map_err(|e| e.to_string())?.files {
        return Err("el cliente no permite recibir archivos".into());
    }
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else { return Err("se esperaban bytes".into()) };
    let raw = request.headers().get("x-name").and_then(|v| v.to_str().ok()).unwrap_or("archivo");
    let name = safe_name(&percent_decode(raw));
    let dir = downloads_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name.as_str(), ""),
    };
    let mut target = dir.join(&name);
    let mut n = 2;
    while target.exists() {
        target = dir.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    std::fs::write(&target, data).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().into_owned())
}

/// La ventana manda el nombre con encodeURIComponent (las cabeceras no admiten acentos).
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Abre la carpeta de archivos recibidos.
#[tauri::command]
fn open_downloads(app: tauri::AppHandle) -> Result<(), String> {
    let dir = downloads_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::process::Command::new("explorer").arg(&dir).spawn().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Mutex::new(Input::default()))
        .manage(Mutex::new(Pake::default()))
        .setup(|app| {
            #[cfg(mobile)]
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::default()).build()?;
            #[cfg(desktop)]
            {
            // Con UN monitor, al aceptar se comparte sin el selector de Windows (el consentimiento es el aviso
            // «Permitir» de la app): --use-fake-ui-for-media-stream elige la pantalla principal. Con VARIOS monitores
            // no se pone, para que Windows muestre su selector y la persona elija cuál compartir.
            // --disable-features es lo que Tauri pone por defecto. La página solo carga código propio (CSP) y nunca
            // pide cámara ni micrófono. (--auto-select-desktop-capture-source dejó de funcionar con WebView2 159.)
            // shortcut: depende de una opción del motor web; si una actualización la quita, sale el selector de
            // Windows también con un monitor (la sesión sigue funcionando). Mejora: captura nativa en Rust.
            let mut args = String::from("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection");
            if monitor_count() <= 1 {
                args.push_str(" --use-fake-ui-for-media-stream");
            }
            // Solo en desarrollo: puerto de depuración para las pruebas automáticas.
            #[cfg(debug_assertions)]
            if let Ok(port) = std::env::var("SUPPORTLY_DEBUG_PORT") {
                if port.parse::<u16>().is_ok() {
                    args.push_str(&format!(" --remote-debugging-port={port}"));
                    // La prueba no puede pulsar el selector de Windows: con varios monitores comparte el principal.
                    if monitor_count() > 1 {
                        args.push_str(" --use-fake-ui-for-media-stream");
                    }
                }
            }
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::default())
                .title("Supportly")
                .inner_size(980.0, 620.0)
                .min_inner_size(380.0, 520.0)
                .center()
                .additional_browser_args(&args)
                .build()?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_config, save_config, start_input, set_perms, end_session, send_input, compact, fullscreen, attention,
            pake_start, pake_finish, pake_confirm, pake_verify, monitor_count,
            is_admin, relaunch_admin, save_file, open_downloads
        ])
        .on_window_event(|window, event| {
            // Al cerrar, no dejar teclas ni botones pulsados en este equipo.
            if let tauri::WindowEvent::Destroyed = event {
                if let Some(state) = window.try_state::<Mutex<Input>>() {
                    if let Ok(mut i) = state.lock() {
                        i.release_all();
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar la app");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_config() {
        let c = clean(Config { id: "12345678x".into(), name: "  Ana  ".into() });
        assert_eq!(c.id, "");
        assert_eq!(c.name, "Ana");
        let c = clean(Config { id: "123456789".into(), name: "x".repeat(99) });
        assert_eq!(c.id, "123456789");
        assert_eq!(c.name.chars().count(), 40);
        assert!(!clean(Config::default()).name.is_empty());
    }

    #[test]
    fn cleans_file_names() {
        assert_eq!(safe_name("..\\..\\Windows\\system.ini"), "system.ini");
        assert_eq!(safe_name("../../secreto.txt"), "secreto.txt");
        assert_eq!(safe_name("a<b>:c?.txt"), "a_b__c_.txt");
        assert_eq!(safe_name("CON.txt"), "_CON.txt");
        assert_eq!(safe_name("com1"), "_com1");
        assert_eq!(safe_name("informe. . "), "informe");
        assert_eq!(safe_name(""), "archivo");
        assert_eq!(safe_name("..."), "archivo");
    }

    #[test]
    fn decodes_names() {
        assert_eq!(percent_decode("fotos%20de%20Mam%C3%A1.zip"), "fotos de Mamá.zip");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("%zz%"), "%zz%");
    }
}
