const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.join(__dirname, '../dist');
const read = file => fs.readFileSync(path.join(root, file));
async function main() {
  const { checkedPhoto } = await import('../dist/photo-input.js');
  const { validGalleryMedia } = await import('../dist/gallery-safety.js');
  const html = read('index.html').toString();
  assert(html.includes('class="version">v' + require('../package.json').version + '</small>'));
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert(html.indexOf(policy) < html.indexOf('<script'));
  for (const directive of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'self'",
    "img-src 'self' blob:", "base-uri 'none'", "form-action 'none'", "frame-src 'none'", "object-src 'none'"]) {
    assert(policy.split('; ').includes(directive), directive);
  }
  assert(!policy.includes('unsafe-'));
  assert(html.includes('name="referrer" content="no-referrer"'));
  const hash = createHash('sha384').update(read('vendor/face-api.min.js')).digest('base64');
  assert(html.includes('src="./vendor/face-api.min.js" integrity="sha384-' + hash + '"'));
  assert(!/<script(?! [^>]*src="\.\/)/.test(html), 'Only bundled scripts');
  for (const file of ['index.html', 'app.js', 'translations.js', 'photo-gallery.js']) {
    const source = read(file).toString();
    assert(!/\sstyle="/.test(source), 'Inline style would be blocked in ' + file);
    for (const link of source.matchAll(/<a [^>]*target="_blank"[^>]*>/g)) {
      assert(link[0].includes('rel="noopener noreferrer"'));
    }
  }

  const people = JSON.parse(read('gallery.json'));
  const extras = JSON.parse(read('biography-photos.json'));
  let count = 0;
  for (const person of people) {
    assert(validGalleryMedia(person, extras[person.id]), person.id);
    for (const photo of [person, ...extras[person.id]]) {
      const file = new Blob([read(photo.image)], { type: 'image/jpeg' });
      assert.equal((await checkedPhoto(file)).size, file.size);
      count++;
    }
  }
  const sample = people[0], more = extras[sample.id];
  assert(!validGalleryMedia({ ...sample, biographyUrl: 'https://other.example/story' }, more));
  assert(!validGalleryMedia({ ...sample, image: '/photo.jpg' }, more));
  assert(!validGalleryMedia(sample, [{ ...more[0], sourceUrl: 'http://commons.wikimedia.org/' }]));

  const invalid = (file, key = 'imageOpenError') => assert.rejects(checkedPhoto(file), e => e.translationKey === key);
  await invalid(new Blob([]));
  await invalid(new Blob(['not a photo'], { type: 'image/jpeg' }));
  await invalid(new Blob([read('assets/icon.svg')], { type: 'image/svg+xml' }));
  await invalid(new Blob([read('assets/icon-192.png')], { type: 'image/jpeg' }));
  const png = read('assets/icon-192.png');
  assert.equal((await checkedPhoto(new Blob([png]))).type, 'image/png');
  const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA','base64');
  assert.equal((await checkedPhoto(new Blob([webp]))).type, 'image/webp');
  const dimensions = Buffer.from(png.subarray(0, 24));
  dimensions.writeUInt32BE(10000, 16); dimensions.writeUInt32BE(10000, 20);
  await invalid(new Blob([dimensions]), 'imageTooLarge');
  await invalid({ size: 25 * 1024 * 1024 + 1 }, 'fileTooLarge');
  const { detectFacesForComparison } = await import('../dist/face-engine.js');
  let active = true;
  const detector = {
    TinyFaceDetectorOptions: class {},
    detectAllFaces() { active = false; return [{ box: { width: 140, height: 150 } }]; }
  };
  const faces = await detectFacesForComparison(detector, { width: 640, height: 480 }, {
    isCurrent: () => active, recognitionInput: () => assert.fail('Cancelled detection must stop before recognition')
  });
  assert.deepEqual(faces, []);
  console.log(JSON.stringify({status:'passed', policy:true, library_integrity:true, checked_images:count,
    supported_formats:3, invalid_files_rejected:6, cancelled_detection_stops:true}));
}
main().catch(e => { console.error(e); process.exit(1); });
