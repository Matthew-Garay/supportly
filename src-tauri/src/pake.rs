//! Autenticación sin enviar la contraseña: SPAKE2 (curva Ed25519) + confirmación ligada a las huellas DTLS.
//!
//! 1. Técnico (A) y cliente (B) intercambian mensajes SPAKE2 derivados de la contraseña de 6 caracteres.
//!    Quien no la conoce obtiene otra clave y no puede probar contraseñas sin conexión.
//! 2. Cada lado firma con HMAC-SHA256(clave) las huellas DTLS de la conexión, en orden [cliente, técnico].
//!    WebRTC cifra con esas huellas: un intermediario (incluido el servidor de señalización) tendría que
//!    cambiarlas y la firma no cuadraría.
use hmac::{Hmac, Mac};
use sha2::Sha256;
use spake2::{Ed25519Group, Identity, Password, Spake2};

const ID_TECH: &[u8] = b"supportly-v1-tech";
const ID_HOST: &[u8] = b"supportly-v1-host";
const LABELS: [&str; 4] = ["tech-data", "host-data", "tech-media", "host-media"];

#[derive(Default)]
pub struct Pake {
    pending: Option<Spake2<Ed25519Group>>,
    key: Option<Vec<u8>>,
}

/// "sha-256 AB:CD:..." -> forma canónica; rechaza lo que no sea una huella SHA-256 completa.
fn normalize(fp: &str) -> Result<String, String> {
    let fp = fp.trim().to_ascii_uppercase();
    let hex = fp.strip_prefix("SHA-256 ").ok_or("huella DTLS no válida")?;
    let ok = hex.split(':').count() == 32 && hex.split(':').all(|b| b.len() == 2 && b.bytes().all(|c| c.is_ascii_hexdigit()));
    if ok { Ok(fp) } else { Err("huella DTLS no válida".into()) }
}

impl Pake {
    /// Empieza el intercambio. `tech` = true en el equipo que ayuda. Devuelve el mensaje para el otro lado.
    pub fn start(&mut self, password: &str, tech: bool) -> Vec<u8> {
        let pw = Password::new(password.trim().to_lowercase().as_bytes());
        let (a, b) = (Identity::new(ID_TECH), Identity::new(ID_HOST));
        let (s, msg) = if tech {
            Spake2::<Ed25519Group>::start_a(&pw, &a, &b)
        } else {
            Spake2::<Ed25519Group>::start_b(&pw, &a, &b)
        };
        self.pending = Some(s);
        self.key = None;
        msg
    }

    pub fn finish(&mut self, msg: &[u8]) -> Result<(), String> {
        let s = self.pending.take().ok_or("no hay intercambio en curso")?;
        self.key = Some(s.finish(msg).map_err(|e| format!("mensaje SPAKE2 no válido: {e:?}"))?);
        Ok(())
    }

    fn mac(&self, label: &str, fps: &[String]) -> Result<Hmac<Sha256>, String> {
        if !LABELS.contains(&label) {
            return Err("etiqueta no válida".into());
        }
        if fps.len() != 2 {
            return Err("se esperaban dos huellas".into());
        }
        let key = self.key.as_ref().ok_or("aún no hay clave")?;
        let mut m = Hmac::<Sha256>::new_from_slice(key).map_err(|e| e.to_string())?;
        m.update(label.as_bytes());
        for f in fps {
            m.update(&[0]);
            m.update(normalize(f)?.as_bytes());
        }
        Ok(m)
    }

    pub fn confirm(&self, label: &str, fps: &[String]) -> Result<Vec<u8>, String> {
        Ok(self.mac(label, fps)?.finalize().into_bytes().to_vec())
    }

    /// Comparación en tiempo constante. Cualquier error (sin clave, huella rara) cuenta como fallo.
    pub fn verify(&self, label: &str, fps: &[String], tag: &[u8]) -> bool {
        self.mac(label, fps).map(|m| m.verify_slice(tag).is_ok()).unwrap_or(false)
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fp(n: u8) -> String {
        format!("sha-256 {}", vec![format!("{n:02x}"); 32].join(":"))
    }

    fn pair(pw_tech: &str, pw_host: &str) -> (Pake, Pake) {
        let (mut t, mut h) = (Pake::default(), Pake::default());
        let mt = t.start(pw_tech, true);
        let mh = h.start(pw_host, false);
        t.finish(&mh).unwrap();
        h.finish(&mt).unwrap();
        (t, h)
    }

    #[test]
    fn same_password_confirms_both_ways() {
        let (t, h) = pair("ab3k9x", "AB3K9X "); // mayúsculas y espacios no importan
        let fps = vec![fp(1), fp(2)];
        let tag = t.confirm("tech-data", &fps).unwrap();
        assert!(h.verify("tech-data", &fps, &tag));
        let tag = h.confirm("host-data", &fps).unwrap();
        assert!(t.verify("host-data", &fps, &tag));
    }

    #[test]
    fn wrong_password_fails() {
        let (t, h) = pair("ab3k9x", "ab3k9y");
        let fps = vec![fp(1), fp(2)];
        assert!(!h.verify("tech-data", &fps, &t.confirm("tech-data", &fps).unwrap()));
    }

    #[test]
    fn man_in_the_middle_fingerprints_fail() {
        // Mismo password, pero cada lado ve otras huellas (un intermediario puso las suyas).
        let (t, h) = pair("ab3k9x", "ab3k9x");
        let tag = t.confirm("tech-data", &[fp(1), fp(9)]).unwrap();
        assert!(!h.verify("tech-data", &[fp(1), fp(2)], &tag));
    }

    #[test]
    fn labels_are_not_interchangeable() {
        let (t, h) = pair("ab3k9x", "ab3k9x");
        let fps = vec![fp(1), fp(2)];
        let tag = t.confirm("tech-data", &fps).unwrap();
        assert!(!h.verify("host-data", &fps, &tag)); // no se puede devolver la firma del otro
        assert!(!h.verify("tech-media", &fps, &tag));
        assert!(t.confirm("otra", &fps).is_err());
    }

    #[test]
    fn rejects_bad_fingerprints_and_states() {
        let (t, _) = pair("ab3k9x", "ab3k9x");
        assert!(t.confirm("tech-data", &[fp(1)]).is_err());
        assert!(t.confirm("tech-data", &[fp(1), "sha-256 AB".into()]).is_err());
        assert!(t.confirm("tech-data", &[fp(1), "".into()]).is_err());
        let empty = Pake::default();
        assert!(!empty.verify("tech-data", &[fp(1), fp(2)], &[0; 32]));
        let mut p = Pake::default();
        assert!(p.finish(&[1, 2, 3]).is_err()); // finish sin start
        p.start("ab3k9x", true);
        assert!(p.finish(&[1, 2, 3]).is_err()); // mensaje basura
    }
}
