// Local, deterministic stand tests. There are no accounts, real passwords,
// peripherals or network requests involved in this suite.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../dist', file), 'utf8');

async function counter() {
  const { createStandVault, STAND_STORE } = await import('../dist/stand-vault.js');
  const map = new Map(), ivs = new Set();
  const pass = crypto.randomUUID(), invalid = crypto.randomUUID();
  const storage = {
    getItem: key => map.get(key) ?? null,
    setItem(key, value) {
      assert.equal(key, STAND_STORE);
      assert(!value.includes(pass));
      const data = JSON.parse(value);
      assert.deepEqual(Object.keys(data).sort(), ['active', 'cipher', 'iv', 'salt']);
      assert.equal(typeof data.active, 'boolean');
      assert.equal(atob(data.cipher).length, 24);
      assert(!ivs.has(data.iv));
      ivs.add(data.iv);
      map.set(key, value);
    }
  };
  let now = 100, pending = Promise.resolve();
  const locks = { request(key, fn) {
    assert.equal(key, STAND_STORE);
    const result = pending.then(fn);
    pending = result.catch(() => {});
    return result;
  } };
  const make = () => createStandVault(storage, locks, () => now);
  const a = make();
  const rejects = (op, code) => assert.rejects(op, e => e.code === code);
  assert(!createStandVault(null).status().available);
  assert(!createStandVault({ getItem() { throw Error('private'); } }).status().available);
  assert(!a.status().configured);
  await rejects(a.authenticate('short','create'), 'short');
  await rejects(a.authenticate(pass,'create', () => false), 'cancelled');
  assert.equal(map.size, 0);
  await a.authenticate(pass,'create');
  assert.deepEqual(a.status(), {configured:true, active:true, ready:true, available:true});
  await rejects(a.authenticate(invalid, 'create'), 'changed');
  // Simulate loading the base URL in a second tab without a key.
  const b = make();
  assert.deepEqual(b.status(), {configured:true, active:true, ready:false, available:true});
  await rejects(b.count(), 'paused');
  for (let attempt = 0; attempt < 5; attempt++)
    await rejects(b.authenticate(invalid, 'admin'), attempt === 4 ? 'wait' : 'wrong');
  await rejects(b.authenticate(pass, 'admin'), 'wait');
  now += 30001;
  let valid = true;
  const panel = await b.authenticate(pass, 'admin', () => valid);
  assert.equal(panel.total, 0);
  await panel.resume();
  valid = false;
  await rejects(panel.exit(), 'cancelled');
  await rejects(panel.reset(), 'cancelled');
  // Adjacent participants and two authorised tabs share one total.
  await Promise.all(Array.from({ length: 50 }, (_, i) => (i % 2 ? a : b).count()));
  const admin = await a.authenticate(pass, 'admin');
  assert.equal(admin.total, 50);
  await admin.exit();
  assert(!b.status().active && !b.status().ready);
  await rejects(b.count(), 'paused');
  await rejects(b.authenticate(invalid, 'start'), 'wrong');
  assert(!a.status().active);
  const c = createStandVault(storage);
  await c.authenticate(pass, 'start');
  const later = await c.authenticate(pass, 'admin');
  assert.equal(later.total, 50);
  await later.reset();
  assert.equal((await c.authenticate(pass, 'admin')).total, 0);
  const saved = map.get(STAND_STORE);
  const corrupt = JSON.parse(saved);
  corrupt.cipher = (corrupt.cipher[0] === 'A' ? 'B' : 'A') + corrupt.cipher.slice(1);
  map.set(STAND_STORE, JSON.stringify(corrupt));
  await rejects(c.authenticate(pass, 'admin'), 'wrong');
  assert.equal(map.size, 1);
  map.set(STAND_STORE, '{');
  assert(!make().status().available && make().status().active);
}

async function guidance() {
  const { framingHint, cameraCrop, sampleLight, startFraming } = await import('../dist/framing.js');
  const { translations } = await import('../dist/translations.js');
  const frame = { clientWidth: 200, clientHeight: 200 };
  const video = { videoWidth: 640, videoHeight: 480, srcObject: {}, readyState: 3 };
  assert.deepEqual(cameraCrop(640, 480, 200, 200), [80, 0, 480, 480]);
  assert.deepEqual(cameraCrop(480, 640, 200, 200), [0, 80, 480, 480]);
  const face = { x: 30, y: 20, width: 40, height: 50 };
  const hint = (boxes, light = 110, mirror = false) => framingHint(boxes, 100, 100, light, mirror);
  assert.equal(hint([]), 'frameFind');
  assert.equal(hint([face]), 'frameReady');
  assert.equal(hint([face, face]), 'frameOne');
  assert.equal(hint([face], 40), 'frameDim');
  assert.equal(hint([face], 230), 'frameBright');
  assert.equal(hint([{ ...face, x: 6 }]), 'frameRight');
  assert.equal(hint([{ ...face, x: 6 }], 110, true), 'frameLeft');
  assert.equal(hint([{ ...face, y: 1 }]), 'frameDown');
  assert.equal(hint([{ ...face, y: 44 }]), 'frameUp');
  assert.equal(hint([{ ...face, height: 90 }]), 'frameBack');
  assert.equal(hint([{ ...face, height: 21, y: 35 }]), 'frameCloser');
  const data = new Uint8ClampedArray(16).fill(100);
  assert(Math.abs(sampleLight({getImageData: () => ({data})}, 2, 2) - 100) < .01);
  assert(data.every(n => n === 0));
  for (const code of Object.keys(translations)) {
    for (const key of read('framing.js').matchAll(/'(frame[A-Z]\w+)'/g)) assert(translations[code][key[1]]);
  }
  for (const file of ['stand-controls.js','stand-vault.js','framing.js']) {
    assert(!/fetch\(|sendBeacon|XMLHttpRequest|toDataURL|toBlob|indexedDB|WebSocket|console\./.test(read(file)));
  }
  // Release the preview immediately when the countdown starts. Late detector
  // responses cannot touch the badge or schedule another frame.
  const canvas = { getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4).fill(120) }) }) };
  const oldTimeout = global.setTimeout;
  let next, finish, running = 0;
  const hints = [];
  global.document = { hidden:false, createElement(tag) { assert.equal(tag,'canvas'); return canvas; } };
  global.setTimeout = cb => { assert(!next); next = cb; };
  const faceapi = {
    TinyFaceDetectorOptions: class {},
    tf: { getBackend: () => 'cpu' },
    async detectAllFaces() {
      assert.equal(++running, 1);
      await new Promise(resolve => { finish = resolve; });
      running--;
      return [{ box:{ x:78, y:53, width:100, height:128 } }];
    }
  };
  try {
    const stop = startFraming({ video, frame, faceapi, mirrored:true, onHint: key => hints.push(key) });
    const tick = () => { const task = next; next = null; return task(); };
    let job = tick(); assert(!next); finish(); await job;
    assert.deepEqual(hints, ['frameReady']);
    job = tick(); stop(); finish(); await job;
    assert.equal(canvas.width, 1); assert.equal(canvas.height, 1);
    assert.deepEqual(hints, ['frameReady']); assert(!next);
  } finally { global.setTimeout = oldTimeout; delete global.document; }
}

(async () => {
  await counter(); await guidance();
  console.log(JSON.stringify({status:'passed', encrypted_stand:true, anonymous_counts:50, tabs:2, reload_locked:true, live_guidance:true}));
})().catch(error => { console.error(error); process.exit(1); });
