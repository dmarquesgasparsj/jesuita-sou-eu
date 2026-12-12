// Optional repeatability test. Requires Sharp, uses only the bundled portraits.
// Run from a development checkout with node scripts/check-local-sessions.cjs.
const assert = require('node:assert/strict');
const path = require('node:path');
const sharp = require('sharp');
const { init, faceapi } = require('./portrait-inference.cjs');
const gallery = require('../dist/gallery.json');

async function main() {
  const { detectFacesForComparison } = await import('../dist/face-engine.js');
  const { neutralFacePixels } = await import('../dist/face-tone.js');
  const { rankPortraits } = await import('../dist/matching.js');
  await init();
  const tensorCount = () => faceapi.tf.memory().numTensors;
  const before = tensorCount(), results = new Map(), rejected = [];
  let completed = 0;
  // Repeat five inputs at the end so we can also check result consistency.
  for (const [index, person] of [...gallery, ...gallery.slice(0, 5)].entries()) {
    const { data, info } = await sharp(path.join(__dirname, '../dist', person.image))
      .rotate().resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true })
      .removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    const shape = [info.height, info.width, 3];
    const input = faceapi.tf.tensor3d(new Uint8Array(data), shape, 'int32');
    let faces;
    try {
      faces = await detectFacesForComparison(faceapi, input, {
        recognitionInput(_image, box) {
          const rgb = neutralFacePixels(data, info.width, info.height, 3, box);
          try { return faceapi.tf.tensor3d(new Int32Array(rgb), shape, 'int32'); }
          finally { rgb.fill(0); }
        }
      });
      let result = null;
      if (faces.length === 1 && faces[0].descriptor) {
        result = rankPortraits(faces[0].descriptor, gallery).map(match => match.person.id);
        assert.equal(result.length, 3);
        completed++;
      } else {
        rejected.push({ portrait: person.id, detections: faces.length });
      }
      if (results.has(person.id)) assert.deepEqual(result, results.get(person.id));
      results.set(person.id, result);
    } finally {
      for (const face of faces || []) face.descriptor?.fill(0);
      data.fill(0);
      input.dispose();
    }
    assert.equal(tensorCount(), before, 'Unexpected number of live tensors after cycle ' + (index + 1));
  }
  assert(completed > 0);
  console.log(JSON.stringify({ cycles: completed + rejected.length, completed, rejected,
    portraits: results.size, backend: faceapi.tf.getBackend(), tensorsBefore: before, tensorsAfter: tensorCount() }));
}
main().catch(error => { console.error(error); process.exit(1); });
