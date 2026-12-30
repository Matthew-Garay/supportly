'use strict';
// Gestos táctiles del técnico en el teléfono, sin tocar el DOM (se prueban con node).
// Un dedo: toque = clic; mantener = clic derecho; mantener y arrastrar = arrastrar; mover rápido = desplazar la imagen.
// Dos dedos: en paralelo = rueda; pellizcar = zoom de la imagen.
(function (root) {
  function create(opts, on) {
    const holdMs = opts.holdMs ?? 500;
    const slop = opts.slop ?? 10;
    const pinchStart = opts.pinchStart ?? 0.08; // 8 % de cambio de distancia = es zoom, no rueda
    const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = opts.clearTimer ?? ((id) => clearTimeout(id));

    const pts = new Map(); // id -> {x, y}
    // idle | pending (1 dedo, aún nada) | held (1 dedo quieto 500 ms) | drag (botón izquierdo pulsado)
    // | pan (desplazando la imagen) | two (dos dedos) | done (esperando que se levanten todos)
    let mode = 'idle';
    let start = null, last = null, timer = null;
    let two = null; // {d0, dPrev, mid, zooming}

    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const midOf = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const stopTimer = () => { if (timer !== null) { clearTimer(timer); timer = null; } };
    const releaseIfDragging = () => {
      if (mode === 'drag') on({ type: 'release', x: last.x, y: last.y, b: 0 });
    };

    function down(id, x, y) {
      pts.set(id, { x, y });
      if (pts.size === 1 && mode === 'idle') {
        mode = 'pending';
        start = { x, y };
        last = { x, y };
        timer = setTimer(() => {
          timer = null;
          if (mode === 'pending') { mode = 'held'; on({ type: 'hold', x: start.x, y: start.y }); }
        }, holdMs);
      } else if (pts.size === 2) {
        stopTimer();
        releaseIfDragging();
        const [a, b] = [...pts.values()];
        const d = dist(a, b);
        two = { d0: d, dPrev: d, mid: midOf(a, b), zooming: false };
        mode = 'two';
      }
    }

    function move(id, x, y) {
      if (!pts.has(id)) return;
      pts.set(id, { x, y });
      if (mode === 'pending') {
        if (Math.hypot(x - start.x, y - start.y) > slop) {
          stopTimer();
          mode = 'pan';
          on({ type: 'pan', dx: x - last.x, dy: y - last.y });
          last = { x, y };
        }
      } else if (mode === 'pan') {
        on({ type: 'pan', dx: x - last.x, dy: y - last.y });
        last = { x, y };
      } else if (mode === 'held') {
        if (Math.hypot(x - start.x, y - start.y) > slop) {
          mode = 'drag';
          on({ type: 'press', x: start.x, y: start.y, b: 0 });
          on({ type: 'drag', x, y });
          last = { x, y };
        }
      } else if (mode === 'drag') {
        on({ type: 'drag', x, y });
        last = { x, y };
      } else if (mode === 'two' && pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = dist(a, b);
        const mid = midOf(a, b);
        if (!two.zooming && Math.abs(d / two.d0 - 1) > pinchStart) two.zooming = true;
        if (two.zooming) {
          if (two.dPrev > 0 && d > 0) on({ type: 'zoom', scale: d / two.dPrev, cx: mid.x, cy: mid.y });
          if (mid.x !== two.mid.x || mid.y !== two.mid.y) on({ type: 'pan', dx: mid.x - two.mid.x, dy: mid.y - two.mid.y });
        } else if (mid.x !== two.mid.x || mid.y !== two.mid.y) {
          // Dedos hacia arriba = bajar en la página, como al deslizar en el teléfono.
          on({ type: 'wheel', dx: two.mid.x - mid.x, dy: two.mid.y - mid.y });
        }
        two.dPrev = d;
        two.mid = mid;
      }
    }

    function up(id, x, y) {
      if (!pts.has(id)) return;
      pts.delete(id);
      if (mode === 'pending') {
        stopTimer();
        on({ type: 'click', x: start.x, y: start.y, b: 0 });
      } else if (mode === 'held') {
        on({ type: 'press', x: start.x, y: start.y, b: 2 });
        on({ type: 'release', x: start.x, y: start.y, b: 2 });
      } else if (mode === 'drag') {
        on({ type: 'release', x, y, b: 0 });
      }
      // Al levantar uno de dos dedos, se ignora el resto hasta soltar todos.
      if (pts.size === 0) { mode = 'idle'; two = null; stopTimer(); } else mode = 'done';
    }

    function cancel() {
      stopTimer();
      releaseIfDragging();
      pts.clear();
      mode = 'idle';
      two = null;
    }

    return { down, move, up, cancel };
  }
  root.Gestures = { create };
}(typeof window !== 'undefined' ? window : globalThis));
