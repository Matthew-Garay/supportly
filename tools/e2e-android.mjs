// Prueba técnico Android (emulador) -> cliente Windows (este PC).
// Uso: emulador con la app abierta y `adb forward tcp:9401 localabstract:webview_devtools_remote_<pid>`, luego:
//   node tools/e2e-android.mjs src-tauri/target/debug/supportly.exe
// El cliente Windows NO ejecuta el ratón ni el teclado: registra lo que le llega (para no tocar el escritorio).
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { abrir, sleep } from './cdp.mjs';

const exe = process.argv[2];
const host = spawn(exe, [], {
  env: { ...process.env, SUPPORTLY_DEBUG_PORT: '9301', SUPPORTLY_PROFILE: 'a', WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), 'supportly-wv-a') },
  stdio: 'ignore',
});
const until = async (fn, ms = 30000) => { for (let t = 0; t < ms; t += 300) { try { if (await fn()) return true; } catch { /* aún cargando */ } await sleep(300); } return false; };
const near = (a, b) => Math.abs(a - b) < 0.01;
let ok = true;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'OK   ' : 'FALLO'} ${name} ${extra}`); if (!cond) ok = false; };

try {
  const H = await abrir(9301);
  const T = await abrir(9401);
  await until(() => H.eval(`!!(peer && peer.open)`));
  await until(() => T.eval(`!!(peer && peer.open)`));
  const id = await H.eval(`config.id`), pass = await H.eval(`password`);

  await T.eval(`(() => { document.querySelector('#peer-id').value='${id}'; document.querySelector('#peer-pass').value='${pass}'; document.querySelector('#btn-connect').click(); })()`);
  check('aviso en Windows', await until(() => H.eval(`document.querySelector('#dlg-request').open`)));
  await H.eval(`document.querySelector('#req-accept').click()`, true);
  check('vídeo en el teléfono', await until(() => T.eval(`document.querySelector('#remote').videoWidth > 0`)),
    await T.eval(`document.querySelector('#remote').videoWidth + 'x' + document.querySelector('#remote').videoHeight`));
  check('sesión verificada (DTLS)', await until(() => T.eval(`session && session.mediaOk === true`), 15000));
  // El cliente registra el ratón y el teclado que le llegan en vez de pasarlos a Windows
  // (las funciones de Tauri están congeladas; se intercepta el canal de datos de la sesión).
  await H.eval(`(() => { window.__got = []; const c = session.conn, emit = c.emit.bind(c);
    c.emit = (ev, d, ...rest) => (ev === 'data' && d && d.t === 'in') ? (window.__got.push(d.e), true) : emit(ev, d, ...rest); return 1; })()`);
  await sleep(800);

  // Punto de pantalla del teléfono para una posición del vídeo (0..1).
  const at = (x, y) => T.eval(`(() => { const v = document.querySelector('#remote'), r = v.getBoundingClientRect();
    const s = Math.min(r.width / v.videoWidth, r.height / v.videoHeight), w = v.videoWidth * s, h = v.videoHeight * s;
    return { x: r.left + (r.width - w) / 2 + ${x} * w, y: r.top + (r.height - h) / 2 + ${y} * h }; })()`);
  const touch = (type, points) => T.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: i })) });
  const got = () => H.eval(`window.__got.splice(0)`);

  // Captura opcional de la barra (sin la imagen del PC, que es el escritorio de alguien).
  if (process.env.SHOT) {
    await T.eval(`document.querySelector('#remote').style.visibility = 'hidden'`);
    await T.shot(process.env.SHOT);
    await T.eval(`document.querySelector('#remote').style.visibility = ''`);
  }

  // 1) toque = clic izquierdo exacto
  let p = await at(0.25, 0.5);
  await touch('touchStart', [p]); await sleep(80); await touch('touchEnd', []);
  await sleep(700);
  let ev = await got();
  const down = ev.find((e) => e.k === 'down');
  check('toque = clic izquierdo', down && down.b === 0 && ev.some((e) => e.k === 'up' && e.b === 0), JSON.stringify(ev));
  check('toque en el punto exacto', down && near(down.x, 0.25) && near(down.y, 0.5), down ? `${down.x},${down.y}` : '');

  // 2) mantener = clic derecho
  p = await at(0.6, 0.3);
  await touch('touchStart', [p]); await sleep(700); await touch('touchEnd', []);
  await sleep(700);
  ev = await got();
  const rd = ev.find((e) => e.k === 'down');
  check('mantener = clic derecho', rd && rd.b === 2 && near(rd.x, 0.6) && near(rd.y, 0.3), JSON.stringify(rd));

  // 3) mantener y arrastrar
  const a = await at(0.2, 0.2), b = await at(0.4, 0.3);
  await touch('touchStart', [a]); await sleep(700);
  for (let i = 1; i <= 5; i++) { await touch('touchMove', [{ x: a.x + (b.x - a.x) * i / 5, y: a.y + (b.y - a.y) * i / 5 }]); await sleep(40); }
  await touch('touchEnd', []); await sleep(700);
  ev = await got();
  const dd = ev.find((e) => e.k === 'down'), du = ev.find((e) => e.k === 'up');
  check('arrastrar: pulsa en el inicio', dd && dd.b === 0 && near(dd.x, 0.2) && near(dd.y, 0.2), JSON.stringify(dd));
  check('arrastrar: suelta en el final', du && near(du.x, 0.4) && near(du.y, 0.3), JSON.stringify(du));

  // 4) dos dedos hacia arriba = rueda hacia abajo
  const m = await at(0.5, 0.6);
  await touch('touchStart', [{ x: m.x - 40, y: m.y }, { x: m.x + 40, y: m.y }]);
  for (let i = 1; i <= 5; i++) { await touch('touchMove', [{ x: m.x - 40, y: m.y - i * 15 }, { x: m.x + 40, y: m.y - i * 15 }]); await sleep(40); }
  await touch('touchEnd', []); await sleep(700);
  ev = await got();
  const wheel = ev.filter((e) => e.k === 'wheel').reduce((s, e) => s + e.dy, 0);
  check('dos dedos = rueda', wheel > 0 && !ev.some((e) => e.k === 'down'), `dy=${wheel}`);

  // 5) pellizcar = zoom local, y el toque sigue siendo exacto
  const c = await at(0.5, 0.5);
  await touch('touchStart', [{ x: c.x - 30, y: c.y }, { x: c.x + 30, y: c.y }]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [{ x: c.x - 30 - i * 15, y: c.y }, { x: c.x + 30 + i * 15, y: c.y }]); await sleep(40); }
  await touch('touchEnd', []); await sleep(500);
  const zs = await T.eval(`zoom.s`);
  check('pellizcar = zoom', zs > 2, `zoom=${zs.toFixed(2)}`);
  await got();
  p = await at(0.55, 0.45);
  await touch('touchStart', [p]); await sleep(80); await touch('touchEnd', []);
  await sleep(700);
  ev = await got();
  const zd = ev.find((e) => e.k === 'down');
  check('toque exacto con zoom', zd && near(zd.x, 0.55) && near(zd.y, 0.45), zd ? `${zd.x},${zd.y}` : JSON.stringify(ev));
  check('el zoom no envía nada al PC', !ev.some((e) => e.k === 'wheel'));

  // 6) teclado del teléfono
  await T.eval(`document.querySelector('#btn-kbd').click()`);
  await T.send('Input.insertText', { text: 'hola ñá' });
  await sleep(300);
  await T.eval(`(() => { const k = document.querySelector('#kbd-sink'); k.value = k.value.slice(0, -1); k.dispatchEvent(new Event('input')); })()`);
  await T.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await sleep(700);
  ev = await got();
  const chars = ev.filter((e) => e.k === 'ch').map((e) => e.ch).join('');
  check('teclado: caracteres con ñ y acentos', chars === 'hola ñá', JSON.stringify(chars));
  check('teclado: borrar = Retroceso', ev.some((e) => e.k === 'kd' && e.code === 'Backspace'));
  check('teclado: Enter', ev.some((e) => e.k === 'kd' && e.code === 'Enter'));

  // 7) el cliente quita el control: el teléfono ya no envía nada
  await H.eval(`document.querySelector('#hp-control').click()`, true);
  await sleep(1500);
  p = await at(0.3, 0.3);
  await touch('touchStart', [p]); await sleep(80); await touch('touchEnd', []);
  await sleep(700);
  check('sin control no se envía nada', (await got()).length === 0);
  check('aviso "solo mirar" en el teléfono', await T.eval(`!document.querySelector('#control-note').hidden`));

  // 8) desconectar desde el teléfono
  await T.eval(`document.querySelector('#btn-end').click()`);
  check('Windows vuelve al inicio', await until(() => H.eval(`document.body.dataset.view === 'home'`), 15000));
  check('el teléfono vuelve al inicio', await T.eval(`document.body.dataset.view === 'home'`));
  check('el equipo queda en recientes', await T.eval(`JSON.parse(localStorage.getItem('supportly-recent') || '[]').some((p) => p.id === '${id}')`));
  H.close(); T.close();
} catch (e) {
  console.log('FALLO', e);
  ok = false;
} finally {
  host.kill();
  console.log(ok ? 'TODO OK' : 'HAY FALLOS');
  process.exit(ok ? 0 : 1);
}
