//! Ratón y teclado remotos en Windows mediante SendInput (portado de HelpTunnel `input-win.js`).
use serde::Deserialize;
use std::collections::HashSet;
use std::time::{Duration, Instant};

/// Tras una acción del técnico, durante este tiempo no se pueden ampliar permisos: así no puede
/// pulsar a distancia el interruptor «Puede usar tu ratón» del panel del cliente.
pub const GRANT_COOLDOWN: Duration = Duration::from_millis(2500);

/// Pantalla compartida, en píxeles físicos del escritorio virtual.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// Evento que envía el técnico. Las coordenadas van de 0 a 1 sobre la pantalla compartida.
#[derive(Deserialize, Debug)]
#[serde(tag = "k", rename_all = "lowercase")]
pub enum Ev {
    Move { x: f64, y: f64 },
    Down { b: u8, x: f64, y: f64 },
    Up { b: u8, x: f64, y: f64 },
    Wheel {
        #[serde(default)]
        dx: f64,
        #[serde(default)]
        dy: f64,
    },
    Kd {
        code: String,
        #[serde(default)]
        key: String,
    },
    Ku {
        code: String,
        #[serde(default)]
        key: String,
    },
    Combo { codes: Vec<String> },
    /// Carácter ya compuesto en el equipo del técnico (ñ, á, @ con AltGr…): se escribe tal cual.
    Ch { ch: String },
}

#[derive(Default)]
pub struct Input {
    pub rect: Option<Rect>,
    /// Permisos que dio el cliente. Solo Rust decide: la ventana pide cambios con `set_perms`.
    pub control: bool,
    pub files: bool,
    last_injected: Option<Instant>,
    keys: HashSet<String>,
    buttons: HashSet<u8>,
}

impl Input {
    /// Pide nuevos permisos. Quitar siempre vale; dar solo si el técnico no ha movido nada hace poco.
    pub fn set_perms(&mut self, control: bool, files: bool, now: Instant) -> Result<(), &'static str> {
        let grants = (control && !self.control) || (files && !self.files);
        if grants && self.last_injected.is_some_and(|t| now.duration_since(t) < GRANT_COOLDOWN) {
            return Err("remote");
        }
        self.control = control;
        self.files = files;
        if !control {
            self.release_all();
        }
        Ok(())
    }

    /// Aplica un evento del técnico solo si el cliente permite el control.
    pub fn remote(&mut self, ev: Ev, now: Instant) {
        if !self.control || self.rect.is_none() {
            return;
        }
        self.last_injected = Some(now);
        self.apply(ev);
    }

    /// Fin de sesión: sin permisos, sin pantalla y sin teclas pulsadas.
    pub fn end(&mut self) {
        self.release_all();
        self.control = false;
        self.files = false;
        self.rect = None;
    }
}

/// Unidades UTF-16 de un carácter suelto (máximo uno; los emojis son dos unidades).
pub fn char_units(s: &str) -> Vec<u16> {
    let mut chars = s.chars();
    match (chars.next(), chars.next()) {
        (Some(c), None) if !c.is_control() => c.encode_utf16(&mut [0u16; 2]).to_vec(),
        _ => Vec::new(),
    }
}

/// KeyboardEvent.code -> tecla virtual de Windows.
pub fn vk(code: &str) -> Option<u16> {
    if let Some(c) = code.strip_prefix("Key") {
        if let [b @ b'A'..=b'Z'] = c.as_bytes() {
            return Some(*b as u16);
        }
    }
    for (prefix, base) in [("Digit", 0x30u16), ("Numpad", 0x60)] {
        if let Some(n) = code.strip_prefix(prefix).and_then(|d| d.parse::<u16>().ok()) {
            if n < 10 {
                return Some(base + n);
            }
        }
    }
    if let Some(n) = code.strip_prefix('F').and_then(|d| d.parse::<u16>().ok()) {
        if (1..=24).contains(&n) {
            return Some(0x6f + n);
        }
    }
    Some(match code {
        "Backspace" => 0x08, "Tab" => 0x09, "Enter" | "NumpadEnter" => 0x0d,
        "ShiftLeft" => 0xa0, "ShiftRight" => 0xa1, "ControlLeft" => 0xa2, "ControlRight" => 0xa3,
        "AltLeft" => 0xa4, "AltRight" => 0xa5, "Pause" => 0x13, "CapsLock" => 0x14, "Escape" => 0x1b,
        "Space" => 0x20, "PageUp" => 0x21, "PageDown" => 0x22, "End" => 0x23, "Home" => 0x24,
        "ArrowLeft" => 0x25, "ArrowUp" => 0x26, "ArrowRight" => 0x27, "ArrowDown" => 0x28,
        "PrintScreen" => 0x2c, "Insert" => 0x2d, "Delete" => 0x2e,
        "MetaLeft" => 0x5b, "MetaRight" => 0x5c, "ContextMenu" => 0x5d,
        "NumpadMultiply" => 0x6a, "NumpadAdd" => 0x6b, "NumpadSubtract" => 0x6d,
        "NumpadDecimal" => 0x6e, "NumpadDivide" => 0x6f, "NumLock" => 0x90, "ScrollLock" => 0x91,
        "Semicolon" => 0xba, "Equal" => 0xbb, "Comma" => 0xbc, "Minus" => 0xbd, "Period" => 0xbe,
        "Slash" => 0xbf, "Backquote" => 0xc0, "BracketLeft" => 0xdb, "Backslash" => 0xdc,
        "BracketRight" => 0xdd, "Quote" => 0xde, "IntlBackslash" => 0xe2,
        _ => return None,
    })
}

fn extended(code: &str) -> bool {
    matches!(
        code,
        "ControlRight" | "AltRight" | "Insert" | "Delete" | "Home" | "End" | "PageUp" | "PageDown"
            | "ArrowLeft" | "ArrowUp" | "ArrowRight" | "ArrowDown" | "NumpadDivide" | "NumpadEnter"
            | "MetaLeft" | "MetaRight" | "ContextMenu" | "PrintScreen" | "NumLock"
    )
}

fn clamp01(v: f64) -> f64 {
    if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.0 }
}

/// Punto 0..1 de la pantalla compartida -> píxel físico.
pub fn to_pixel(r: Rect, x: f64, y: f64) -> (f64, f64) {
    (r.x + clamp01(x) * (r.w - 1.0), r.y + clamp01(y) * (r.h - 1.0))
}

/// Qué zona del escritorio corresponde a una captura de `w`×`h` píxeles: el monitor de ese tamaño
/// (primero el principal) o, si la captura es el escritorio entero con varios monitores, la unión de todos.
pub fn pick_rect(monitors: &[Rect], primary: Option<Rect>, w: f64, h: f64) -> Option<Rect> {
    let fits = |r: &Rect| (r.w - w).abs() < 2.0 && (r.h - h).abs() < 2.0;
    if let Some(p) = primary.filter(fits) {
        return Some(p);
    }
    if let Some(m) = monitors.iter().find(|m| fits(m)) {
        return Some(*m);
    }
    let x0 = monitors.iter().map(|m| m.x).fold(f64::INFINITY, f64::min);
    let y0 = monitors.iter().map(|m| m.y).fold(f64::INFINITY, f64::min);
    let x1 = monitors.iter().map(|m| m.x + m.w).fold(f64::NEG_INFINITY, f64::max);
    let y1 = monitors.iter().map(|m| m.y + m.h).fold(f64::NEG_INFINITY, f64::max);
    let all = Rect { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    if monitors.len() > 1 && fits(&all) {
        return Some(all);
    }
    primary.or_else(|| monitors.first().copied())
}

/// Píxel físico -> coordenada absoluta 0..65535 del escritorio virtual (origen v, tamaño vs).
pub fn to_absolute(p: f64, v: f64, vs: f64) -> i32 {
    (((p - v) * 65535.0) / (vs - 1.0).max(1.0)).round() as i32
}

#[cfg(windows)]
mod win {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetSystemMetrics;

    pub const MOVE: u32 = 0x0001;
    pub const ABSOLUTE: u32 = 0x8000;
    pub const VIRTUALDESK: u32 = 0x4000;
    pub const WHEEL: u32 = 0x0800;
    pub const HWHEEL: u32 = 0x1000;
    const K_EXTENDED: u32 = 0x0001;
    const K_UP: u32 = 0x0002;
    const K_UNICODE: u32 = 0x0004;

    pub fn buttons(b: u8) -> Option<(u32, u32)> {
        match b {
            0 => Some((0x0002, 0x0004)),
            1 => Some((0x0020, 0x0040)),
            2 => Some((0x0008, 0x0010)),
            _ => None,
        }
    }

    pub fn mouse(flags: u32, dx: i32, dy: i32, data: i32) -> INPUT {
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 { mi: MOUSEINPUT { dx, dy, mouseData: data as u32, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
        }
    }

    pub fn key(vk: u16, scan: u16, extended: bool, up: bool, unicode: bool) -> INPUT {
        let mut flags = if up { K_UP } else { 0 };
        if extended { flags |= K_EXTENDED; }
        if unicode { flags |= K_UNICODE; }
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
        }
    }

    pub fn scan(vk: u16) -> u16 {
        unsafe { MapVirtualKeyW(vk as u32, 0) as u16 }
    }

    /// (x, y, ancho, alto) del escritorio virtual.
    pub fn virtual_desk() -> (f64, f64, f64, f64) {
        unsafe { (GetSystemMetrics(76) as f64, GetSystemMetrics(77) as f64, GetSystemMetrics(78) as f64, GetSystemMetrics(79) as f64) }
    }

    pub fn send(list: &[INPUT]) {
        if list.is_empty() { return; }
        unsafe { SendInput(list.len() as u32, list.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
    }
}

#[cfg(windows)]
impl Input {
    pub fn apply(&mut self, ev: Ev) {
        let Some(rect) = self.rect else { return };
        match ev {
            Ev::Move { x, y } => self.pointer(rect, x, y, None),
            Ev::Down { b, x, y } => self.pointer(rect, x, y, Some((b, true))),
            Ev::Up { b, x, y } => self.pointer(rect, x, y, Some((b, false))),
            Ev::Wheel { dx, dy } => {
                let mut list = Vec::new();
                if dy != 0.0 && dy.is_finite() { list.push(win::mouse(win::WHEEL, 0, 0, (-dy).round() as i32)); }
                if dx != 0.0 && dx.is_finite() { list.push(win::mouse(win::HWHEEL, 0, 0, dx.round() as i32)); }
                win::send(&list);
            }
            Ev::Kd { code, key } => self.key(&code, &key, false),
            Ev::Ku { code, key } => self.key(&code, &key, true),
            Ev::Ch { ch } => {
                for u in char_units(&ch) {
                    win::send(&[win::key(0, u, false, false, true), win::key(0, u, false, true, true)]);
                }
            }
            Ev::Combo { codes } => {
                let codes: Vec<String> = codes.into_iter().take(6).collect();
                for c in &codes { self.key(c, "", false); }
                for c in codes.iter().rev() { self.key(c, "", true); }
            }
        }
    }

    fn pointer(&mut self, rect: Rect, x: f64, y: f64, button: Option<(u8, bool)>) {
        let (px, py) = to_pixel(rect, x, y);
        let (vx, vy, vw, vh) = win::virtual_desk();
        let mut list = vec![win::mouse(win::MOVE | win::ABSOLUTE | win::VIRTUALDESK, to_absolute(px, vx, vw), to_absolute(py, vy, vh), 0)];
        if let Some((b, down)) = button {
            if let Some((d, u)) = win::buttons(b) {
                list.push(win::mouse(if down { d } else { u }, 0, 0, 0));
                if down { self.buttons.insert(b); } else { self.buttons.remove(&b); }
            }
        }
        win::send(&list);
    }

    fn key(&mut self, code: &str, key: &str, up: bool) {
        if let Some(v) = vk(code) {
            win::send(&[win::key(v, win::scan(v), extended(code), up, false)]);
            if up { self.keys.remove(code); } else { self.keys.insert(code.to_string()); }
        } else {
            // Teclas sin código conocido (ñ, acentos de otros teclados): se envía el carácter.
            let mut units = [0u16; 2];
            let mut chars = key.chars();
            if let (Some(c), None) = (chars.next(), chars.next()) {
                for u in c.encode_utf16(&mut units).iter() {
                    win::send(&[win::key(0, *u, false, up, true)]);
                }
            }
        }
    }

    /// Suelta teclas y botones que hayan quedado pulsados si la sesión se corta.
    pub fn release_all(&mut self) {
        for code in std::mem::take(&mut self.keys) {
            if let Some(v) = vk(&code) { win::send(&[win::key(v, win::scan(v), extended(&code), true, false)]); }
        }
        for b in std::mem::take(&mut self.buttons) {
            if let Some((_, u)) = win::buttons(b) { win::send(&[win::mouse(u, 0, 0, 0)]); }
        }
    }
}

#[cfg(not(windows))]
impl Input {
    pub fn apply(&mut self, _ev: Ev) {}
    pub fn release_all(&mut self) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_key_codes() {
        assert_eq!(vk("KeyA"), Some(0x41));
        assert_eq!(vk("KeyZ"), Some(0x5a));
        assert_eq!(vk("Digit0"), Some(0x30));
        assert_eq!(vk("Numpad9"), Some(0x69));
        assert_eq!(vk("NumpadAdd"), Some(0x6b));
        assert_eq!(vk("F1"), Some(0x70));
        assert_eq!(vk("F24"), Some(0x87));
        assert_eq!(vk("MetaLeft"), Some(0x5b));
        assert_eq!(vk("Keya"), None);
        assert_eq!(vk("F25"), None);
        assert_eq!(vk("Nada"), None);
    }

    #[test]
    fn maps_points_to_second_monitor() {
        // Segundo monitor a la derecha de uno de 1920: escritorio virtual 0..3840.
        let r = Rect { x: 1920.0, y: 0.0, w: 1920.0, h: 1080.0 };
        assert_eq!(to_pixel(r, 0.0, 0.0), (1920.0, 0.0));
        assert_eq!(to_pixel(r, 1.0, 1.0), (3839.0, 1079.0));
        assert_eq!(to_pixel(r, 7.0, f64::NAN), (3839.0, 0.0)); // valores fuera de rango se recortan
        assert_eq!(to_absolute(0.0, 0.0, 3840.0), 0);
        assert_eq!(to_absolute(3839.0, 0.0, 3840.0), 65535);
    }

    #[test]
    fn picks_shared_area() {
        let a = Rect { x: 0.0, y: 0.0, w: 1920.0, h: 1080.0 };
        let b = Rect { x: -1280.0, y: 100.0, w: 1280.0, h: 1024.0 }; // segundo monitor a la izquierda, más abajo
        let mons = [a, b];
        assert_eq!(pick_rect(&mons, Some(a), 1920.0, 1080.0), Some(a));
        assert_eq!(pick_rect(&mons, Some(a), 1280.0, 1024.0), Some(b));
        // Escritorio entero: de x=-1280 a 1920 (3200) y de y=0 a 1124.
        assert_eq!(pick_rect(&mons, Some(a), 3200.0, 1124.0), Some(Rect { x: -1280.0, y: 0.0, w: 3200.0, h: 1124.0 }));
        // Tamaño desconocido (p. ej. captura reducida): el principal.
        assert_eq!(pick_rect(&mons, Some(a), 800.0, 600.0), Some(a));
        assert_eq!(pick_rect(&[], None, 800.0, 600.0), None);
    }

    #[test]
    fn remote_cannot_grant_itself() {
        let t0 = Instant::now();
        let mut i = Input::default();
        assert!(i.set_perms(true, false, t0).is_ok()); // el cliente acepta: aún no hubo acciones remotas
        i.rect = Some(Rect { x: 0.0, y: 0.0, w: 10.0, h: 10.0 });
        i.remote(Ev::Wheel { dx: 0.0, dy: 0.0 }, t0);
        // Justo después de una acción remota: dar archivos se rechaza, quitar control se acepta.
        assert_eq!(i.set_perms(true, true, t0 + Duration::from_millis(100)), Err("remote"));
        assert!(!i.files);
        assert!(i.set_perms(false, false, t0 + Duration::from_millis(100)).is_ok());
        assert!(!i.control);
        // Sin control, los eventos remotos no cuentan como acciones (no se aplican).
        i.remote(Ev::Wheel { dx: 0.0, dy: 0.0 }, t0 + Duration::from_millis(200));
        // Pasado el tiempo de espera, el cliente puede volver a dar permisos.
        assert!(i.set_perms(true, true, t0 + GRANT_COOLDOWN + Duration::from_millis(1)).is_ok());
        i.end();
        assert!(!i.control && !i.files && i.rect.is_none());
    }

    #[test]
    fn typed_characters() {
        assert_eq!(char_units("ñ"), vec![0x00f1]);
        assert_eq!(char_units("Á"), vec![0x00c1]);
        assert_eq!(char_units("@"), vec![0x0040]);
        assert_eq!(char_units("😀"), vec![0xd83d, 0xde00]);
        assert!(char_units("ab").is_empty());
        assert!(char_units("").is_empty());
        assert!(char_units("\n").is_empty()); // control: nada
        let e: Ev = serde_json::from_str(r#"{"k":"ch","ch":"ñ"}"#).unwrap();
        assert!(matches!(e, Ev::Ch { .. }));
    }

    #[test]
    fn parses_events() {
        let e: Ev = serde_json::from_str(r#"{"k":"down","b":0,"x":0.5,"y":0.25}"#).unwrap();
        assert!(matches!(e, Ev::Down { b: 0, .. }));
        let e: Ev = serde_json::from_str(r#"{"k":"kd","code":"KeyA","key":"a"}"#).unwrap();
        assert!(matches!(e, Ev::Kd { .. }));
        assert!(serde_json::from_str::<Ev>(r#"{"k":"borrar_todo"}"#).is_err());
    }
}
