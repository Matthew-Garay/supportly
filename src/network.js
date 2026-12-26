'use strict';
// Configuración de red de Supportly: el ÚNICO archivo que hay que tocar para cambiar servidores.
// - peer: servidor de señalización PeerJS (solo presenta a los dos equipos; no ve la imagen ni la
//   contraseña, y si intentara meterse en medio, la comprobación SPAKE2 + DTLS corta la sesión).
// - iceServers: STUN para descubrir la dirección pública y, opcionalmente, TURN para retransmitir
//   cuando la conexión directa no es posible (p. ej. datos móviles en los dos lados).
window.NETWORK = Object.freeze({
  peer: { host: '0.peerjs.com', port: 443, path: '/', secure: true, key: 'peerjs' },
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: 'stun:stun.cloudflare.com:3478' },
    // No existe un TURN público y gratuito sin cuenta que funcione (Open Relay de Metered murió en 2026).
    // Si tienes uno propio o de un proveedor, añádelo así:
    // { urls: ['turn:tu-servidor:3478', 'turns:tu-servidor:5349'], username: 'usuario', credential: 'clave' },
  ],
});
