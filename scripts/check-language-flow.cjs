// DOM-level application integration in Node. This does not replace a camera
// or layout test on the real iPad; it checks state and translated output.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../dist');
class Element {
  constructor(tag, attrs) {
    this.tagName = tag.toUpperCase(); this.attrs = attrs; this.id = attrs.id; this.dataset = {};
    for (const [key, value] of Object.entries(attrs)) if (key.startsWith('data-')) this.dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
    this.hidden = 'hidden' in attrs; this.open = false; this.disabled = false; this.style = {}; this.className = attrs.class || ''; this.textContent = ''; this.innerHTML = ''; this.listeners = {};
    this.classList = { toggle: (name, force) => { const set = new Set(this.className.split(' ').filter(Boolean)); const add = force === undefined ? !set.has(name) : force; if (add) set.add(name); else set.delete(name); this.className = [...set].join(' '); } };
    if (tag === 'video') { this.videoWidth = 640; this.videoHeight = 480; }
    if (this.id === 'viewfinder') { this.clientWidth = 400; this.clientHeight = 343; }
  }
  setAttribute(name, value) { this.attrs[name] = value; if (name === 'open') this.open = true; }
  removeAttribute(name) { delete this.attrs[name]; if (name === 'src') delete this.src; if (name === 'open') this.open = false; }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  async fire(type, event = {}) { for (const listener of this.listeners[type] || []) await listener({ target: this, ...event }); }
  querySelector(selector) {
    if (selector !== '.biography-photos') return null;
    const child = new Element('div', {}), parent = this;
    Object.defineProperty(child, 'innerHTML', { set(value) { parent.innerHTML = parent.innerHTML.replace('<div class="biography-photos"></div>', '<div class="biography-photos">' + value + '</div>'); } });
    return child;
  }
  focus() {} scrollIntoView() {} click() {}
  showModal() { this.open = true; }
  close() { this.open = false; this.fire('close'); }
  play() { assert.equal(this.hidden, false, 'The camera must be visible before playback'); assert.equal(this.muted, true); return Promise.resolve(); }
  getContext() { return { drawImage() {}, getImageData() { return { data: new Uint8ClampedArray(this.width * this.height * 4) }; } }; }
  toDataURL() { return 'data:image/jpeg;base64,TEST_PHOTO'; }
}
async function main() {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const elements = [...html.matchAll(/<([a-z][\w-]*)\b([^>]*?)>/gi)].map(match => {
    const attrs = {}; for (const attr of match[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attrs[attr[1]] = attr[2] ?? '';
    return new Element(match[1], attrs);
  });
  const byId = id => elements.find(e => e.id === id);
  const docListeners = {};
  global.document = {
    documentElement: { dataset: {} }, hidden: false,
    getElementById: byId,
    querySelectorAll(selector) {
      if (selector === 'dialog[open]') return elements.filter(e => e.tagName === 'DIALOG' && e.open);
      if (selector === 'dialog') return elements.filter(e => e.tagName === 'DIALOG');
      if (selector === '.dialog-close') return elements.filter(e => e.className.includes('dialog-close'));
      const attribute = selector.match(/^\[([^\]]+)\]$/)?.[1];
      return attribute ? elements.filter(e => attribute in e.attrs) : [];
    },
    addEventListener(type, listener) { (docListeners[type] ||= []).push(listener); },
    dispatchEvent(event) { for (const listener of docListeners[event.type] || []) listener(event); return true; }
  };
  global.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };
  const mode = process.argv[2] || 'default';
  const stand = mode === 'stand';
  const search = '?lang=pt&unrelated=example' + (stand ? '&stand=1' : '');
  global.location = { href: 'https://example.test/' + search, search };
  const delays = new Map();
  let expireAdmin;
  const originalTimeout = global.setTimeout;
  global.setTimeout = (fn, ms, ...args) => {
    if (stand && ms === 30000) { expireAdmin = fn; return {}; }
    if (ms !== 45000 && ms !== 90000) return originalTimeout(fn, ms === 650 ? 0 : ms, ...args);
    const id = { ms };
    delays.set(id, fn);
    return id;
  };
  const originalClear = global.clearTimeout;
  global.clearTimeout = id => { if (!delays.delete(id)) originalClear(id); };
  function expire() {
    assert.equal(delays.size, 1, 'Only the current participant may have a pending timeout');
    const [id, fn] = delays.entries().next().value;
    assert.equal(id.ms, stand ? 45000 : 90000);
    delays.delete(id);
    fn();
  }
  global.history = { replaceState(_state, _title, url) { location.href = url.toString(); location.search = new URL(url).search; } };
  let tracksStopped = 0; let comparisons = 0; let detectionCalls = 0; let requestCount = 0; let denyCamera = false;
  const modelLoads = [];
  let lastDescriptor, lastFacing, whenComparing;
  const requests = [];
  Object.defineProperty(global, 'navigator', { value: { onLine: true, mediaDevices: { async getUserMedia(options) { lastFacing = options.video.facingMode.ideal; assert.equal(options.audio, false); requestCount++; if (denyCamera) throw {name:'NotAllowedError'}; return { getTracks: () => [{ stop() { tracksStopped++; } }] }; } } }, configurable: true });
  const gallery = JSON.parse(fs.readFileSync(path.join(root, 'gallery.json'), 'utf8'));
  const text = JSON.parse(fs.readFileSync(path.join(root, 'saints-text.json'), 'utf8'));
  const net = name => ({ async loadFromUri() { modelLoads.push(name); } });
  const detection = { box: { x: 120, y: 80, width: 150, height: 180 } };
  const windowListeners = {};
  global.window = { isSecureContext: true, top: mode === 'frame' ? {} : undefined, addEventListener(type, listener) { (windowListeners[type] ||= []).push(listener); }, faceapi: {
    tf: { async setBackend() { return true; }, getBackend() { return 'cpu'; }, tensor3d() { return { dispose() {} }; } },
    nets: { tinyFaceDetector: net('tiny'), ssdMobilenetv1: net('ssd'), faceLandmark68Net: net('landmarks'), faceRecognitionNet: net('recognition') },
    SsdMobilenetv1Options: class {},
    TinyFaceDetectorOptions: class {},
    detectAllFaces() { detectionCalls++; return Promise.resolve([detection]); },
    DetectAllFaceLandmarksTask: class {
      constructor(parent) { this.parent = parent; }
      async withFaceDescriptors() {
        comparisons++;
        const faces = await this.parent;
        lastDescriptor = Float32Array.from(gallery[0].descriptor);
        await whenComparing?.();
        return faces.map(face => ({ ...face, descriptor: lastDescriptor }));
      }
    }
  } };
  const saved = new Map();
  window.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  const secret = crypto.randomUUID();
  const verify = async (value = secret) => {
    byId('access-password').value = value;
    await byId('access-submit').fire('click');
    assert.equal(byId('access-password').value, '');
  };
  global.requestAnimationFrame = callback => setImmediate(callback);
  global.Image = class { constructor() { this.naturalWidth = 600; this.naturalHeight = 750; } removeAttribute() {} set src(value) { this._src = value; queueMicrotask(() => this.onload?.()); } get src() { return this._src; } };
  global.fetch = async (url, opts = {}) => {
    requests.push(url);
    assert.equal(opts.method || 'GET', 'GET');
    assert(!opts.body);
    assert(['./gallery.json','./saints-text.json','./biography-photos.json'].includes(url));
    return { ok: true, async json() { return JSON.parse(fs.readFileSync(path.join(root, url), 'utf8')); } };
  };
  await import(pathToFileURL(path.join(root, 'app.js')));
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(gallery.length, 45);
  if (stand) {
    assert(byId('access-dialog').open);
    assert.equal(byId('access-title').dataset.i18n, 'setupStand');
    assert.equal(saved.size, 0, 'A link must not activate a stand without password setup');
    byId('access-password').value = secret;
    byId('access-confirm').value = crypto.randomUUID();
    await byId('access-submit').fire('click');
    assert.equal(byId('access-error').dataset.i18n, 'passwordMismatch');
    assert.equal(saved.size, 0);
    byId('access-confirm').value = secret;
    await verify();
    assert(!byId('access-dialog').open);
    assert(byId('appearance-settings').hidden);
    assert(byId('about-external').hidden);
    assert.equal(byId('stand-open-label').dataset.i18n,'adminLabel');
    assert.equal(document.documentElement.dataset.stand, '1');
    assert.equal(saved.size, 1);
    assert(![...saved.values()][0].includes(secret));
    assert.equal(byId('admin-total').textContent, '');
  }
  const link = 'https://example.test/?lang=pt' + (stand ? '&stand=1' : '');
  assert.equal(byId('camera-link').value, link);
  assert.equal(byId('home-link').href, link);
  assert.equal(requestCount, 0, 'No camera before a visitor action');
  if (mode === 'frame' || stand) {
    assert(byId('upload-button').hidden);
    assert(byId('photo-file').disabled);
    byId('photo-file').files = [new Blob([fs.readFileSync(path.join(root, gallery[0].image))])];
    await byId('photo-file').fire('change');
    assert.equal(comparisons, 0);
    await byId('camera-start').fire('click');
    if (mode === 'frame') {
      assert.equal(requestCount, 0);
      assert(byId('camera-start').hidden);
      assert.equal(byId('camera-help-status').dataset.i18n, 'openDirect');
    } else {
      assert.equal(requestCount, 1);
      expire();
      assert.equal(tracksStopped, 1);
      await byId('demo-test').fire('click');
      assert(byId('results').hidden, 'The prep demo is unavailable in active stand mode');
      await byId('stand-open').fire('click');
      await verify(crypto.randomUUID());
      assert.equal(byId('access-error').dataset.i18n, 'wrongPassword');
      assert(byId('admin-panel').hidden);
      assert.equal(byId('admin-total').textContent, '');
      await byId('admin-exit').fire('click');
      assert.equal(document.documentElement.dataset.stand, '1');
      await verify();
      assert.equal(byId('admin-total').textContent, '0', 'Opening or timing out the camera never counts');
      await byId('admin-resume').fire('click');
      assert(!byId('access-dialog').open);
      assert.equal(byId('admin-total').textContent, '');
      // Cancelled inference is excluded.
      whenComparing = () => byId('camera-cancel').fire('click');
      await byId('camera-start').fire('click');
      await byId('capture').fire('click');
      whenComparing = undefined;
      assert(byId('results').hidden);
      const oldWidth = detection.box.width;
      detection.box.width = 8;
      await byId('camera-start').fire('click');
      await byId('capture').fire('click');
      assert.equal(byId('station-message').dataset.i18n,'faceTooSmall');
      detection.box.width = oldWidth;
      expire();
      await byId('camera-start').fire('click');
      await byId('capture').fire('click');
      assert(!byId('results').hidden);
      byId('language-select').value = 'fr';
      await byId('language-select').fire('change');
      document.dispatchEvent({ type: 'click', target: { closest: () => ({ dataset: { person: gallery[0].id } }) } });
      assert(!byId('biography-content').innerHTML.includes('target="_blank"'));
      assert(byId('biography-content').innerHTML.includes(gallery[0].licenseUrl));
      assert.equal(byId('admin-total').textContent, '');
      expire();
      assert(byId('results').hidden);
      assert.equal(byId('result-portrait-caption').textContent, '');
      assert.equal(byId('camera').srcObject, null);
      await byId('stand-open').fire('click'); await verify();
      assert.equal(byId('admin-total').textContent, '1');
      document.hidden = true;
      document.dispatchEvent({type:'visibilitychange'});
      assert.equal(byId('admin-total').textContent, '');
      assert(!byId('access-dialog').open);
      document.hidden = false;
      document.dispatchEvent({type:'visibilitychange'});
      await byId('admin-exit').fire('click');
      assert.equal(document.documentElement.dataset.stand, '1');
      await byId('stand-open').fire('click'); await verify();
      expireAdmin();
      assert.equal(byId('admin-total').textContent, '');
      assert(!byId('access-dialog').open);
      await byId('admin-exit').fire('click');
      assert.equal(document.documentElement.dataset.stand, '1');
      await byId('stand-open').fire('click'); await verify();
      await byId('admin-exit').fire('click');
      assert.equal(document.documentElement.dataset.stand, undefined);
      assert(!byId('upload-button').hidden);
      assert(!byId('photo-file').disabled);
      assert(!location.href.includes('stand='));
      await byId('stand-open').fire('click'); await byId('admin-open').fire('click');
      await verify();
      assert.equal(byId('admin-total').textContent, '1');
      assert(byId('admin-exit').hidden);
      await byId('zero-yes').fire('click');
      assert.equal(byId('admin-total').textContent, '1');
      await byId('admin-zero').fire('click'); await byId('zero-no').fire('click');
      assert.equal(byId('admin-total').textContent, '1');
      await byId('admin-zero').fire('click'); await byId('zero-yes').fire('click');
      assert.equal(byId('admin-total').textContent, '0');
      await byId('admin-resume').fire('click');
      await byId('stand-open').fire('click'); await byId('stand-mode-link').fire('click');
      assert(byId('access-repeat').hidden);
      await verify();
      assert.equal(document.documentElement.dataset.stand, '1');
      assert(byId('upload-button').hidden);
      assert.equal(requests.length, 3, 'No admin or visitor telemetry');
    }
    console.log(JSON.stringify({status:'passed',mode,upload_blocked:true,camera_requests:requestCount}));
    return;
  }
  assert.equal((byId('gallery-grid').innerHTML.match(/class="saint-card"/g) || []).length, 45);
  assert(byId('gallery-grid').innerHTML.includes('Inácio de Loyola'));
  const { translate } = await import(pathToFileURL(path.join(root, 'translations.js')));
  for (const code of ['pt','es','fr','en','ko']) {
    byId('language-select').value = code; await byId('language-select').fire('change');
    for (const person of gallery) {
      assert(byId('gallery-grid').innerHTML.includes(text[person.id].locales[code].name), person.id + ':' + code);
      document.dispatchEvent({ type: 'click', target: { closest: () => ({ dataset: { person: person.id } }) } });
      const profile = byId('biography-content').innerHTML;
      const title = translate(code, person.title === 'Beato' ? 'jesuitBlessed' : 'jesuitSaint');
      assert(profile.includes(title), person.id + ':' + code + ':title');
      assert(profile.includes(text[person.id].locales[code].biography[1]));
      assert(profile.includes(person.licenseUrl));
    }
  }
  byId('biography-dialog').close();
  byId('language-select').value = 'pt'; await byId('language-select').fire('change');
  document.permissionsPolicy = { allowsFeature: () => false };
  await byId('camera-start').fire('click');
  assert.equal(requestCount,0,'A blocked parent policy must be explained before requesting hardware');
  assert.equal(byId('camera-help').hidden,false);
  assert.equal(byId('camera-help-status').dataset.i18n,'cameraPolicyError');
  delete document.permissionsPolicy;
  denyCamera = true;
  await byId('camera-start').fire('click');
  assert.equal(byId('camera-start').disabled,false,'Permission denial must restore controls');
  assert.equal(byId('camera-help').hidden,false);
  assert.equal(byId('camera-help-status').dataset.i18n,'cameraPermissionError');
  assert.equal(byId('camera-link').value,'https://example.test/?lang=pt');
  denyCamera = false;
  await byId('camera-start').fire('click');
  assert.equal(byId('camera').hidden, false);
  assert.equal(byId('camera-help').hidden,true);
  const requestsBeforeTheme=requestCount;
  for(const theme of ['magis','portugal','original']){
    const radio=byId('appearance-'+theme);radio.checked=true;await radio.fire('change');
    assert.equal(document.documentElement.dataset.theme,theme);
    assert.equal(byId('camera').hidden,false,'Changing colours must preserve the live camera');
    assert.equal(tracksStopped,0);assert.equal(requestCount,requestsBeforeTheme);
  }
  for (const code of ['es','fr','en','ko','pt']) {
    byId('language-select').value = code; await byId('language-select').fire('change');
    assert.equal(byId('camera').hidden, false, 'Language switch must preserve a live camera');
    assert.equal(tracksStopped, 0);
    assert(byId('gallery-grid').innerHTML.includes(text[gallery[0].id].locales[code].name));
  }
  // Exercise capture through the lightweight detector. Only model outputs are
  // stubbed: state, ranking, translated rendering and cleanup are real.
  await byId('capture').fire('click');
  assert.equal(byId('results').hidden, false);
  assert.equal(comparisons, 1);
  assert.equal(detectionCalls, 1, 'A normal capture must detect only once');
  assert.deepEqual(modelLoads.sort(), ['landmarks','recognition','tiny']);
  assert(byId('capture-canvas').width <= 640 && byId('capture-canvas').height <= 640);
  assert.equal(byId('capture-canvas').width, 1, 'Clear the capture before leaving the result on screen');
  assert.equal(byId('capture-canvas').height, 1);
  assert.equal(byId('camera').srcObject, null);
  assert.equal(byId('result-selfie'), undefined, 'Participant image must not appear in results');
  byId('appearance-portugal').checked=true;await byId('appearance-portugal').fire('change');
  assert.equal(comparisons,1,'Changing colours must not repeat face comparison');

  for (const code of ['es','fr','en','ko','pt']) {
    byId('language-select').value = code; await byId('language-select').fire('change');
    const localized = text[gallery[0].id].locales[code];
    assert(byId('result-story').innerHTML.includes(localized.name));
    assert.equal((byId('result-story').innerHTML.match(/class="biography"/g) || []).length, 2);
    assert.equal(comparisons, 1, 'Switching language must not repeat inference');
    document.dispatchEvent({ type: 'click', target: { closest: () => ({ dataset: { person: gallery[0].id } }) } });
    assert(byId('biography-content').innerHTML.includes(localized.biography[0]));
    assert(byId('biography-content').innerHTML.includes(localized.biography[1]));
    assert.equal(byId('biography-dialog').open, true);
  }
  await byId('new-person').fire('click');
  assert.equal(byId('results').hidden, true);
  assert.equal(document.documentElement.dataset.theme,'portugal','Resetting the visitor must preserve the device palette');
  assert.equal(byId('result-story').innerHTML, '');
  assert.equal(byId('result-portrait-caption').textContent, '');
  assert.equal(byId('result-portrait').alt, '');
  assert.equal(byId('biography-content').innerHTML, '');
  assert.equal(byId('other-matches').innerHTML, '');
  assert(lastDescriptor.every(v => v === 0));
  await byId('demo-test').fire('click');
  assert.equal(byId('results').hidden, false);
  assert.equal(modelLoads.filter(name => name === 'ssd').length, 1, 'Painted demos load the fallback only when needed');
  assert.equal(comparisons, 2);
  assert.equal(detectionCalls, 2);
  await byId('new-person').fire('click');
  window.JESUITA_BUNDLED_ASSETS = true;
  await byId('prepare-stand').fire('click');
  assert.equal(byId('offline-status').dataset.i18n,'offlineSaved','The Windows package must use its bundled offline resources');
  delete window.JESUITA_BUNDLED_ASSETS;
  window.JesuitaNative = { bundledAssetsAvailable: () => true };
  await byId('prepare-stand').fire('click');
  assert.equal(byId('offline-status').dataset.i18n,'offlineSaved','The Android bridge must use the bundled offline resources');
  await byId('camera-start').fire('click');
  const stopsBeforePause = tracksStopped;
  for (const listener of windowListeners['jesuita-native-pause']) listener();
  assert(tracksStopped > stopsBeforePause,'Leaving the native app must stop the camera');
  assert.equal(byId('camera').srcObject,null);
  await byId('camera-start').fire('click');
  await byId('camera-flip').fire('click');
  assert.equal(lastFacing, 'environment');
  await byId('gallery-link').fire('click');
  assert.equal(byId('camera').srcObject, null);
  await byId('camera-start').fire('click');
  assert.equal(lastFacing, 'user');
  expire();
  assert.equal(byId('camera').srcObject, null);
  await byId('camera-start').fire('click');
  document.hidden = true;
  document.dispatchEvent({type:'visibilitychange'});
  assert.equal(byId('camera').srcObject, null);
  document.hidden = false;
  const input = byId('photo-file');
  input.files = [new Blob(['not a photograph'])];
  await input.fire('change');
  assert.equal(byId('station-message').dataset.i18n, 'imageOpenError');
  assert.equal(byId('camera-start').disabled,false);
  input.files = [new Blob([fs.readFileSync(path.join(root, gallery[0].image))])];
  whenComparing = () => byId('camera-cancel').fire('click');
  await input.fire('change');
  assert(byId('results').hidden, 'Late results must not reopen a cancelled session');
  assert(lastDescriptor.every(v => v === 0));
  whenComparing = undefined;
  await input.fire('change');
  assert(!byId('results').hidden);
  assert(lastDescriptor.every(v => v === 0));
  assert.equal(input.value,'');
  expire();
  assert(byId('results').hidden);
  assert.equal(byId('result-portrait-caption').textContent, '');
  assert.equal(delays.size, 0);
  assert.equal(requests.length, 3);
  assert.equal(saved.size, 0, 'Normal usage does not create a stand counter');
  console.log(JSON.stringify({ status: 'passed', idle_camera_stopped:true, fresh_front_camera:true, cancelled_analysis_cleared:true, languages: 5, camera_preserved_on_language_switch: true, photo_discarded_on_result: true, capture_uses_lightweight_detector: true, ssd_loaded_only_for_demo: true, biography_paragraphs_per_result: 2, reset_deletes_photo: true, native_bundled_assets: true, native_pause_stops_camera: true }));
}
main().catch(error => { console.error(error.stack); process.exit(1); });
