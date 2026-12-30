'use strict';
/* global Peer, NETWORK */

// Nombre y red en un solo sitio: cambiar el nombre de la app = cambiar estas dos líneas (y tauri.conf.json).
const APP = { name: 'Supportly', prefix: 'supportly-v1-' };
const PROTOCOL = 2; // 2: SPAKE2 + huellas DTLS
const PASS_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // sin 0/o, 1/l/i

// En Android (fase 3A) Supportly solo sirve para ayudar: no comparte la pantalla del teléfono.
const IS_ANDROID = /Android/i.test(navigator.userAgent);

const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
const $ = (s) => document.querySelector(s);

let config;          // { id, name }
let peer = null;
let password = '';
let retryTimer = null;
let retryDelay = 1000;
const failures = []; // intentos fallidos de contraseña (fuerza bruta)
let lockedUntil = 0;
/** Sesión actual. role: 'host' (me ayudan) | 'tech' (yo ayudo) */
let session = null;

// ---------------------------------------------------------------- utilidades
function genPassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => PASS_ALPHABET[b % PASS_ALPHABET.length]).join('');
}
function genId() {
  // 9 dígitos sin empezar por 0, para que no se pierda al dictarlo.
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 900000000;
  return String(100000000 + n);
}
// Inicial y color estable para cada nombre (sin fotos ni datos de fuera).
function paintAvatar(el, name) {
  const n = String(name || '?').trim();
  el.textContent = (n[0] || '?').toUpperCase();
  let h = 0;
  for (const c of n) h = (h * 31 + c.codePointAt(0)) % 360;
  el.style.setProperty('--hue', h);
}
const formatId = (id) => String(id).replace(/\D/g, '').replace(/(\d{3})(?=\d)/g, '$1 ').trim();

function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 6000 : 3500);
}

function setView(name) {
  document.body.dataset.view = name;
  for (const v of ['home', 'host', 'session']) $(`#view-${v}`).hidden = v !== name;
}

// Huella DTLS ("sha-256 AB:CD…") de una descripción SDP.
function dtlsFingerprint(desc) {
  const m = desc && desc.sdp && desc.sdp.match(/^a=fingerprint:(\S+) (\S+)/m);
  return m ? `${m[1]} ${m[2]}` : '';
}
// Huellas en orden [cliente, técnico] vistas desde este equipo.
function fingerprints(pc, role) {
  const mine = dtlsFingerprint(pc.localDescription);
  const theirs = dtlsFingerprint(pc.remoteDescription);
  return role === 'host' ? [mine, theirs] : [theirs, mine];
}
// Espera a que la conexión tenga las dos descripciones (las huellas salen de ahí).
async function described(getPc, ms = 10000) {
  for (let t = 0; t < ms; t += 50) {
    const pc = getPc();
    if (pc && pc.localDescription && pc.remoteDescription) return pc;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('sin descripciones');
}

// ---------------------------------------------------------------- red
function setNet(state, text) {
  $('#net-dot').dataset.state = state;
  $('#net-text').textContent = text;
}

function renderIdentity() {
  const code = $('#my-id');
  code.textContent = '';
  for (const g of formatId(config.id).split(' ')) {
    const el = document.createElement('span');
    el.className = 'grp';
    el.textContent = g;
    code.append(el);
  }
  $('#my-pass').textContent = password;
  $('#my-name').textContent = config.name;
}

let idTakenCount = 0;
function connectNetwork() {
  clearTimeout(retryTimer);
  if (peer) { try { peer.destroy(); } catch { /* ya cerrado */ } }
  setNet('wait', 'Conectando con la red…');
  peer = new Peer(APP.prefix + config.id, { ...NETWORK.peer, config: { iceServers: NETWORK.iceServers }, debug: 1 });

  peer.on('open', () => { retryDelay = 1000; idTakenCount = 0; setNet('on', IS_ANDROID ? 'Listo para conectar' : 'Listo para recibir una conexión'); });
  peer.on('connection', handleIncoming);
  peer.on('call', handleIncomingCall);
  peer.on('disconnected', () => {
    if (peer && !peer.destroyed) {
      setNet('off', 'Se perdió la red. Reintentando…');
      setTimeout(() => { if (peer && peer.disconnected && !peer.destroyed) peer.reconnect(); }, 1500);
    }
  });
  peer.on('error', async (err) => {
    const type = err.type || '';
    if (type === 'peer-unavailable') {
      if (session && session.role === 'tech' && !session.accepted) failConnect('No encontramos ese código. Comprueba que el otro equipo tenga la app abierta.');
      return;
    }
    if (type === 'unavailable-id') {
      // El servidor aún recuerda una sesión anterior; tras ~3 min ocupado, usamos un código nuevo.
      if (++idTakenCount > 9) { config = await invoke('save_config', { config: { ...config, id: genId() } }); renderIdentity(); idTakenCount = 0; }
      scheduleRetry('Tu código estaba ocupado. Reintentando…');
      return;
    }
    if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(type)) {
      scheduleRetry(navigator.onLine ? 'No se pudo llegar a la red. Reintentando…' : 'Sin internet. Reintentando…');
      return;
    }
    if ((type === 'webrtc' || type === 'negotiation-failed') && session && !session.accepted) {
      failConnect('No se pudo abrir la conexión entre los dos equipos.');
      return;
    }
    console.warn('peer error', type, err);
  });
}

// Con una sesión abierta no se destruye el Peer (cortaría la conexión directa): solo se recupera el registro.
function scheduleRetry(text) {
  setNet('off', text);
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    if (session && peer && !peer.destroyed) { if (peer.disconnected) peer.reconnect(); } else connectNetwork();
  }, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 30000);
}
window.addEventListener('online', () => {
  if (!session && (!peer || peer.destroyed || peer.disconnected)) connectNetwork();
});

// ---------------------------------------------------------------- CLIENTE: alguien se conecta a mí
function registerFailure() {
  const now = Date.now();
  failures.push(now);
  while (failures.length && now - failures[0] > 5 * 60000) failures.shift();
  if (failures.length >= 5) { lockedUntil = now + 5 * 60000; failures.length = 0; }
}

// Saludo: hello (SPAKE2 del técnico) -> pake (SPAKE2 del cliente) -> confirm del técnico -> confirm del cliente.
// La contraseña no viaja. Si la firma de las huellas DTLS no cuadra, cuenta como intento fallido.
function handleIncoming(conn) {
  if (IS_ANDROID) { conn.on('open', () => deny(conn, 'unsupported')); return; }
  if (session) { conn.on('open', () => deny(conn, 'busy')); return; }
  session = { role: 'host', conn, name: '', accepted: false, authed: false };
  const s = session;
  let step = 'hello';
  const timer = setTimeout(() => { if (session === s && !s.authed) { deny(conn, 'timeout'); drop(); } }, 20000);
  const drop = () => { clearTimeout(timer); if (session === s) { session = null; invoke('end_session'); } };
  const fail = (reason) => { if (reason === 'pass') registerFailure(); deny(conn, reason); drop(); };

  conn.on('data', async (msg) => {
    if (session !== s || !msg || step === 'busy') return;
    const was = step;
    step = 'busy';
    try {
      if (was === 'hello' && msg.t === 'hello') {
        if (Date.now() < lockedUntil) { fail('locked'); return; }
        if (msg.v !== PROTOCOL) { fail('version'); return; }
        s.name = String(msg.name || 'Alguien').slice(0, 40);
        const mine = await invoke('pake_start', { password, tech: false });
        await invoke('pake_finish', { msg: String(msg.pake || '') });
        conn.send({ t: 'pake', pake: mine });
        step = 'confirm';
      } else if (was === 'confirm' && msg.t === 'confirm') {
        const fps = fingerprints(conn.peerConnection, 'host');
        if (!(await invoke('pake_verify', { label: 'tech-data', fps, tag: String(msg.tag || '') }))) { fail('pass'); return; }
        conn.send({ t: 'confirm', tag: await invoke('pake_confirm', { label: 'host-data', fps }) });
        clearTimeout(timer);
        s.authed = true;
        conn.off('data');
        afterAuth(s);
      } else fail('protocol');
    } catch (e) {
      console.warn('saludo', e);
      fail('pass'); // mensaje SPAKE2 roto = intento fallido
    }
  });

  conn.on('close', () => {
    clearTimeout(timer);
    if (session === s) {
      if (s.accepted) endSession('La otra persona terminó la sesión.');
      else { answerRequest(false); drop(); }
    }
  });
}

async function afterAuth(s) {
  const ok = await askPermission(s.name);
  if (!ok || session !== s || !s.conn.open) {
    if (session === s) { session = null; invoke('end_session'); }
    deny(s.conn, 'rejected');
    return;
  }
  s.control = $('#req-control').checked;
  s.allowFiles = $('#req-files').checked;
  startHostSession(s);
}

function deny(conn, reason) {
  try { conn.send({ t: 'denied', reason }); } catch { /* ya cerrada */ }
  setTimeout(() => conn.close(), 600);
}

let requestResolve = null;
let requestTimer = null;
function askPermission(name) {
  return new Promise((resolve) => {
    $('#req-name').textContent = name;
    $('#req-control').checked = true;
    $('#req-files').checked = true;
    let left = 30;
    $('#req-count').textContent = left;
    requestResolve = resolve;
    requestTimer = setInterval(() => { $('#req-count').textContent = --left; if (left <= 0) answerRequest(false); }, 1000);
    $('#dlg-request').showModal();
    $('#req-reject').focus();
    invoke('attention');
  });
}
function answerRequest(ok) {
  clearInterval(requestTimer);
  if ($('#dlg-request').open) $('#dlg-request').close();
  if (requestResolve) { const r = requestResolve; requestResolve = null; r(ok); }
}
$('#req-accept').addEventListener('click', () => answerRequest(true));
$('#req-reject').addEventListener('click', () => answerRequest(false));
$('#dlg-request').addEventListener('cancel', (e) => { e.preventDefault(); answerRequest(false); });

let monitors = 1;
// Con varios monitores Windows muestra su selector; con uno, se comparte la pantalla sin preguntar.
const capture = () => navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 30 } }, audio: false });

async function startHostSession(s) {
  const conn = s.conn;
  const stillHere = () => session === s && conn.open;
  let stream;
  try {
    stream = await capture();
  } catch (e) {
    console.warn('captura', e);
    if (stillHere()) deny(conn, 'capture');
    if (session === s) { session = null; invoke('end_session'); }
    toast('No se compartió la pantalla.', 'error');
    return;
  }
  if (!stillHere()) { stream.getTracks().forEach((t) => t.stop()); return; }

  // Permisos: los guarda Rust; la ventana solo los pide.
  await invoke('set_perms', { control: s.control, files: s.allowFiles });
  Object.assign(s, { accepted: true, files: new Map() });
  await useStream(s, stream);

  conn.on('data', onHostData);
  conn.send({ t: 'accepted', v: PROTOCOL, name: config.name, control: s.control, files: s.allowFiles });

  // La imagen sale en negro hasta comprobar las huellas DTLS de esta segunda conexión (onHostData: 'mconfirm').
  s.track.enabled = false;
  const call = peer.call(conn.peer, s.stream, { metadata: { session: true } });
  s.call = call;
  call.on('close', () => { if (session === s && s.call === call) endSession('Se cortó la imagen.'); });
  watchIce(call, () => tuneSender(call.peerConnection));
  s.mediaTimer = setTimeout(() => { if (session === s && !s.mediaOk) endSession('No se pudo verificar la conexión de la imagen.'); }, 30000);

  $('#hp-name').textContent = s.name;
  paintAvatar($('#hp-avatar'), s.name);
  $('#btn-other-screen').hidden = monitors < 2;
  updateControlUI();
  $('#host-chat-log').textContent = '';
  setView('host');
  await invoke('compact', { on: true });
  startTimer('#hp-timer');
}

// Pone una captura nueva en la sesión (al empezar o al cambiar de pantalla).
async function useStream(s, stream) {
  const track = stream.getVideoTracks()[0];
  if ('contentHint' in track) track.contentHint = 'detail';
  const { width, height } = track.getSettings();
  track.addEventListener('ended', () => { if (session === s && s.track === track) endSession('Dejaste de compartir la pantalla.'); });
  const old = s.stream;
  Object.assign(s, { stream, track, size: { width, height } });
  await invoke('start_input', s.size);
  if (old) old.getTracks().forEach((t) => t.stop());
}

$('#btn-other-screen').addEventListener('click', async () => {
  const s = session;
  if (!s || s.role !== 'host' || !s.accepted) return;
  let stream;
  try { stream = await capture(); } catch { return; } // canceló el selector: se sigue con la pantalla actual
  if (session !== s) { stream.getTracks().forEach((t) => t.stop()); return; }
  const track = stream.getVideoTracks()[0];
  track.enabled = !!s.mediaOk;
  const sender = s.call && s.call.peerConnection && s.call.peerConnection.getSenders().find((x) => x.track && x.track.kind === 'video');
  if (sender) await sender.replaceTrack(track);
  await useStream(s, stream);
  if (sender) tuneSender(s.call.peerConnection);
});

// Calidad: nitidez primero (texto legible), hasta 8 Mbit/s.
async function tuneSender(pc) {
  const sender = pc && pc.getSenders().find((s) => s.track && s.track.kind === 'video');
  if (!sender) return;
  try {
    const p = sender.getParameters();
    if (!p.encodings || !p.encodings.length) p.encodings = [{}];
    p.encodings[0].maxBitrate = 8_000_000;
    p.encodings[0].maxFramerate = 30;
    p.degradationPreference = 'maintain-resolution';
    await sender.setParameters(p);
  } catch (e) { console.warn('tuneSender', e); }
}

function watchIce(call, onConnected) {
  const tick = setInterval(() => {
    const pc = call.peerConnection;
    if (!pc) return;
    clearInterval(tick);
    let done = false;
    const check = () => {
      if (!done && pc.connectionState === 'connected') { done = true; if (onConnected) onConnected(); }
      if (pc.connectionState === 'failed') endSession('Se perdió la conexión entre los dos equipos.');
    };
    pc.addEventListener('connectionstatechange', check);
    check();
  }, 50);
  setTimeout(() => clearInterval(tick), 10000);
}

function onHostData(msg) {
  if (!session || session.role !== 'host' || !msg) return;
  // Rust decide si el control está permitido; aquí solo se reenvía.
  if (msg.t === 'in') { if (msg.e && typeof msg.e === 'object') invoke('send_input', { ev: msg.e }).catch(() => {}); }
  else if (msg.t === 'mconfirm') verifyMediaOnHost(session, String(msg.tag || ''));
  else if (msg.t === 'chat') { addChat('#host-chat-log', 'them', String(msg.text || '').slice(0, 1000)); invoke('attention'); }
  else if (msg.t === 'bye') endSession('La otra persona terminó la sesión.');
  else if (typeof msg.t === 'string' && msg.t.startsWith('file-')) onFileData(msg);
}

async function verifyMediaOnHost(s, tag) {
  if (s.mediaOk || s.mediaChecking) return;
  s.mediaChecking = true;
  try {
    const pc = await described(() => s.call && s.call.peerConnection);
    const fps = fingerprints(pc, 'host');
    if (!(await invoke('pake_verify', { label: 'tech-media', fps, tag }))) throw new Error('huellas');
    if (session !== s) return;
    s.mediaOk = true;
    clearTimeout(s.mediaTimer);
    s.track.enabled = true;
    s.conn.send({ t: 'mconfirm', tag: await invoke('pake_confirm', { label: 'host-media', fps }) });
  } catch (e) {
    console.warn('verificación de imagen', e);
    if (session === s) endSession('No se pudo verificar la conexión de la imagen: alguien podría estar interceptándola.');
  } finally { s.mediaChecking = false; }
}

// ---------- archivos que envía el técnico ----------
const MAX_FILE = 300 * 1024 * 1024;
const CHUNK = 64 * 1024;
function onFileData(msg) {
  const s = session;
  if (msg.t === 'file-start') {
    if (!s.allowFiles) { s.conn.send({ t: 'file-done', id: msg.id, ok: false, blocked: true }); return; }
    if (typeof msg.size === 'number' && msg.size >= 0 && msg.size <= MAX_FILE && s.files.size < 4) {
      s.files.set(msg.id, { name: String(msg.name || 'archivo').slice(0, 200), size: msg.size, parts: [], got: 0 });
    } else s.conn.send({ t: 'file-done', id: msg.id, ok: false });
  } else if (msg.t === 'file-chunk') {
    const f = s.files.get(msg.id);
    if (!f || !msg.data) return;
    const buf = msg.data instanceof ArrayBuffer ? new Uint8Array(msg.data) : new Uint8Array(msg.data.buffer || msg.data);
    f.parts.push(buf);
    f.got += buf.byteLength;
    if (f.got > f.size) s.files.delete(msg.id); // más de lo anunciado: se descarta
  } else if (msg.t === 'file-end') {
    const f = s.files.get(msg.id);
    s.files.delete(msg.id);
    if (f && f.got === f.size && s.allowFiles) saveReceived(s, f, msg.id);
    else s.conn.send({ t: 'file-done', id: msg.id, ok: false });
  }
}
async function saveReceived(s, f, id) {
  const all = new Uint8Array(f.got);
  let off = 0;
  for (const p of f.parts) { all.set(p, off); off += p.byteLength; }
  try {
    await window.__TAURI__.core.invoke('save_file', all, { headers: { 'x-name': encodeURIComponent(f.name) } });
    const li = addChat('#host-chat-log', 'sys', `Recibiste «${f.name}» en Descargas\\Supportly.`);
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Abrir carpeta';
    b.addEventListener('click', () => invoke('open_downloads'));
    li.append(b);
    if (s.conn.open) s.conn.send({ t: 'file-done', id, ok: true });
  } catch (e) {
    console.warn('save_file', e);
    if (s.conn.open) s.conn.send({ t: 'file-done', id, ok: false });
  }
}

function sendPerms() {
  session.conn.send({ t: 'perm', control: session.control, files: session.allowFiles });
  updateControlUI();
}
function updateControlUI() {
  const on = !!(session && session.control);
  $('#hp-control').checked = on;
  $('#hp-control-text').textContent = on ? 'Puede usar tu ratón y teclado' : 'Solo puede mirar';
  $('#hp-files').checked = !!(session && session.allowFiles);
  $('#hp-files-text').textContent = session && session.allowFiles ? 'Puede enviarte archivos' : 'No puede enviarte archivos';
}
// Cualquier cambio pasa por Rust: dar un permiso justo después de una acción remota se rechaza.
async function changePerms(control, files) {
  const s = session;
  if (!s || s.role !== 'host' || !s.accepted) return;
  try {
    await invoke('set_perms', { control, files });
    s.control = control;
    s.allowFiles = files;
    if (!files) s.files.clear(); // lo que estaba llegando se descarta
    sendPerms();
  } catch (e) {
    updateControlUI();
    toast(String(e) === 'remote' ? 'Para dar ese permiso, pide al técnico que deje de mover el ratón unos segundos.' : String(e), 'error');
  }
}
$('#hp-control').addEventListener('change', (e) => changePerms(e.target.checked, session && session.allowFiles));
$('#hp-files').addEventListener('change', (e) => changePerms(session && session.control, e.target.checked));
$('#btn-host-end').addEventListener('click', () => endSession());

// ---------------------------------------------------------------- TÉCNICO: me conecto a otro equipo
const idInput = $('#peer-id');
const passInput = $('#peer-pass');
idInput.addEventListener('input', () => {
  const digits = idInput.value.replace(/\D/g, '').slice(0, 9);
  idInput.value = formatId(digits);
  idInput.removeAttribute('aria-invalid');
  if (digits.length === 9) passInput.focus();
});
idInput.addEventListener('paste', (e) => {
  // "Código: 123 456 789 / Contraseña: abc234" pegado de una vez se reparte en los dos campos.
  const m = e.clipboardData.getData('text').match(/(\d[\d\s]{7,12}\d)\D+([a-z0-9]{6})/i);
  if (!m) return;
  e.preventDefault();
  idInput.value = formatId(m[1].replace(/\D/g, '').slice(0, 9));
  passInput.value = m[2].toLowerCase();
  $('#btn-connect').focus();
});
passInput.addEventListener('input', () => passInput.removeAttribute('aria-invalid'));

function formMsg(text, kind = '') { const el = $('#connect-msg'); el.textContent = text; el.className = `form-msg ${kind}`; }

$('#connect-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = idInput.value.replace(/\D/g, '');
  const pass = passInput.value.trim().toLowerCase();
  if (id.length !== 9) { idInput.setAttribute('aria-invalid', 'true'); formMsg('El código tiene 9 números.', 'error'); idInput.focus(); return; }
  if (id === config.id) { idInput.setAttribute('aria-invalid', 'true'); formMsg('Ese es tu propio código. Escribe el de la otra persona.', 'error'); return; }
  if (pass.length !== 6) { passInput.setAttribute('aria-invalid', 'true'); formMsg('La contraseña tiene 6 caracteres.', 'error'); passInput.focus(); return; }
  connectTo(id, pass);
});

let connectTimeout = null;
function connectTo(id, pass) {
  if (session) return;
  if (!peer || !peer.open) { formMsg('Aún no hay conexión con la red. Espera unos segundos.', 'error'); return; }
  $('#btn-connect').disabled = true;
  formMsg('Llamando al otro equipo…');

  const conn = peer.connect(APP.prefix + id, { reliable: true, metadata: { v: PROTOCOL } });
  session = { role: 'tech', conn, remoteId: id, accepted: false, name: '' };
  connectTimeout = setTimeout(() => {
    if (session && session.conn === conn && !session.accepted) {
      failConnect(conn.open ? 'La otra persona no respondió a tiempo.' : 'No se pudo abrir la conexión: una de las redes la bloquea.');
    }
  }, 60000);

  conn.on('open', async () => {
    formMsg('Comprobando la contraseña…');
    try {
      const pake = await invoke('pake_start', { password: pass, tech: true });
      if (session && session.conn === conn) conn.send({ t: 'hello', v: PROTOCOL, name: config.name, pake });
    } catch (e) { failConnect(String(e)); }
  });
  // Los mensajes se procesan de uno en uno y en orden (algunos esperan a Rust).
  let queue = Promise.resolve();
  conn.on('data', (msg) => { queue = queue.then(() => onTechData(conn, msg)).catch((e) => console.warn('mensaje', e)); });
  conn.on('close', () => {
    if (!session || session.conn !== conn) return;
    if (session.accepted) endSession('La otra persona terminó la sesión.'); else failConnect('Se cerró la conexión.');
  });
  conn.on('error', () => { if (session && session.conn === conn && !session.accepted) failConnect('No se pudo conectar.'); });
}

function failConnect(text) {
  clearTimeout(connectTimeout);
  invoke('end_session');
  if (session && session.role === 'tech') {
    try { session.conn.close(); } catch { /* ya cerrada */ }
    try { if (session.earlyCall) session.earlyCall.close(); } catch { /* nada */ }
    session = null;
  }
  $('#btn-connect').disabled = false;
  formMsg(text, 'error');
}

const DENIED = {
  pass: 'La contraseña no es correcta. Pídela otra vez: cambia después de cada sesión.',
  rejected: 'La otra persona rechazó la conexión.',
  busy: 'Ese equipo ya está en otra sesión.',
  unsupported: 'Ese equipo no puede recibir ayuda todavía.',
  locked: 'Demasiados intentos fallidos. Ese equipo no acepta conexiones durante 5 minutos.',
  capture: 'La otra persona no compartió su pantalla.',
  timeout: 'La conexión tardó demasiado. Inténtalo de nuevo.',
  version: 'El otro equipo tiene otra versión de Supportly. Actualizad los dos a la última.',
  protocol: 'El otro equipo respondió algo inesperado.',
};
const MITM = 'No se pudo verificar al otro equipo: alguien podría estar interceptando la conexión. Inténtalo de nuevo.';

async function onTechData(conn, msg) {
  if (!session || session.conn !== conn || !msg) return;
  if (msg.t === 'denied') {
    failConnect(DENIED[msg.reason] || 'No se pudo conectar.');
    if (msg.reason === 'pass') passInput.setAttribute('aria-invalid', 'true');
  } else if (msg.t === 'pake' && !session.pakeDone) {
    session.pakeDone = true;
    try {
      await invoke('pake_finish', { msg: String(msg.pake || '') });
      const fps = fingerprints(conn.peerConnection, 'tech');
      session.fps = fps;
      conn.send({ t: 'confirm', tag: await invoke('pake_confirm', { label: 'tech-data', fps }) });
    } catch (e) { console.warn(e); failConnect(MITM); }
  } else if (msg.t === 'confirm' && session.pakeDone && !session.authed) {
    const s = session;
    const ok = await invoke('pake_verify', { label: 'host-data', fps: s.fps || [], tag: String(msg.tag || '') });
    if (session !== s) return;
    if (!ok) { failConnect(MITM); return; }
    s.authed = true;
    formMsg('Esperando a que la otra persona acepte…');
  } else if (msg.t === 'mconfirm' && session.accepted && session.mediaSent && !session.mediaOk) {
    const s = session;
    const ok = await invoke('pake_verify', { label: 'host-media', fps: s.mediaFps || [], tag: String(msg.tag || '') });
    if (session !== s) return;
    if (ok) s.mediaOk = true; else endSession(MITM);
  } else if (msg.t === 'accepted' && session.authed && !session.accepted) {
    clearTimeout(connectTimeout);
    Object.assign(session, {
      accepted: true, name: String(msg.name || 'Equipo').slice(0, 40), control: msg.control !== false, files: msg.files === true, pending: new Map(),
    });
    enterTechSession();
    // La imagen pudo llegar antes que este mensaje.
    if (session.earlyCall) { const c = session.earlyCall; session.earlyCall = null; handleIncomingCall(c); }
  } else if (msg.t === 'chat') {
    addChat('#sess-chat-log', 'them', String(msg.text || '').slice(0, 1000));
    if ($('#sess-chat').hidden) $('#chat-badge').hidden = false;
  } else if (msg.t === 'perm') {
    const had = session.control;
    session.control = !!msg.control;
    session.files = !!msg.files;
    applyTechPerms();
    if (had && !session.control) toast('La otra persona quitó el control del ratón y teclado.');
  } else if (msg.t === 'file-done') {
    const name = session.pending.get(msg.id);
    if (name === undefined) return;
    session.pending.delete(msg.id);
    addChat('#sess-chat-log', 'sys', msg.ok ? `«${name}» llegó a Descargas\\Supportly del otro equipo.`
      : msg.blocked ? `La otra persona no permite recibir archivos. «${name}» no se envió.`
        : `No se pudo guardar «${name}» en el otro equipo.`);
  } else if (msg.t === 'bye') endSession('La otra persona terminó la sesión.');
}

function handleIncomingCall(call) {
  // Solo se acepta la imagen del equipo al que estamos llamando.
  if (!session || session.role !== 'tech' || call.peer !== session.conn.peer || session.call) { call.close(); return; }
  if (!session.accepted) { session.earlyCall = call; return; }
  const s = session;
  s.call = call;
  call.answer();
  call.on('stream', (stream) => { video.srcObject = stream; video.play().catch(() => {}); });
  call.on('close', () => { if (session === s && s.call === call) endSession('Se cortó la imagen.'); });
  watchIce(call, null);
  // Firma las huellas DTLS de la conexión de la imagen; el cliente no la enciende hasta comprobarla.
  described(() => call.peerConnection).then(async (pc) => {
    if (session !== s) return;
    s.mediaFps = fingerprints(pc, 'tech');
    s.conn.send({ t: 'mconfirm', tag: await invoke('pake_confirm', { label: 'tech-media', fps: s.mediaFps }) });
    s.mediaSent = true;
  }).catch(() => { if (session === s) endSession(MITM); });
  setTimeout(() => { if (session === s && !s.mediaOk) endSession('No se pudo verificar la conexión de la imagen.'); }, 30000);
}

function applyTechPerms() {
  $('#control-note').hidden = session.control;
  video.classList.toggle('no-control', !session.control);
  $('#btn-keys').disabled = !session.control;
  $('#btn-file').disabled = !session.files;
  $('#btn-file').title = session.files ? '' : 'La otra persona no permite recibir archivos';
}

$('#btn-file').addEventListener('click', () => $('#file-input').click());
$('#file-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || !session || session.role !== 'tech' || !session.accepted) return;
  if (file.size > MAX_FILE) { toast('El archivo pesa más de 300 MB.', 'error'); return; }
  sendFile(file);
});

async function sendFile(file) {
  const s = session;
  const conn = s.conn;
  const id = Math.random().toString(36).slice(2, 10);
  s.pending.set(id, file.name);
  if ($('#sess-chat').hidden) toggleChat(true);
  const li = addChat('#sess-chat-log', 'sys', `Enviando «${file.name}»… 0 %`);
  conn.send({ t: 'file-start', id, name: file.name, size: file.size });
  const dc = conn.dataChannel;
  for (let off = 0; off < file.size; off += CHUNK) {
    if (session !== s || !conn.open) return;
    while (dc && dc.bufferedAmount > 4 * 1024 * 1024) await new Promise((r) => setTimeout(r, 30));
    conn.send({ t: 'file-chunk', id, data: await file.slice(off, off + CHUNK).arrayBuffer() });
    li.textContent = `Enviando «${file.name}»… ${Math.min(100, Math.floor(((off + CHUNK) / file.size) * 100))} %`;
  }
  conn.send({ t: 'file-end', id });
  li.textContent = `«${file.name}» enviado. Esperando confirmación…`;
}

function enterTechSession() {
  rememberPeer(session.remoteId, session.name);
  $('#btn-connect').disabled = false;
  formMsg('');
  passInput.value = '';
  $('#sess-name').textContent = session.name;
  $('#stage-msg').hidden = false;
  $('#sess-chat-log').textContent = '';
  $('#sess-chat').hidden = true;
  $('#chat-badge').hidden = true;
  resetZoom();
  applyTechPerms();
  setView('session');
  startTimer('#sess-timer');
  video.focus();
}

// ---------------------------------------------------------------- ratón y teclado del técnico
const video = $('#remote');
video.addEventListener('playing', () => { $('#stage-msg').hidden = true; });

// Punto del vídeo en 0..1 (descontando las franjas de object-fit: contain).
function videoPoint(e, clamp = e.pointerId !== undefined && video.hasPointerCapture(e.pointerId)) {
  const r = video.getBoundingClientRect();
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return null;
  const scale = Math.min(r.width / vw, r.height / vh);
  const w = vw * scale, h = vh * scale;
  let x = (e.clientX - (r.left + (r.width - w) / 2)) / w;
  let y = (e.clientY - (r.top + (r.height - h) / 2)) / h;
  if (x < 0 || y < 0 || x > 1 || y > 1) {
    if (!clamp) return null; // durante un arrastre se pega al borde
    x = Math.min(1, Math.max(0, x));
    y = Math.min(1, Math.max(0, y));
  }
  return { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
}
const canControl = () => session && session.role === 'tech' && session.accepted && session.control && session.conn.open;
const sendIn = (e) => session.conn.send({ t: 'in', e });

// Movimientos agrupados a ~60 por segundo.
let pendingMove = null, moveTimer = null, lastMoveAt = 0, lastSent = { x: 0.5, y: 0.5 };
function flushMove() {
  moveTimer = null;
  if (pendingMove && canControl()) { sendIn({ k: 'move', ...pendingMove }); lastSent = pendingMove; }
  pendingMove = null;
  lastMoveAt = performance.now();
}
video.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch' || !canControl()) return;
  const p = videoPoint(e);
  if (!p) return;
  pendingMove = p;
  if (moveTimer) return;
  const wait = 16 - (performance.now() - lastMoveAt);
  if (wait <= 0) flushMove(); else moveTimer = setTimeout(flushMove, wait);
});
video.addEventListener('pointerdown', (e) => {
  video.focus();
  if (e.pointerType === 'touch' || !canControl()) return;
  const p = videoPoint(e);
  if (!p) return;
  e.preventDefault();
  video.setPointerCapture(e.pointerId);
  lastSent = p;
  sendIn({ k: 'down', b: e.button, ...p });
});
video.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'touch' || !canControl()) return;
  const p = videoPoint(e) || lastSent;
  if (moveTimer) { clearTimeout(moveTimer); moveTimer = null; pendingMove = null; }
  sendIn({ k: 'up', b: e.button, ...p });
});
video.addEventListener('contextmenu', (e) => e.preventDefault());
video.addEventListener('wheel', (e) => {
  if (!canControl()) return;
  e.preventDefault();
  const f = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1.2;
  sendIn({ k: 'wheel', dx: e.deltaX * f, dy: e.deltaY * f });
}, { passive: false });

// ---------------------------------------------------------------- gestos táctiles (teléfono)
// Zoom y desplazamiento locales de la imagen; videoPoint usa getBoundingClientRect, que ya incluye
// la transformación, así que el punto enviado al PC sigue siendo exacto.
const zoom = { s: 1, x: 0, y: 0 };
function applyZoom() {
  const r = video.parentElement.getBoundingClientRect();
  zoom.s = Math.min(5, Math.max(1, zoom.s));
  if (zoom.s === 1) { zoom.x = 0; zoom.y = 0; }
  zoom.x = Math.min(0, Math.max(r.width * (1 - zoom.s), zoom.x));
  zoom.y = Math.min(0, Math.max(r.height * (1 - zoom.s), zoom.y));
  video.style.transform = zoom.s === 1 ? '' : `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})`;
}
function resetZoom() { zoom.s = 1; applyZoom(); }

let touchLast = null;
function touchPoint(a, clamp) { return videoPoint({ clientX: a.x, clientY: a.y }, clamp); }
const gestures = window.Gestures.create({}, (a) => {
  if (a.type === 'zoom') {
    const r = video.parentElement.getBoundingClientRect();
    const cx = a.cx - r.left, cy = a.cy - r.top;
    const s = Math.min(5, Math.max(1, zoom.s * a.scale));
    const k = s / zoom.s;
    zoom.x = cx - (cx - zoom.x) * k;
    zoom.y = cy - (cy - zoom.y) * k;
    zoom.s = s;
    applyZoom();
    return;
  }
  if (a.type === 'pan') { zoom.x += a.dx; zoom.y += a.dy; applyZoom(); return; }
  if (a.type === 'hold') { if (navigator.vibrate) navigator.vibrate(25); return; }
  if (!canControl()) return;
  if (a.type === 'wheel') { sendIn({ k: 'wheel', dx: a.dx * 3, dy: a.dy * 3 }); return; }
  const dragging = a.type === 'drag' || a.type === 'release';
  const p = touchPoint(a, dragging) || (dragging ? touchLast : null);
  if (!p) return;
  touchLast = p;
  if (a.type === 'click') {
    sendIn({ k: 'move', ...p });
    sendIn({ k: 'down', b: 0, ...p });
    sendIn({ k: 'up', b: 0, ...p });
  } else if (a.type === 'press') {
    sendIn({ k: 'move', ...p });
    sendIn({ k: 'down', b: a.b, ...p });
  } else if (a.type === 'drag') {
    sendIn({ k: 'move', ...p });
  } else if (a.type === 'release') {
    sendIn({ k: 'up', b: a.b, ...p });
  }
});
video.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch') return;
  e.preventDefault();
  gestures.down(e.pointerId, e.clientX, e.clientY);
});
video.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch') gestures.move(e.pointerId, e.clientX, e.clientY); });
video.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch') gestures.up(e.pointerId, e.clientX, e.clientY); });
video.addEventListener('pointercancel', (e) => { if (e.pointerType === 'touch') gestures.cancel(); });
window.addEventListener('resize', applyZoom);

// ---------------------------------------------------------------- teclado del teléfono
// Campo oculto: se compara con lo anterior para enviar lo escrito (también lo que cambia el autocorrector)
// y Retroceso por cada carácter borrado.
const kbd = $('#kbd-sink');
let kbdPrev = '';
const tapKey = (code) => { sendIn({ k: 'kd', code, key: code }); sendIn({ k: 'ku', code, key: code }); };
$('#btn-kbd').addEventListener('click', () => { kbd.value = ''; kbdPrev = ''; kbd.focus(); });
kbd.addEventListener('input', () => {
  const v = kbd.value;
  let i = 0;
  while (i < v.length && i < kbdPrev.length && v[i] === kbdPrev[i]) i++;
  if (canControl()) {
    for (let n = kbdPrev.length - i; n > 0; n--) tapKey('Backspace');
    for (const ch of v.slice(i)) sendIn({ k: 'ch', ch });
  }
  kbdPrev = v;
});
kbd.addEventListener('keydown', (e) => {
  if (!canControl()) return;
  if (e.key === 'Enter') { e.preventDefault(); tapKey('Enter'); kbd.value = ''; kbdPrev = ''; }
  else if (e.key === 'Backspace' && !kbd.value) { e.preventDefault(); tapKey('Backspace'); }
});
kbd.addEventListener('blur', () => { kbd.value = ''; kbdPrev = ''; });

const heldKeys = new Set();
const typingInUI = (e) => e.target && (e.target.tagName === 'INPUT' || e.target.closest('dialog,.menu'));
window.addEventListener('keydown', (e) => {
  if (document.body.dataset.view !== 'session' || typingInUI(e) || !canControl()) return;
  e.preventDefault();
  if (e.key === 'Dead') return; // acento a medias: llega en la siguiente tecla ya compuesto (á, ü…)
  // Caracteres que escribe el teclado del técnico (ñ, acentos, @ con AltGr): se envían tal cual,
  // así no importa que los dos equipos tengan distinta distribución de teclado.
  const altGr = e.getModifierState && e.getModifierState('AltGraph');
  if ([...e.key].length === 1 && (altGr || (!e.ctrlKey && !e.altKey && !e.metaKey))) { sendIn({ k: 'ch', ch: e.key }); return; }
  heldKeys.add(e.code);
  sendIn({ k: 'kd', code: e.code, key: e.key });
});
window.addEventListener('keyup', (e) => {
  if (document.body.dataset.view !== 'session' || !heldKeys.has(e.code)) return;
  e.preventDefault();
  heldKeys.delete(e.code);
  if (canControl()) sendIn({ k: 'ku', code: e.code, key: e.key });
});
window.addEventListener('blur', () => {
  if (canControl()) for (const code of heldKeys) sendIn({ k: 'ku', code });
  heldKeys.clear();
});

// ---------------------------------------------------------------- barra de la sesión
const keysBtn = $('#btn-keys');
const keysMenu = $('#keys-menu');
function toggleKeys(open) {
  keysMenu.hidden = !open;
  keysBtn.setAttribute('aria-expanded', String(open));
  if (open) keysMenu.querySelector('button').focus();
}
keysBtn.addEventListener('click', () => toggleKeys(keysMenu.hidden));
keysMenu.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-combo]');
  if (!b) return;
  if (canControl()) sendIn({ k: 'combo', codes: b.dataset.combo.split(',') });
  toggleKeys(false);
  video.focus();
});
keysMenu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { toggleKeys(false); keysBtn.focus(); } });
document.addEventListener('click', (e) => { if (!e.target.closest('.menu-wrap')) toggleKeys(false); });

function toggleChat(open) {
  $('#sess-chat').hidden = !open;
  $('#btn-chat').setAttribute('aria-pressed', String(open));
  if (open) { $('#chat-badge').hidden = true; $('#sess-chat-input').focus(); } else video.focus();
}
$('#btn-chat').addEventListener('click', () => toggleChat($('#sess-chat').hidden));

async function setFullscreen(on) {
  document.body.classList.toggle('fullscreen', on);
  $('#btn-full').setAttribute('aria-pressed', String(on));
  $('#btn-full .lbl').textContent = on ? 'Salir de pantalla completa' : 'Pantalla completa';
  await invoke('fullscreen', { on });
}
$('#btn-full').addEventListener('click', () => { setFullscreen(!document.body.classList.contains('fullscreen')); video.focus(); });
$('#btn-end').addEventListener('click', () => endSession());

// ---------------------------------------------------------------- común
let timer = null;
function startTimer(sel) {
  clearInterval(timer);
  const t0 = Date.now();
  const el = $(sel);
  const tick = () => {
    const s = Math.floor((Date.now() - t0) / 1000);
    const h = Math.floor(s / 3600);
    const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    el.textContent = h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  };
  tick();
  timer = setInterval(tick, 1000);
}

function addChat(sel, who, text) {
  const li = document.createElement('li');
  li.className = who;
  li.textContent = text;
  const log = $(sel);
  log.append(li);
  log.scrollTop = log.scrollHeight;
  return li;
}
document.querySelectorAll('form[data-chat]').forEach((form) => {
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = form.querySelector('input');
    const text = input.value.trim();
    if (!text || !session || !session.accepted) return;
    session.conn.send({ t: 'chat', text });
    addChat(session.role === 'host' ? '#host-chat-log' : '#sess-chat-log', 'me', text);
    input.value = '';
  });
});

let ending = false;
async function endSession(reason) {
  if (!session || ending) return;
  ending = true;
  const s = session;
  try { if (s.conn.open) s.conn.send({ t: 'bye' }); } catch { /* ya cerrada */ }
  session = null;
  clearInterval(timer);
  clearTimeout(connectTimeout);
  heldKeys.clear();
  setTimeout(() => {
    try { if (s.call) s.call.close(); } catch { /* nada */ }
    try { s.conn.close(); } catch { /* nada */ }
  }, 300);

  clearTimeout(s.mediaTimer);
  await invoke('end_session'); // Rust quita permisos, suelta teclas y botones y borra la clave
  if (s.role === 'host') {
    if (s.stream) s.stream.getTracks().forEach((t) => t.stop());
    await invoke('compact', { on: false });
    password = genPassword(); // contraseña nueva después de cada sesión
    renderIdentity();
  } else {
    video.srcObject = null;
    gestures.cancel();
    resetZoom();
    if (document.body.classList.contains('fullscreen')) await setFullscreen(false);
    $('#btn-connect').disabled = false;
  }
  setView('home');
  if (s.accepted) toast(reason || 'Sesión terminada.');
  ending = false;
  if (!peer || peer.destroyed || !peer.open) connectNetwork();
}
window.addEventListener('beforeunload', () => { try { if (session && session.conn.open) session.conn.send({ t: 'bye' }); } catch { /* nada */ } });

// ---------------------------------------------------------------- equipos recientes
// Solo código, nombre y fecha en este equipo; nunca la contraseña.
const RECENT_KEY = 'supportly-recent';
const RECENT_MAX = 8;
function loadRecent() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(list) ? list.filter((p) => p && /^\d{9}$/.test(p.id)).slice(0, RECENT_MAX) : [];
  } catch { return []; }
}
function saveRecent(list) { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX))); renderRecent(); }
function rememberPeer(id, name) {
  saveRecent([{ id, name: String(name || '').slice(0, 40), t: Date.now() }, ...loadRecent().filter((p) => p.id !== id)]);
}
function renderRecent() {
  const list = loadRecent();
  const ul = $('#recent-list');
  ul.textContent = '';
  $('#recent-empty').hidden = list.length > 0;
  for (const p of list) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'peer';
    const av = document.createElement('span');
    av.className = 'avatar';
    av.setAttribute('aria-hidden', 'true');
    paintAvatar(av, p.name || p.id);
    const name = document.createElement('span');
    name.className = 'peer-name';
    name.textContent = p.name || 'Equipo sin nombre';
    const id = document.createElement('span');
    id.className = 'peer-id';
    id.textContent = formatId(p.id);
    b.append(av, name, id);
    b.setAttribute('aria-label', `${name.textContent}, código ${id.textContent}. Usar este código`);
    b.addEventListener('click', () => {
      idInput.value = formatId(p.id);
      idInput.removeAttribute('aria-invalid');
      passInput.value = '';
      passInput.focus();
      formMsg(`Pide la contraseña a ${name.textContent}: cambia en cada sesión.`);
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'peer-del';
    del.setAttribute('aria-label', `Quitar ${name.textContent} de recientes`);
    del.title = 'Quitar de recientes';
    del.innerHTML = '<svg><use href="#i-end"/></svg>';
    del.addEventListener('click', () => saveRecent(loadRecent().filter((x) => x.id !== p.id)));
    li.append(b, del);
    ul.append(li);
  }
}

// ---------------------------------------------------------------- inicio
$('#btn-admin').addEventListener('click', async () => {
  try { await invoke('relaunch_admin'); } catch (e) { toast(String(e), 'error'); }
});
$('#btn-new-pass').addEventListener('click', () => { password = genPassword(); renderIdentity(); toast('Contraseña cambiada.'); });
$('#btn-copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText(`Código de ${APP.name}: ${formatId(config.id)}\nContraseña: ${password}`);
  toast('Código y contraseña copiados.');
});
$('#name-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#set-name').value.trim();
  if (!name) return;
  config = await invoke('save_config', { config: { ...config, name } });
  renderIdentity();
  $('.me').open = false;
  toast('Nombre guardado.');
});
$('.me').addEventListener('toggle', () => { $('#set-name').value = config.name; });

(async function init() {
  document.querySelectorAll('.app-name').forEach((el) => { el.textContent = APP.name; });
  if (IS_ANDROID) document.body.classList.add('android');
  config = await invoke('load_config');
  if (!/^\d{9}$/.test(config.id)) config = await invoke('save_config', { config: { ...config, id: genId() } });
  password = genPassword();
  renderIdentity();
  renderRecent();
  monitors = await invoke('monitor_count');
  $('#req-screen-note').hidden = monitors < 2;
  const admin = await invoke('is_admin');
  $('#admin-off').hidden = admin;
  $('#admin-on').hidden = !admin;
  setView('home');
  connectNetwork();
}());
