// Pruebas de los gestos táctiles: node --test tools/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

globalThis.window = globalThis;
createRequire(import.meta.url)('../src/gestures.js');

// Reloj y temporizadores falsos para no esperar de verdad.
function setup() {
  let t = 0;
  const timers = new Map();
  let nextId = 1;
  const out = [];
  const g = window.Gestures.create({
    now: () => t,
    setTimer: (fn, ms) => { const id = nextId++; timers.set(id, { fn, at: t + ms }); return id; },
    clearTimer: (id) => timers.delete(id),
  }, (a) => out.push(a));
  const advance = (ms) => {
    t += ms;
    for (const [id, tm] of [...timers]) if (tm.at <= t) { timers.delete(id); tm.fn(); }
  };
  return { g, out, advance, types: () => out.map((a) => a.type) };
}

test('toque corto = clic izquierdo en ese punto', () => {
  const { g, out, advance } = setup();
  g.down(1, 100, 200);
  advance(120);
  g.up(1, 102, 201);
  assert.deepEqual(out, [{ type: 'click', x: 100, y: 200, b: 0 }]);
});

test('mantener 500 ms sin moverse = clic derecho al soltar', () => {
  const { g, out, advance, types } = setup();
  g.down(1, 50, 60);
  advance(520);
  g.up(1, 51, 60);
  assert.deepEqual(types(), ['hold', 'press', 'release']);
  assert.equal(out[1].b, 2);
  assert.equal(out[2].b, 2);
  assert.equal(out[1].x, 50);
});

test('mantener y arrastrar = botón izquierdo pulsado mientras se mueve', () => {
  const { g, out, advance, types } = setup();
  g.down(1, 10, 10);
  advance(520);
  g.move(1, 40, 10);
  g.move(1, 80, 30);
  g.up(1, 80, 30);
  assert.deepEqual(types(), ['hold', 'press', 'drag', 'drag', 'release']);
  assert.deepEqual(out[1], { type: 'press', x: 10, y: 10, b: 0 });
  assert.deepEqual(out[3], { type: 'drag', x: 80, y: 30 });
  assert.deepEqual(out[4], { type: 'release', x: 80, y: 30, b: 0 });
});

test('mover un dedo antes de 500 ms no pulsa nada: es desplazar la imagen', () => {
  const { g, out, advance, types } = setup();
  g.down(1, 100, 100);
  advance(100);
  g.move(1, 130, 100);
  advance(600);
  g.move(1, 150, 110);
  g.up(1, 150, 110);
  assert.deepEqual(types(), ['pan', 'pan']);
  assert.deepEqual(out[0], { type: 'pan', dx: 30, dy: 0 });
  assert.deepEqual(out[1], { type: 'pan', dx: 20, dy: 10 });
});

test('dos dedos en paralelo = rueda del ratón (dedos arriba = bajar)', () => {
  const { g, out, types } = setup();
  g.down(1, 100, 300);
  g.down(2, 200, 300);
  g.move(1, 100, 260);
  g.move(2, 200, 260);
  g.up(1, 100, 260);
  g.up(2, 200, 260);
  assert.ok(types().every((t) => t === 'wheel'));
  const dy = out.reduce((s, a) => s + a.dy, 0);
  assert.ok(dy > 0, `dy=${dy}`);
});

test('separar dos dedos = acercar (zoom > 1) alrededor del punto medio', () => {
  const { g, out } = setup();
  g.down(1, 100, 100);
  g.down(2, 200, 100);
  g.move(1, 60, 100);
  g.move(2, 240, 100);
  const zooms = out.filter((a) => a.type === 'zoom');
  assert.ok(zooms.length > 0);
  const total = zooms.reduce((s, a) => s * a.scale, 1);
  assert.ok(total > 1.5, `total=${total}`);
  assert.equal(zooms.at(-1).cx, 150);
  assert.ok(!out.some((a) => a.type === 'wheel'));
});

test('un segundo dedo durante un arrastre suelta el botón antes de nada más', () => {
  const { g, advance, types } = setup();
  g.down(1, 10, 10);
  advance(520);
  g.move(1, 40, 10);
  g.down(2, 200, 200);
  g.move(2, 200, 150);
  g.move(1, 40, -40);
  const t = types();
  assert.equal(t.indexOf('release'), 3);
  assert.equal(t.filter((x) => x === 'release').length, 1);
});

test('segundo dedo mientras se mantiene (sin mover) no deja clic derecho pendiente', () => {
  const { g, advance, types } = setup();
  g.down(1, 10, 10);
  advance(520);
  g.down(2, 100, 10);
  g.up(1, 10, 10);
  g.up(2, 100, 10);
  assert.ok(!types().includes('press'));
});

test('cancel() con el botón pulsado lo suelta', () => {
  const { g, advance, types } = setup();
  g.down(1, 10, 10);
  advance(520);
  g.move(1, 40, 10);
  g.cancel();
  assert.equal(types().at(-1), 'release');
});
