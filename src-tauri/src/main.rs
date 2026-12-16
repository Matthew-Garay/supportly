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
    let monitors = window.available_monitors().map_err(|e| e.to_string())?;
    let primary = window.primary_monitor().ok().flatten();
    let fits = |m: &tauri::Monitor| (m.size().width as f64 - width).abs() < 2.0 && (m.size().height as f64 - height).abs() < 2.0;
    let chosen = primary
        .clone()
        .filter(fits)
        .or_else(|| monitors.iter().find(|m| fits(m)).cloned())
        .or(primary)
        .ok_or("no hay monitor")?;
    let (p, s) = (chosen.position(), chosen.size());
    let mut input = state.lock().map_err(|e| e.to_string())?;
    input.release_all();
    input.rect = Some(Rect { x: p.x as f64, y: p.y as f64, w: s.width as f64, h: s.height as f64 });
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
            load_config, save_config, start_input, stop_input, send_input, compact, fullscreen, attention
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
}
