// Prueba de extremo a extremo en Windows: abre dos copias (debug) y una ayuda a la otra.
// Uso: cargo build (en src-tauri) y luego: node tools/e2e.mjs src-tauri/target/debug/supportly.exe <carpeta-capturas>
// Mueve el cursor real del equipo y deja/borra un archivo en Descargas\Supportly.
// Prueba de extremo a extremo: dos copias de la app en este equipo, B (técnico) controla a A (cliente).
// Uso: node e2e.mjs <exe> <carpeta-salida> [flags-extra-de-webview2]
import { spawn, execSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { abrir, sleep } from './cdp.mjs';

const [exe, out, extra = ''] = process.argv.slice(2);
const procs = [];
function lanzar(perfil, port) {
  const env = {
    ...process.env,
    SUPPORTLY_PROFILE: perfil,
    WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `supportly-wv-${perfil}`),
    SUPPORTLY_DEBUG_PORT: String(port),
  };
  const p = spawn(exe, [], { env, stdio: 'ignore' });
  procs.push(p);
  return p;
}
const cursor = () => execSync(`powershell -NoProfile -Command "Add-Type -MemberDefinition '[DllImport(\\"user32.dll\\")] public static extern bool SetProcessDPIAware(); [DllImport(\\"user32.dll\\")] public static extern bool GetCursorPos(out System.Drawing.Point p);' -Name U -Namespace W -ReferencedAssemblies System.Drawing; [W.U]::SetProcessDPIAware() | Out-Null; $q = New-Object System.Drawing.Point; [W.U]::GetCursorPos([ref]$q) | Out-Null; \\"$($q.X),$($q.Y)\\""`).toString().trim();

try {
  lanzar('a', 9301);
  lanzar('b', 9302);
  const A = await abrir(9301);
  const B = await abrir(9302);
  await sleep(1500);
  await A.shot(path.join(out, '1-inicio.png'));

  // Esperar a que los dos estén registrados en la red.
  for (let i = 0; i < 40; i++) {
    const s = await Promise.all([A, B].map((x) => x.eval(`document.querySelector('#net-dot').dataset.state`)));
    if (s.every((v) => v === 'on')) break;
    await sleep(500);
  }
  console.log('red:', await A.eval(`document.querySelector('#net-text').textContent`), '|', await B.eval(`document.querySelector('#net-text').textContent`));

  const id = await A.eval(`config.id`);
  const pass = await A.eval(`password`);
  console.log('A código', id, 'contraseña', pass);

  // Registro de todo lo que B envía, para comprobar que la contraseña nunca viaja.
  await B.eval(`(() => { window.__sent = []; const orig = peer.connect.bind(peer); peer.connect = (...a) => { const c = orig(...a); const snd = c.send.bind(c); c.send = (m, ...rest) => { if (!rest.length) window.__sent.push(JSON.stringify(m)); return snd(m, ...rest); }; return c; }; })()`);
  const tryConnect = async (pw) => {
    await B.eval(`(() => { document.querySelector('#connect-msg').className = ''; const i=document.querySelector('#peer-id'); i.value='${id}'; i.dispatchEvent(new Event('input')); document.querySelector('#peer-pass').value='${pw}'; document.querySelector('#btn-connect').click(); })()`);
    for (let i = 0; i < 60 && !(await B.eval(`document.querySelector('#connect-msg').className.includes('error')`)); i++) await sleep(250);
    return B.eval(`document.querySelector('#connect-msg').textContent`);
  };
  // Contraseña mala primero.
  await B.eval(`(() => { const i=document.querySelector('#peer-id'); i.value='${id}'; i.dispatchEvent(new Event('input')); document.querySelector('#peer-pass').value='zzzzzz'; document.querySelector('#btn-connect').click(); })()`);
  for (let i = 0; i < 40 && !(await B.eval(`document.querySelector('#connect-msg').className.includes('error')`)); i++) await sleep(500);
  console.log('contraseña mala ->', await B.eval(`document.querySelector('#connect-msg').textContent`));

  await B.eval(`(() => { document.querySelector('#peer-pass').value='${pass}'; document.querySelector('#btn-connect').click(); })()`);
  for (let i = 0; i < 40 && !(await A.eval(`document.querySelector('#dlg-request').open`)); i++) await sleep(500);
  await sleep(500);
  await A.shot(path.join(out, '2-aviso.png'));
  console.log('aviso en A:', await A.eval(`document.querySelector('#req-title').textContent`));

  // Permitir (con gesto de usuario: getDisplayMedia lo exige).
  await A.eval(`document.querySelector('#req-accept').click()`, true);
  for (let i = 0; i < 30 && (await A.eval(`document.body.dataset.view`)) !== 'host'; i++) await sleep(500);
  console.log('vista A:', await A.eval(`document.body.dataset.view`));
  for (let i = 0; i < 30 && !(await B.eval(`document.querySelector('#remote').videoWidth`)); i++) await sleep(500);
  console.log('vista B:', await B.eval(`document.body.dataset.view`), 'vídeo', await B.eval(`document.querySelector('#remote').videoWidth + 'x' + document.querySelector('#remote').videoHeight`));
  await sleep(1500);
  await A.shot(path.join(out, '3-panel-cliente.png'));
  await B.shot(path.join(out, '4-sesion-tecnico.png'));
  console.log('imagen verificada (DTLS) A/B:', await A.eval(`session.mediaOk`), await B.eval(`session.mediaOk`), '| pista de A encendida:', await A.eval(`session.track.enabled`));
  console.log('mensajes enviados por B:', await B.eval(`__sent.length`), '| alguno contiene la contraseña:', await B.eval(`__sent.some((m) => m.toLowerCase().includes('${pass}'))`));

  // Ratón: B mueve al centro de la pantalla compartida; el cursor real de este equipo debe ir allí.
  await B.eval(`session.conn.send({ t: 'in', e: { k: 'move', x: 0.25, y: 0.5 } })`);
  await sleep(400);
  console.log('cursor tras mover a (0.25, 0.5):', cursor());

  // Chat de ida y vuelta.
  await B.eval(`(() => { document.querySelector('#btn-chat').click(); const i=document.querySelector('#sess-chat-input'); i.value='Hola, soy el técnico'; i.form.requestSubmit(); })()`);
  await sleep(800);
  console.log('chat en A:', await A.eval(`[...document.querySelectorAll('#host-chat-log li')].map(l=>l.className+':'+l.textContent).join(' | ')`));

  // Archivos: uno con acento y 200 KB (varios trozos) debe llegar idéntico a Descargas\RayoDesk.
  const dl = path.join(os.homedir(), 'Downloads', 'Supportly');
  const nombre = `prueba-ñ-${Date.now()}.bin`;
  console.log('sendFile:', await B.eval(`(() => { const a = new Uint8Array(200000); for (let i = 0; i < a.length; i++) a[i] = i % 251; return Promise.race([sendFile(new File([a], '${nombre}')).then(() => 'terminó', (e) => 'ERROR ' + e), new Promise((r) => setTimeout(() => r('sigue en curso'), 4000))]); })()`));
  for (let i = 0; i < 40 && !(await B.eval(`document.querySelector('#sess-chat-log').textContent.includes('llegó')`)); i++) await sleep(250);
  const fs = await import('node:fs');
  const f = path.join(dl, nombre);
  const ok = fs.existsSync(f) && fs.readFileSync(f).every((v, i) => v === i % 251) && fs.statSync(f).size === 200000;
  console.log('archivo recibido idéntico:', ok, '| B dice:', await B.eval(`[...document.querySelectorAll('#sess-chat-log li')].pop().textContent`));
  if (fs.existsSync(f)) fs.unlinkSync(f);
  // Con el permiso de archivos quitado, se bloquea.
  await A.eval(`document.querySelector('#hp-files').click()`);
  await sleep(600);
  console.log('botón de B desactivado:', await B.eval(`document.querySelector('#btn-file').disabled`));
  await B.eval(`sendFile(new File(['x'], 'bloqueado.txt'))`);
  await sleep(1200);
  console.log('bloqueado ->', await B.eval(`[...document.querySelectorAll('#sess-chat-log li')].pop().textContent`), '| existe:', fs.existsSync(path.join(dl, 'bloqueado.txt')));

  // El técnico no puede darse permisos: justo después de una acción remota, A intenta volver a dar archivos.
  await B.eval(`session.conn.send({ t: 'in', e: { k: 'move', x: 0.5, y: 0.5 } })`);
  await sleep(150);
  await A.eval(`document.querySelector('#hp-files').click()`);
  await sleep(500);
  console.log('dar permiso tras acción remota -> archivos:', await A.eval(`session.allowFiles`), '| aviso:', await A.eval(`[...document.querySelectorAll('.toast')].map(t=>t.textContent).pop()`));

  // A quita el control.
  await A.eval(`document.querySelector('#hp-control').click()`);
  await sleep(800);
  console.log('B tras quitar control:', await B.eval(`document.querySelector('#control-note').hidden ? 'puede controlar' : document.querySelector('#control-note').textContent`));
  await B.shot(path.join(out, '5-sesion-con-chat.png'));

  // A termina.
  const passAntes = await A.eval(`password`);
  await A.eval(`document.querySelector('#btn-host-end').click()`);
  await sleep(1500);
  console.log('fin -> A:', await A.eval(`document.body.dataset.view`), 'B:', await B.eval(`document.body.dataset.view`), '| contraseña cambió:', passAntes !== (await A.eval(`password`)));

  // Intermediario simulado: B firma huellas DTLS falsas. A debe rechazar y contarlo como intento fallido.
  await sleep(1500);
  const pass2 = await A.eval(`password`);
  await B.eval(`(() => { window.__fp = fingerprints; fingerprints = (pc, role) => { const f = __fp(pc, role); f[1] = 'sha-256 ' + Array(32).fill('AB').join(':'); return f; }; })()`);
  console.log('huellas falsas ->', await tryConnect(pass2));
  await B.eval(`fingerprints = __fp`);
  // Bloqueo: ya van 2 fallos (contraseña mala + huellas). 3 más y la correcta debe quedar bloqueada.
  for (let k = 0; k < 3; k++) await tryConnect('zzzzzz');
  console.log('6º intento con la contraseña correcta ->', await tryConnect(pass2));
  A.close(); B.close();
} catch (e) {
  console.error('FALLO', e);
  process.exitCode = 1;
} finally {
  for (const p of procs) p.kill();
}
