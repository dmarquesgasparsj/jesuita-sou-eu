// Take exactly the object-fit: cover crop used by both preview and photograph.
export function cameraCrop(w, h, frameWidth, frameHeight) {
  const ratio = frameWidth / frameHeight;
  const sw = Math.min(w, h * ratio), sh = Math.min(h, w / ratio);
  return [(w - sw) / 2, (h - sh) / 2, sw, sh];
}

// Normalised coordinates describe the displayed image. Only the front preview
// is reflected. The reference oval has its centre at (50%, 45%).
export function framingHint(boxes, width, height, luminance, mirrored) {
  if (boxes.length > 1) return 'frameOne';
  if (luminance < 52) return 'frameDim';
  if (luminance > 222) return 'frameBright';
  if (!boxes.length) return 'frameFind';
  const face = boxes[0];
  const w = face.width / width, h = face.height / height;
  const midX = (face.x + face.width / 2) / width;
  const x = mirrored ? 1 - midX : midX;
  const y = (face.y + face.height / 2) / height;
  if (h > .76 || w > .72) return 'frameBack';
  if (x < .37 || x - w / 2 < .02) return 'frameRight';
  if (x > .63 || x + w / 2 > .98) return 'frameLeft';
  if (y < .32 || y - h / 2 < .015) return 'frameDown';
  if (y > .59 || y + h / 2 > .96) return 'frameUp';
  if (h < .32 || w < .16) return 'frameCloser';
  return 'frameReady';
}

export function sampleLight(context, width, height, box) {
  const x = Math.max(0, Math.floor(box ? box.x + box.width * .16 : width * .32));
  const y = Math.max(0, Math.floor(box ? box.y + box.height * .18 : height * .25));
  const w = Math.max(1, Math.min(width - x, Math.round(box ? box.width * .68 : width * .36)));
  const h = Math.max(1, Math.min(height - y, Math.round(box ? box.height * .64 : height * .4)));
  const { data } = context.getImageData(x, y, w, h);
  try {
    let light = 0;
    for (let i = 0; i < data.length; i += 4) light += .299 * data[i] + .587 * data[i+1] + .114 * data[i+2];
    return light / (data.length / 4);
  } finally { data.fill(0); }
}

// The preview only detects boxes and estimates brightness. It never requests
// landmarks, identity descriptors or a photograph. Do not overlap detections.
export function startFraming({ video, frame, faceapi, mirrored, onHint }) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const slow = faceapi.tf.getBackend() === 'cpu';
  const model = new faceapi.TinyFaceDetectorOptions({ inputSize: slow ? 160 : 224, scoreThreshold: .43 });
  let stopped = false, timer, last = '', candidate = '', failures = 0;
  function clear() { canvas.width = canvas.height = 1; }
  async function check() {
    if (stopped) return;
    if (document.hidden || !video.srcObject) { clear(); return; }
    const started = performance.now();
    try {
      if (!video.videoWidth || !video.videoHeight || !frame.clientWidth || !frame.clientHeight || video.readyState < 2) return;
      const crop = cameraCrop(video.videoWidth, video.videoHeight, frame.clientWidth, frame.clientHeight);
      const scale = 256 / Math.max(crop[2], crop[3]);
      const w = canvas.width = Math.max(1, Math.round(crop[2] * scale));
      const h = canvas.height = Math.max(1, Math.round(crop[3] * scale));
      context.drawImage(video, ...crop, 0, 0, w, h);
      const faces = await faceapi.detectAllFaces(canvas, model);
      if (stopped || document.hidden || !video.srcObject) return;
      const boxes = faces.map(face => face.box);
      const light = sampleLight(context, w, h, boxes.length === 1 ? boxes[0] : null);
      const hint = framingHint(boxes, w, h, light, mirrored);
      // Avoid flashing between different directions on adjacent frames.
      if (hint !== last && (!last || candidate === hint || last === 'frameReady' || hint === 'frameOne')) {
        last = hint;
        onHint(hint);
      }
      candidate = hint;
      failures = 0;
    } catch {
      if (!stopped && ++failures >= 2) { stopped = true; onHint('faceGuide'); }
    } finally {
      clear();
      const elapsed = performance.now() - started;
      if (!stopped) timer = setTimeout(check, Math.max(slow ? 330 : 120, (slow ? 820 : 420) - elapsed));
    }
  }
  timer = setTimeout(check, 120);
  return () => { stopped = true; clearTimeout(timer); clear(); };
}
