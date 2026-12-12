// One encrypted aggregate per browser profile. No visitor IDs, times or events.
// The non-extractable running key lives only in this page's closure. A reload
// must authenticate again to resume counting. Never persist the password/key.
export const STAND_STORE = 'jesuita-sou-eu:stand:1';
const enc = new TextEncoder();
const pack = bytes => btoa(String.fromCharCode(...bytes));
const unpack = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const fail = code => { throw Object.assign(new Error(code), { code }); };
const random = size => crypto.getRandomValues(new Uint8Array(size));

async function derive(password, salt) {
  const raw = enc.encode(password);
  try {
    const base = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
    return await crypto.subtle.deriveKey({
      name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256'
    }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  } finally { raw.fill(0); }
}

const algorithm = (iv, active) => ({
  name: 'AES-GCM', iv, additionalData: enc.encode(STAND_STORE + '/' + Number(active))
});

async function readTotal(key, item) {
  const bytes = await crypto.subtle.decrypt(algorithm(unpack(item.iv), item.active), key, unpack(item.cipher));
  const n = new DataView(bytes).getFloat64(0);
  new Uint8Array(bytes).fill(0);
  if (!Number.isSafeInteger(n) || n < 0) fail('storage');
  return n;
}

export function createStandVault(storage, locks, clock = Date.now) {
  let running = null, failures = 0, retryAt = 0, stored = false;
  let queue = Promise.resolve();
  function serial(fn) {
    const job = queue.then(() => locks?.request ? locks.request(STAND_STORE, fn) : fn());
    queue = job.catch(() => {});
    return job;
  }
  function load() {
    if (!storage) fail('storage');
    const value = storage.getItem(STAND_STORE);
    stored = value !== null;
    if (!globalThis.crypto?.subtle) fail('storage');
    if (value === null) return null;
    const r = JSON.parse(value);
    if (typeof r?.active !== 'boolean' || unpack(r.salt).length !== 16 ||
        unpack(r.iv).length !== 12 || unpack(r.cipher).length !== 24) fail('storage');
    return r;
  }
  async function save(previous, key, salt, active, total, valid = () => true) {
    if (!Number.isSafeInteger(total) || total < 0) fail('storage');
    const iv = random(12), data = new Uint8Array(8);
    new DataView(data.buffer).setFloat64(0, total);
    const cipher = await crypto.subtle.encrypt(algorithm(iv, active), key, data);
    data.fill(0);
    if (!valid()) fail('cancelled');
    // Compare before committing, including in browsers without Web Locks.
    if ((load()?.cipher ?? null) !== (previous?.cipher ?? null)) fail('changed');
    const value = JSON.stringify({ active, salt, iv: pack(iv), cipher: pack(new Uint8Array(cipher)) });
    storage.setItem(STAND_STORE, value);
    if (storage.getItem(STAND_STORE) !== value) fail('storage');
  }
  function status() {
    try {
      const r = load();
      if (!r?.active || r.salt !== running?.salt) running = null;
      return { available: true, configured: !!r, active: !!r?.active, ready: !!running };
    } catch {
      // A damaged record must not silently open the normal interface.
      return { available: false, configured: false, active: stored || !!running, ready: false };
    }
  }
  function authenticate(password, purpose, valid = () => true) {
    return serial(async () => {
      if (clock() < retryAt) fail('wait');
      const item = load();
      if (!item && purpose !== 'create') fail('storage');
      if (item && purpose === 'create') fail('changed');
      if (!item && password.trim().length < 10) fail('short');
      const salt = item ? unpack(item.salt) : random(16);
      const key = await derive(password, salt);
      let total = 0;
      if (item) {
        try { total = await readTotal(key, item); }
        catch {
          if (++failures >= 5) { retryAt = clock() + 30000; failures = 0; fail('wait'); }
          fail('wrong');
        }
      }
      if (!valid()) fail('cancelled');
      failures = 0;
      const saltText = pack(salt);
      if (purpose === 'create' || purpose === 'start') {
        if (!item?.active) await save(item, key, saltText, true, total, valid);
        if (valid()) running = { key, salt: saltText };
        return;
      }
      if (purpose !== 'admin') fail('storage');
      // These short-lived capabilities are only handed to the authenticated
      // dialog. Each mutation re-reads the current aggregate before writing.
      const mutate = action => serial(async () => {
        if (!valid()) fail('cancelled');
        const latest = load();
        if (!latest || latest.salt !== saltText || latest.active !== item.active) fail('changed');
        const current = await readTotal(key, latest);
        if (!valid()) fail('cancelled');
        if (action === 'exit' && latest.active) {
          await save(latest, key, saltText, false, current, valid);
          running = null;
        } else if (action === 'zero') {
          await save(latest, key, saltText, latest.active, 0, valid);
        } else if (action === 'resume' && latest.active) {
          running = { key, salt: saltText };
        } else fail('changed');
      });
      return { total, exit: () => mutate('exit'), reset: () => mutate('zero'), resume: () => mutate('resume') };
    });
  }
  function count() {
    const session = running;
    return serial(async () => {
      if (!session || session !== running) fail('paused');
      const item = load();
      if (!item?.active || item.salt !== session.salt) fail('changed');
      const total = await readTotal(session.key, item);
      await save(item, session.key, item.salt, true, total + 1);
    });
  }
  return { status, authenticate, count };
}
