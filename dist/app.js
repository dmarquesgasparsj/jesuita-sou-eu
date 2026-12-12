import { mountStand } from './stand-controls.js';
import { cameraCrop, startFraming } from './framing.js';
import { checkedPhoto } from './photo-input.js';
import { validGalleryMedia } from './gallery-safety.js';
import { initAppearance } from './appearance.js';
import { mountPhotoGallery } from './photo-gallery.js';
import { neutralFacePixels } from './face-tone.js';
import { rankPortraits } from './matching.js';
import { t, currentLanguage, translateElements, setLanguage } from './i18n.js';
import { detectFacesForComparison, minimumFaceSize, warmFaceModels } from './face-engine.js';
import { cameraSupportError, cameraErrorKey, requestCameraStream, playCameraVideo } from './camera-access.js';

const $ = id => document.getElementById(id);
let standMode = false, resetDelay = 90000;
const standRequested = new URL(location.href).searchParams.get('stand') === '1';
const embedded = window.self !== window.top;
const standMessage = key => standMode && ['cameraPermissionError','cameraMissingError','cameraOpenError','cameraContextError'].includes(key) ? 'standCameraHelp' : key;
const state = { analysisActive: false,  gallery: [], texts: {}, resultMatches: null, biographyId: null, biographyPhoto: 0, photos: {}, stream: null, phase: 'welcome', front: true, enginePromise: null, fallbackPromise: null, engineReady: false, registrationPromise: null, offlineReady: false, cameraTested: false, busy: false, operation: 0, resetTimer: null };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const escape = text => String(text ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sourceLink = (url, label, className = 'source-link') => standMode ? '' : `<a class="${className}" href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(label)}</a>`;

class ExperienceError extends Error {
  constructor(key) { super(key); this.translationKey = key; }
}
function setStatus(id, key, kind = '', parameters = {}) {
  const el = $(id); el.dataset.i18n = key; el.dataset.i18nParams = JSON.stringify(parameters);
  el.textContent = t(key, parameters); el.className = kind;
}
function message(key, isError = false) { setStatus('station-message', key, isError ? 'station-message error' : 'station-message'); }
function personText(person) {
  const versions = state.texts[person.id].locales;
  const { name, theme, biography, question } = versions[currentLanguage()] || versions.pt;
  return { ...person, name, theme, biography, question };
}
function biographyHtml(person, className = '') { return person.biography.map(paragraph => `<p${className ? ` class="${className}"` : ''}>${escape(paragraph)}</p>`).join(''); }
function jesuitTitle(person) { return t(person.title === 'Beato' ? 'jesuitBlessed' : 'jesuitSaint'); }
const imageFit = person => person.imageFit === 'contain' ? 'contain' : 'cover';
const portraitStyle = person => `data-fit="${imageFit(person)}" data-position="${person.position === '50% 40%' ? '40' : '38'}"`;
function imageAuthor(person) {
  if (person.authorUnknown) return t('authorUnknown');
  if (person.id === 'francisco-jeronimo') return `${t('engraverUnknown')} · Wellcome Collection`;
  if (['luis-gonzaga','pedro-claver'].includes(person.id)) return t('authorUnknown');
  if (person.id === 'francisco-xavier') return t('authorUnknownJapanese');
  if (person.id === 'roberto-belarmino') return t('authorUnknownItalian');
  if (person.id === 'pedro-fabro') return `${t('engraverUnknown')} · ${t('reproduction')}: Bwag`;
  if (person.id === 'joao-berchmans') return `${t('engraverUnknown')} · ${t('reproduction')}: Grentidez`;
  if (person.id === 'joao-brito') return `${t('authorUnknown')} · ${t('reproduction')}: Grentidez`;
  return person.imageAuthor;
}
function showDialog(id) { const dialog = $(id); if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', ''); }
function closeDialog(id) { const dialog = $(id); if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open'); }
function setBusy(busy) { state.busy = busy || state.analysisActive; ['camera-start','capture','retry','upload-button','camera-flip','demo-test'].forEach(id => $(id).disabled = state.busy); }
function setProcessing(on, key = 'findingLookalike') { $('processing-cover').hidden = !on; setStatus('processing-label', key); }
function showHint(key) {
  $('face-guide').dataset.hint = key;
  setStatus('frame-hint', key);
}
function stopGuidance() {
  state.stopFraming?.();
  state.stopFraming = null;
  showHint('faceGuide');
}
function stopStream() {
  stopGuidance();
  clearTimeout(state.cameraIdleTimer);
  if (state.stream) {
    state.stream.getTracks().forEach(track => track.stop());
    state.stream = null;
    setStatus('camera-status', state.cameraTested ? 'cameraTested' : 'notTested', state.cameraTested ? 'ready' : '');
  }
  $('camera').srcObject = null;
}
function clearPhoto() {
  const c = $('capture-canvas'); c.width = 1; c.height = 1;
  $('photo-file').value = '';
  state.photoRead?.abort();
  state.photoRead = null;
}

function updateReadiness() {
  $('header-offline-dot').classList.toggle('ready', state.offlineReady);
  const ready = state.engineReady && state.offlineReady && state.cameraTested;
  setStatus('stand-summary', ready ? 'readyTestOffline' : state.engineReady && state.offlineReady ? 'readyTestCamera' : 'readyPrepare', 'stand-summary');
}

function renderGallery() {
  $('gallery-grid').innerHTML = state.gallery.map((raw, i) => {
    const p = personText(raw);
    return `<button type="button" class="saint-card" data-person="${escape(p.id)}" aria-label="${escape(t('meetPerson', { name: p.name }))}"><span class="saint-image"><img src="${escape(p.image)}" alt="${escape(t('portraitOf', { name: p.name }))}" loading="lazy" decoding="async" ${portraitStyle(p)}><span class="saint-number">${String(i + 1).padStart(2, '0')}</span></span><span class="card-name">${escape(p.name)}</span><span class="card-theme">${escape(p.theme)}</span></button>`;
  }).join('');
  const collage = [state.gallery[0], state.gallery[4], state.gallery[1]].filter(Boolean);
  $('portrait-collage').innerHTML = collage.map(p => `<img class="collage-portrait" src="${escape(p.image)}" ${portraitStyle(p)} alt="">`).join('');
}

let biographyGallery;
function renderBiography(id) {
  const raw = state.gallery.find(x => x.id === id); if (!raw) return;
  const p = personText(raw);
  const photos = [{ image: p.image, caption: t('comparisonPortrait', { name: p.name }), author: imageAuthor(p), license: p.licenseKind === 'cc' ? p.license : t('publicDomain'), licenseUrl: p.licenseUrl, sourceUrl: p.imageSource, note: t(p.imageFit === 'contain' ? 'portraitResizedOnly' : 'portraitChanges') + (p.imageNote ? ' ' + p.imageNote : '') }, ...(state.photos[id] || []).map(photo => ({ ...photo, caption: photo.captions?.[currentLanguage()] || photo.captions?.pt || t('portraitOf', { name: p.name }), note: t(photo.cropped ? 'portraitChanges' : 'photoResized') }))];
  $('biography-content').innerHTML = `<div class="biography-photos"></div><div class="biography-text"><p class="eyebrow">${escape(p.theme)}</p><h2>${escape(p.name)}</h2><p class="life-dates">${escape(p.dates)} · ${escape(jesuitTitle(p))}</p>${biographyHtml(p)}<div class="question-card"><span>${escape(t('conversationQuestion'))}</span><p>${escape(p.question)}</p></div>${sourceLink(p.biographyUrl, t('knowStory'))}</div>`;
  biographyGallery?.destroy();
  biographyGallery = mountPhotoGallery($('biography-content').querySelector('.biography-photos'), photos, { previous: t('previousPhoto'), next: t('nextPhoto'), enlarge: t('enlargePhoto'), gallery: t('photoGallery', { name: p.name }), counter: (index, total) => t('photoCounter', { index, total }), credit: t('photoCredit'), source: t('sourceCredits') }, {
    index: state.biographyPhoto, external: !standMode,
    onChange: index => { state.biographyPhoto = index; },
    onEnlarge: photo => {
      $('photo-content').innerHTML = `<img src="${escape(photo.image)}" alt="${escape(photo.caption)}"><p>${escape(photo.caption)}</p>`;
      showDialog('photo-dialog');
    }
  });
}
function openBiography(id) { leaveCapture(); state.biographyPhoto = 0; state.biographyId = id; renderBiography(id); if (!$('biography-dialog').open) showDialog('biography-dialog'); }

async function loadGallery() {
  try {
    const [response, textsResponse, photosResponse] = await Promise.all([fetch('./gallery.json'), fetch('./saints-text.json'), fetch('./biography-photos.json')]);
    if (!response.ok || !textsResponse.ok || !photosResponse.ok) throw new Error('gallery');
    const [data, texts, photos] = await Promise.all([response.json(), textsResponse.json(), photosResponse.json()]);
    if (!Array.isArray(data) || data.some(p => !validGalleryMedia(p, photos[p.id]))) throw new Error('media');
    state.photos = photos;
    if (data.some(p => !texts[p.id]?.locales.pt?.biography || texts[p.id].locales.pt.biography.length !== 2)) throw new Error('biographies');
    state.texts = texts;
    if (data.length < 3 || new Set(data.map(p => p.id)).size !== data.length || data.some(p => !Array.isArray(p.descriptor) || p.descriptor.length !== 128 || p.descriptor.some(n => !Number.isFinite(n)))) throw new Error('gallery');
    state.gallery = data; renderGallery(); setStatus('gallery-status', 'galleryReady', 'ready', { count: data.length });
    return data;
  } catch (error) {
    setStatus('gallery-status', 'galleryLoadFailed', 'error');
    $('gallery-grid').innerHTML = `<p class="loading-hint" data-i18n="galleryLoadHint">${escape(t('galleryLoadHint'))}</p>`;
    message('galleryLoadError', true);
    throw error;
  }
}
const galleryPromise = loadGallery();
// Keep the rejected promise handled until an interaction can display recovery.
galleryPromise.catch(() => {});

async function ensureEngine() {
  if (state.engineReady) return;
  if (state.enginePromise) return state.enginePromise;
  state.enginePromise = (async () => {
    setStatus('model-status', 'modelPreparing');
    for (let i = 0; !window.faceapi && i < 120; i++) await sleep(100);
    const f = window.faceapi;
    if (!f) throw new ExperienceError('modelLoadError');
    try { const ok = await f.tf.setBackend('webgl'); if (!ok) await f.tf.setBackend('cpu'); }
    catch { await f.tf.setBackend('cpu'); }
    const modelUrl = new URL('./models/', location.href).toString();
    let count = 0;
    const load = async net => { await net.loadFromUri(modelUrl); setStatus('model-status', 'modelLoadProgress', '', { count: ++count }); };
    await Promise.all([load(f.nets.tinyFaceDetector), load(f.nets.faceLandmark68Net), load(f.nets.faceRecognitionNet)]);
    await galleryPromise;
    try { await warmFaceModels(f); }
    catch { await f.tf.setBackend('cpu'); }
    state.engineReady = true;
    setStatus('model-status', 'modelReady', 'ready'); updateReadiness();
  })().catch(error => {
    state.enginePromise = null; state.engineReady = false;
    setStatus('model-status', 'modelRetry', 'error'); updateReadiness();
    throw new ExperienceError(error.translationKey || 'modelPrepareError');
  });
  return state.enginePromise;
}

async function ensureFallbackDetector() {
  if (!state.fallbackPromise) {
    const modelUrl = new URL('./models/', location.href).toString();
    state.fallbackPromise = window.faceapi.nets.ssdMobilenetv1.loadFromUri(modelUrl).catch(error => { state.fallbackPromise = null; throw error; });
  }
  return state.fallbackPromise;
}

function appUrl(stand = standMode) {
  // The link we offer to copy contains only application settings.
  const url = new URL(location.href);
  url.hash = ''; url.search = ''; url.username = ''; url.password = '';
  url.searchParams.set('lang', currentLanguage());
  if (stand) url.searchParams.set('stand', '1');
  return url;
}
function updateCameraLink() {
  const url = appUrl();
  $('camera-link').value = url.href; $('camera-open-separate').href = url.href;
}
function showCameraHelp(key) {
  if (standMode) return;
  $('camera-help').hidden = false; updateCameraLink();
  $('camera-help-status').hidden = !embedded && $('station-message').dataset.i18n === key;
  setStatus('camera-help-status', embedded ? 'openDirect' : standMessage(key) || 'cameraHelp');
}
async function copyCameraLink() {
  $('camera-help-status').hidden = false;
  const input = $('camera-link');
  try { await navigator.clipboard.writeText(input.value); setStatus('camera-help-status', 'cameraCopied'); }
  catch { input.focus(); input.select?.(); setStatus('camera-help-status', 'cameraCopyManual'); }
}

function cameraView(on) {
  $('station-step').textContent = on ? '02 / 03' : '01 / 03';
  $('welcome-art').hidden = on; $('camera').hidden = !on; $('face-guide').hidden = !on;
  $('viewfinder-badge').hidden = on;
  $('camera-start').hidden = on || embedded; $('capture').hidden = !on;
  $('camera-flip').hidden = !on; $('camera-cancel').hidden = !on; $('retry').hidden = true;
}

async function startCamera() {
  if (state.busy || document.hidden || embedded || !stand.canCapture()) return;
  clearTimeout(state.resetTimer);
  const issue = standMessage(cameraSupportError(window, document, navigator));
  if (issue) { message(issue, true); showCameraHelp(issue); return; }
  setBusy(true); stopStream(); clearPhoto(); message('cameraOpening');
  $('camera-help').hidden = true; state.phase = 'camera-opening';
  $('camera-cancel').hidden = false; $('camera-cancel').disabled = false;
  const op = ++state.operation;
  try {
    const stream = await requestCameraStream(navigator.mediaDevices, { front: state.front, isCurrent: () => op === state.operation });
    if (op !== state.operation) { stream.getTracks().forEach(t => t.stop()); return; }
    state.stream = stream; const video = $('camera');
    cameraView(true);
    await playCameraVideo(video, stream);
    if (op !== state.operation) { stream.getTracks().forEach(track => track.stop()); return; }
    const facing = stream.getVideoTracks?.()[0]?.getSettings?.().facingMode;
    const mirrored = facing ? facing === 'user' : state.front;
    video.classList.toggle('rear-camera', !mirrored);
    state.phase = 'camera'; cameraView(true);
    state.cameraIdleTimer = setTimeout(() => { resetExperience(false); message('cameraPaused'); }, resetDelay);
    stream.getTracks().forEach(track => track.addEventListener?.('ended', () => {
      if (state.stream === stream) { resetExperience(false); message('cameraPaused'); }
    }, { once: true }));
    $('photo-station').scrollIntoView({ block: 'nearest', behavior: 'instant' });
    setStatus('camera-status', 'cameraOpened');
    message('cameraInstructions');
    // Guidance is advisory. A slow or unavailable detector never blocks capture.
    const current = () => op === state.operation && state.stream === stream && !document.hidden;
    ensureEngine().then(() => {
      if (!current()) return;
      state.stopFraming = startFraming({
        video, frame: $('viewfinder'), faceapi: window.faceapi, mirrored,
        onHint: key => { if (current()) showHint(key); }
      });
    }).catch(() => {});
  } catch (error) {
    if (op === state.operation) {
      stopStream(); cameraView(false); state.phase = 'welcome';
      setStatus('camera-status', 'notTested', 'error');
      const key = standMessage(cameraErrorKey(error));
      message(key, true); showCameraHelp(key);
    }
  } finally { if (op === state.operation) setBusy(false); }
}

function drawSource(source, maxSize = 640) {
  const w = source.videoWidth || source.naturalWidth || source.width;
  const h = source.videoHeight || source.naturalHeight || source.height;
  if (!w || !h) throw new ExperienceError('imageNotReady');
  let sx = 0, sy = 0, sw = w, sh = h;
  // Match the visible camera frame instead of photographing hidden margins.
  if (source === $('camera')) {
    const frame = $('viewfinder');
    [sx, sy, sw, sh] = cameraCrop(w, h, frame.clientWidth, frame.clientHeight);
  }
  const scale = Math.min(1, maxSize / Math.max(sw, sh));
  const canvas = $('capture-canvas'); canvas.width = Math.round(sw * scale); canvas.height = Math.round(sh * scale);
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function detectPortrait(canvas, isDemo, op) {
  const f = window.faceapi;
  const recognitionInput = (source, box) => {
    const { width, height } = source;
    const rgba = source.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height);
    let rgb;
    try {
      rgb = neutralFacePixels(rgba.data, width, height, 4, box);
      return f.tf.tensor3d(new Int32Array(rgb), [height, width, 3], 'int32');
    } finally {
      rgba.data.fill(0);
      rgb?.fill(0);
    }
  };
  const isCurrent = () => op === state.operation;
  const execute = () => detectFacesForComparison(f, canvas, { isDemo, loadFallback: ensureFallbackDetector, recognitionInput, isCurrent });
  try { return await execute(); }
  catch (error) {
    if (isCurrent() && f.tf.getBackend() !== 'cpu') { await f.tf.setBackend('cpu'); return isCurrent() ? execute() : []; }
    throw error;
  }
}

async function analyse(canvas, op, fromCamera = false, isDemo = false) {
  let faces;
  state.analysisActive = true;
  stopStream();
  try {
    state.phase = 'processing';
    $('station-step').textContent = '03 / 03';
    $('welcome-art').hidden = true; $('camera').hidden = true; $('face-guide').hidden = true; $('viewfinder-badge').hidden = true;
    $('camera-start').hidden = true; $('capture').hidden = true; $('camera-cancel').hidden = false; $('camera-flip').hidden = true;
    setProcessing(true, state.engineReady ? 'findingLookalike' : 'firstComparison');
    await ensureEngine(); if (op !== state.operation) return;
    setStatus('processing-label', 'findingLookalike');
    await new Promise(resolve => requestAnimationFrame(resolve));
    if (op !== state.operation) return;
    faces = await detectPortrait(canvas, isDemo, op);
    if (op !== state.operation) return;
    if (faces.length === 0) throw new ExperienceError('noFace');
    if (faces.length > 1) throw new ExperienceError('multipleFaces');
    const box = faces[0].detection.box;
    if (!isDemo && (box.width < minimumFaceSize(canvas) || box.height < minimumFaceSize(canvas))) throw new ExperienceError('faceTooSmall');
    // The result needs only the public portraits, never the numerical distances.
    const matches = rankPortraits(faces[0].descriptor, state.gallery).map(({ person }) => ({ person }));
    if (fromCamera) { state.cameraTested = true; setStatus('camera-status', 'cameraTested', 'ready'); updateReadiness(); }
    clearPhoto(); setProcessing(false); showResults(matches);
    if (fromCamera && standMode && !isDemo) stand.record();
  } catch (error) {
    if (op !== state.operation) return;
    clearPhoto(); state.phase = 'error'; setProcessing(false); cameraView(false);
    $('retry').hidden = false;
    message(error.translationKey || 'comparisonInterrupted', true);
    clearTimeout(state.resetTimer); state.resetTimer = setTimeout(() => resetExperience(false), resetDelay);
  } finally {
    // Includes cancellation during inference, rejected results and model errors.
    for (const face of faces || []) face.descriptor?.fill(0);
    clearPhoto(); state.analysisActive = false; setBusy(false);
  }
}

async function capturePhoto() {
  if (state.busy || !stand.canCapture() || !state.stream) return;
  stopGuidance();
  $('face-guide').hidden = true;
  clearTimeout(state.cameraIdleTimer);
  setBusy(true); const op = ++state.operation;
  try {
    for (let n = 3; n > 0; n--) { if (op !== state.operation) return; $('countdown').hidden = false; $('countdown').textContent = n; await sleep(650); }
    if (op !== state.operation || !state.stream) return;
    $('countdown').hidden = true;
    const canvas = drawSource($('camera'));
    await analyse(canvas, op, true);
  } catch (error) { if (op === state.operation) { resetExperience(false); message(error.translationKey || 'comparisonInterrupted', true); } }
}

async function loadImage(url) {
  const image = new Image(); image.decoding = 'async';
  await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new ExperienceError('imageOpenError')); image.src = url; });
  return image;
}

async function uploadPhoto(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || state.busy || standMode || embedded || document.hidden) return;
  stopStream(); clearTimeout(state.resetTimer); setBusy(true);
  const op = ++state.operation;
  const reader = new AbortController();
  state.photoRead = reader;
  state.phase = 'reading';
  $('camera-cancel').hidden = false;
  let objectUrl, canvas;
  const image = new Image();
  try {
    const photo = await checkedPhoto(file);
    if (op !== state.operation) return;
    objectUrl = URL.createObjectURL(photo);
    image.decoding = 'async';
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new ExperienceError('imageOpenError'));
      reader.signal.addEventListener('abort', () => reject(reader.signal.reason), { once: true });
      image.src = objectUrl;
    });
    if (op === state.operation) canvas = drawSource(image);
  } catch (error) {
    if (op === state.operation) { resetExperience(false); message(error.translationKey || 'imageOpenError', true); }
  } finally {
    if (state.photoRead === reader) state.photoRead = null;
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
  if (canvas && op === state.operation) await analyse(canvas, op);
}

function renderResultCopy(matches) {
  const p = personText(matches[0].person);
  $('result-portrait').alt = t('portraitOf', { name: p.name });
  $('result-portrait-caption').textContent = p.name;
  $('result-story').innerHTML = `<p class="eyebrow">${escape(p.theme)}</p><h3>${escape(p.name)}</h3><p class="life-dates">${escape(p.dates)} · ${escape(jesuitTitle(p))}</p>${biographyHtml(p, 'biography')}<div class="question-card"><span>${escape(t('conversationQuestion'))}</span><p>${escape(p.question)}</p></div><button type="button" class="text-button" data-person="${escape(p.id)}">${escape(t('knowStoryPortrait'))}</button>`;
  $('other-matches').innerHTML = matches.slice(1).map((m, i) => {
    const other = personText(m.person);
    return `<button type="button" class="other-match" data-person="${escape(other.id)}"><img src="${escape(other.image)}" alt="" ${portraitStyle(other)}><span><strong>${escape(other.name)}</strong><small>${escape(t('rankedPortrait', { rank: i + 2 }))}</small></span></button>`;
  }).join('');
}
function showResults(matches) {
  const p = matches[0].person;
  state.resultMatches = matches;
  state.phase = 'result'; $('experiencia').hidden = true; $('results').hidden = false;
  $('result-portrait').src = p.image;
  $('result-portrait').style.objectPosition = p.position === '50% 40%' ? '50% 40%' : '50% 38%';
  $('result-portrait').style.objectFit = imageFit(p);
  renderResultCopy(matches);
  $('result-title').focus({ preventScroll: true }); $('results').scrollIntoView({ block: 'start' });
  setStatus('auto-reset-note', 'autoReset', 'auto-reset-note', { seconds: resetDelay / 1000 });
  armResetTimer();
}

function armResetTimer() {
  clearTimeout(state.resetTimer);
  if (state.phase === 'result') state.resetTimer = setTimeout(() => resetExperience(standMode), resetDelay);
}

function resetExperience(scroll = true) {
  ++state.operation; clearTimeout(state.resetTimer); stopStream(); clearPhoto(); setBusy(false); setProcessing(false);
  state.front = true; state.biographyPhoto = 0;
  state.phase = 'welcome'; state.resultMatches = null; state.biographyId = null; $('countdown').hidden = true; $('results').hidden = true; $('experiencia').hidden = false;
  $('result-story').innerHTML = ''; $('other-matches').innerHTML = '';
  $('result-portrait').removeAttribute('src'); $('result-portrait').alt = '';
  $('result-portrait-caption').textContent = '';
  $('biography-content').innerHTML = ''; $('photo-content').innerHTML = '';
  $('countdown').textContent = '';
  cameraView(false); message('welcomeMessage');
  $('camera-help').hidden = true;
  if (embedded) showCameraHelp('openDirect');
  for (const dialog of document.querySelectorAll('dialog[open]')) { if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open'); }
  if (scroll) {
    $('experiencia').scrollIntoView({ behavior: 'instant', block: 'start' });
    $(embedded ? 'explore-link' : 'camera-start').focus({ preventScroll: true });
  }
}

function leaveCapture() {
  if (state.stream || state.busy || state.phase === 'camera-opening') resetExperience(false);
}

async function checkOffline(registration) {
  const worker = registration.active || navigator.serviceWorker.controller;
  if (!worker) return false;
  return new Promise(resolve => {
    const channel = new MessageChannel(); const timer = setTimeout(() => resolve(false), 10000);
    channel.port1.onmessage = event => { clearTimeout(timer); channel.port1.close(); resolve(event.data?.ready === true); };
    worker.postMessage({ type: 'CHECK_READY' }, [channel.port2]);
  });
}

async function prepareOffline() {
  if (window.JESUITA_BUNDLED_ASSETS === true || window.JesuitaNative?.bundledAssetsAvailable?.() === true) {
    state.offlineReady = true; setStatus('offline-status', 'offlineSaved', 'ready'); updateReadiness(); return true;
  }
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    setStatus('offline-status', 'offlineUnavailable', 'error'); return false;
  }
  if (state.registrationPromise) return state.registrationPromise;
  state.registrationPromise = (async () => {
    setStatus('offline-status', 'offlineSaving');
    let registration = await navigator.serviceWorker.getRegistration('./');
    if (registration?.scope !== new URL('./', location.href).href) registration = null;
    if (!registration?.active) {
      await navigator.serviceWorker.register('./sw.js', { scope: './' });
      registration = await Promise.race([navigator.serviceWorker.ready, sleep(50000).then(() => { throw new Error('offline-timeout'); })]);
    } else if (navigator.onLine) {
      // An existing installation must remain usable when an update cannot be
      // fetched. Opening the stand offline never requires a fresh registration.
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    }
    const ready = await checkOffline(registration);
    state.offlineReady = ready;
    setStatus('offline-status', ready ? 'offlineSaved' : 'offlineIncomplete', ready ? 'ready' : 'error'); updateReadiness();
    if (!ready) state.registrationPromise = null;
    return ready;
  })().catch(() => { state.registrationPromise = null; state.offlineReady = false; setStatus('offline-status', 'offlineRetry', 'error'); updateReadiness(); return false; });
  return state.registrationPromise;
}

async function prepareStand() {
  const button = $('prepare-stand'); button.disabled = true; setStatus('prepare-label', 'preparingDevice');
  try { await Promise.all([ensureEngine(), prepareOffline()]); }
  catch (error) { setStatus('stand-summary', error.translationKey || 'modelPrepareError', 'stand-summary'); }
  finally { button.disabled = false; setStatus('prepare-label', 'checkPreparation'); updateReadiness(); }
}

async function demoTest() {
  if (state.busy || standMode || embedded) return;
  closeDialog('stand-dialog'); resetExperience(); setBusy(true); const op = ++state.operation;
  try { await galleryPromise; const image = await loadImage(state.gallery[0].image); if (op !== state.operation) return; await analyse(drawSource(image), op, false, true); }
  catch (error) { if (op === state.operation) { setBusy(false); message(error.translationKey || 'comparisonInterrupted', true); } }
}

translateElements();
const appearance = initAppearance();
$('camera-start').hidden = embedded;
$('stand-open').hidden = embedded;
const stand = mountStand({
  embedded, requested: standRequested,
  beforeOpen() { appearance?.close(); resetExperience(false); },
  setMode(active) {
    standMode = active;
    resetDelay = active ? 45000 : 90000;
    $('upload-button').hidden = $('photo-file').disabled = active || embedded;
    $('header-offline-dot').hidden = $('appearance-settings').hidden = $('about-external').hidden = active;
    $('stand-lock').hidden = !active;
    if (active) document.documentElement.dataset.stand = '1';
    else delete document.documentElement.dataset.stand;
    setStatus('station-label', active ? 'standActive' : 'nextEncounter');
    setStatus('stand-open-label', active ? 'adminLabel' : 'prepareStand');
    updateCameraLink();
    const url = appUrl();
    $('home-link').href = url.href;
    if (!embedded && new URL(location.href).searchParams.has('stand') !== active) {
      url.hash = location.hash || '';
      history.replaceState(null, '', url);
    }
  }
});
$('home-link').addEventListener('click', event => {
  if (!standMode) return;
  event.preventDefault(); resetExperience(false); window.scrollTo?.({ top: 0 });
});
$('language-select').addEventListener('change', event => setLanguage(event.target.value));
document.addEventListener('languagechange', () => {
  updateCameraLink(); $('home-link').href = appUrl().href;
  if (state.gallery.length) renderGallery();
  if (state.resultMatches) renderResultCopy(state.resultMatches);
  if (state.biographyId && $('biography-dialog').open) renderBiography(state.biographyId);
  updateReadiness();
});
$('biography-dialog').addEventListener('close', () => { state.biographyId = null; biographyGallery?.destroy(); biographyGallery = null; });
$('camera-start').addEventListener('click', startCamera);
$('capture').addEventListener('click', capturePhoto);
$('camera-flip').addEventListener('click', () => { state.front = !state.front; startCamera(); });
$('camera-cancel').addEventListener('click', () => resetExperience(false));
$('retry').addEventListener('click', () => resetExperience(false));
$('new-person').addEventListener('click', () => resetExperience());
$('upload-button').addEventListener('click', () => {
  if (!state.busy && !standMode && !embedded) { resetExperience(false); $('photo-file').click(); }
});
$('photo-file').addEventListener('change', uploadPhoto);
$('camera-copy-link').addEventListener('click', copyCameraLink);
$('stand-open').addEventListener('click', () => {
  if (embedded) return;
  if (standMode) { stand.admin(); return; }
  resetExperience(false); updateReadiness(); showDialog('stand-dialog');
});
$('about-open').addEventListener('click', () => { leaveCapture(); showDialog('about-dialog'); });
$('prepare-stand').addEventListener('click', prepareStand);
$('demo-test').addEventListener('click', demoTest);
document.addEventListener('click', event => { const button = event.target.closest('[data-person]'); if (button) openBiography(button.dataset.person); });
document.querySelectorAll('.dialog-close').forEach(button => button.addEventListener('click', () => closeDialog(button.closest('dialog').id)));
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', event => { if (event.target === dialog) { const r = dialog.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeDialog(dialog.id); } }));
for (const id of ['gallery-link', 'explore-link']) {
  $(id).addEventListener('click', () => {
    if (state.phase !== 'welcome' || state.busy) resetExperience(false);
    $('galeria').focus({ preventScroll: true });
  });
}
// Scrolling away from the station must not leave the camera filming unseen.
if (window.IntersectionObserver) {
  new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting && state.phase === 'camera' && !state.busy) {
      resetExperience(false); message('cameraPaused');
    }
  }).observe($('viewfinder'));
}
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !document.querySelectorAll('dialog[open]').length) leaveCapture();
});
['pointerdown','keydown','wheel'].forEach(eventName => document.addEventListener(eventName, () => { if (state.phase === 'result') armResetTimer(); }, { passive: true }));
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (state.phase !== 'welcome' || state.busy)) {
    const usingCamera = state.phase === 'camera' || state.phase === 'camera-opening';
    resetExperience(false);
    if (usingCamera) message('cameraPaused');
  }
});
window.addEventListener('pagehide', () => resetExperience(false));
window.addEventListener('jesuita-native-pause', () => resetExperience(false));
window.addEventListener('pageshow', event => { if (event.persisted) resetExperience(false); });
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('controllerchange', async () => { const registration = await navigator.serviceWorker.getRegistration(); if (registration) { state.offlineReady = await checkOffline(registration); setStatus('offline-status', state.offlineReady ? 'offlineSaved' : 'offlineIncomplete', state.offlineReady ? 'ready' : 'error'); updateReadiness(); } });
// Start loading before the visitor opens the camera. This uses public model
// files only: camera permission is still requested exclusively by the button.
// Cache the full gallery afterwards so optional model downloads do not compete
// with the three files needed for the first comparison.
const prepareAhead = () => {
  if (document.hidden) { prepareOffline(); return; }
  ensureEngine().then(() => prepareOffline(), () => prepareOffline());
};
if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(prepareAhead, { timeout: 1500 });
else setTimeout(prepareAhead, 0);
stand.init();
const cameraIssue = embedded ? 'openDirect' : cameraSupportError(window, document, navigator);
if (cameraIssue) showCameraHelp(cameraIssue);
