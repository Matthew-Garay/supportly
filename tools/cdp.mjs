// Mini cliente CDP para WebView2: abrir(port) -> { eval(expr, gesture), shot(path), close() }
import fs from 'node:fs';

export async function abrir(port, tries = 60) {
  let list;
  for (let i = 0; i < tries; i++) {
    try { list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (list.some((t) => t.type === 'page')) break; } catch { /* aún no */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const page = list.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let n = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  };
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  return {
    send,
    async eval(expression, userGesture = false) {
      const d = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture });
      if (d.result?.exceptionDetails) throw new Error(JSON.stringify(d.result.exceptionDetails.exception?.description || d.result.exceptionDetails.text));
      return d.result?.result?.value;
    },
    async shot(path) {
      const d = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path, Buffer.from(d.result.data, 'base64'));
    },
    close() { ws.close(); },
  };
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
