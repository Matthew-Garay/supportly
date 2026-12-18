// Sin consola detrás de la ventana en la versión final.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod input;

use input::{Ev, Input, Rect};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{LogicalSize, Manager, PhysicalPosition, State, UserAttentionType, WebviewWindow};

#[derive(Serialize, Deserialize, Default, Clone)]
struct Config {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
}

fn config_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let mut dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    // Segundo perfil en el mismo equipo, para probar dos copias a la vez: RAYODESK_PROFILE=b
    if let Ok(p) = std::env::var("RAYODESK_PROFILE") {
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

#[tauri::command]
fn stop_input(state: State<Mutex<Input>>) {
    if let Ok(mut input) = state.lock() {
        input.release_all();
        input.rect = None;
    }
}

#[tauri::command]
fn send_input(state: State<Mutex<Input>>, ev: Ev) {
    if let Ok(mut input) = state.lock() {
        input.apply(ev);
    }
}

/// Panel pequeño, siempre visible, abajo a la derecha, mientras a uno le ayudan.
#[tauri::command]
fn compact(window: WebviewWindow, on: bool) -> Result<(), String> {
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
    Ok(())
}

#[tauri::command]
fn fullscreen(window: WebviewWindow, on: bool) -> Result<(), String> {
    window.set_fullscreen(on).map_err(|e| e.to_string())
}

/// Trae la ventana al frente y hace parpadear la barra de tareas.
#[tauri::command]
fn attention(window: WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.request_user_attention(Some(UserAttentionType::Informational));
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
    Ok(app.path().download_dir().map_err(|e| e.to_string())?.join("RayoDesk"))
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

/// Guarda un archivo recibido en Descargas\RayoDesk sin pisar otro. Cuerpo = bytes; nombre en la cabecera x-name.
#[tauri::command]
fn save_file(app: tauri::AppHandle, request: tauri::ipc::Request) -> Result<String, String> {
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

fn main() {
    tauri::Builder::default()
        .manage(Mutex::new(Input::default()))
        .setup(|app| {
            // Como RustDesk: al aceptar se comparte la pantalla principal sin el selector de Windows
            // (el consentimiento es el aviso «Permitir» de la app). --disable-features es lo que Tauri pone por defecto.
            // --use-fake-ui-for-media-stream elige la pantalla principal sin preguntar (--auto-select-desktop-capture-source
            // dejó de funcionar con WebView2 159). La página solo carga código propio (CSP) y nunca pide cámara ni micrófono.
            // shortcut: depende de una opción del motor web; si una actualización la quita, vuelve a salir el selector
            // de Windows (la sesión sigue funcionando). Mejora: captura nativa en Rust, que además permitiría elegir monitor.
            #[allow(unused_mut)]
            let mut args = String::from(
                "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --use-fake-ui-for-media-stream",
            );
            // Solo en desarrollo: puerto de depuración para las pruebas automáticas.
            #[cfg(debug_assertions)]
            if let Ok(port) = std::env::var("RAYODESK_DEBUG_PORT") {
                if port.parse::<u16>().is_ok() {
                    args.push_str(&format!(" --remote-debugging-port={port}"));
                }
            }
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::default())
                .title("RayoDesk")
                .inner_size(980.0, 620.0)
                .min_inner_size(380.0, 520.0)
                .center()
                .additional_browser_args(&args)
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_config, save_config, start_input, stop_input, send_input, compact, fullscreen, attention,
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
