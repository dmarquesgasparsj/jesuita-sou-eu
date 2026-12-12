// The offline catalogue references only bundled photos and the three sources
// used by this edition. Reject unknown destinations before rendering any card.
const sources = new Set(['https://www.jesuits.global', 'https://commons.wikimedia.org', 'https://creativecommons.org']);
function trustedLink(value) {
  try {
    const url = new URL(value);
    return typeof value === 'string' && !url.username && !url.password && sources.has(url.origin) && url.protocol === 'https:';
  } catch { return false; }
}

export function validGalleryMedia(person, extras) {
  return /^[a-z0-9-]+$/.test(person.id) &&
    /^\.\/assets\/portraits\/[a-z0-9-]+\.jpg$/.test(person.image) &&
    [person.biographyUrl, person.imageSource, person.licenseUrl].every(trustedLink) &&
    Array.isArray(extras) && extras.every(photo =>
      /^\.\/assets\/biography\/[a-z0-9-]+\.jpg$/.test(photo.image) &&
      trustedLink(photo.sourceUrl) && trustedLink(photo.licenseUrl));
}
