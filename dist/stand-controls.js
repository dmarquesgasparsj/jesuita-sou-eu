import { createStandVault, STAND_STORE } from './stand-vault.js';
import { t } from './i18n.js';

const $ = id => document.getElementById(id);
function label(id, key) {
  $(id).dataset.i18n = key;
  $(id).textContent = t(key);
}

export function mountStand({ embedded, requested, beforeOpen, setMode }) {
  // A URL can request the setup screen. It can never grant admin access or
  // override the state of a stand previously activated on this device.
  let storage, locks;
  if (!embedded) {
    try { storage = window.localStorage; } catch {}
    try { locks = navigator.locks; } catch {}
  }
  const vault = createStandVault(storage, locks);
  const dialog = $('access-dialog');
  const password = $('access-password'), confirm = $('access-confirm');
  let active, purpose, capabilities, timeout, epoch = 0, countFailed = false;

  function wipe() {
    ++epoch;
    clearTimeout(timeout);
    capabilities = null;
    password.value = confirm.value = '';
    $('admin-total').textContent = '';
    $('admin-panel').hidden = $('admin-warning').hidden = true;
    $('access-error').hidden = $('zero-confirm').hidden = true;
    $('access-submit').disabled = $('admin-exit').disabled = $('admin-resume').disabled = $('zero-yes').disabled = false;
  }
  function dismiss() {
    wipe();
    if (dialog.open) dialog.close();
  }
  function fullButton() {
    $('full-screen').hidden = !active || !document.fullscreenEnabled || !!document.fullscreenElement;
  }
  async function fullscreen() {
    if (active && document.fullscreenEnabled && !document.fullscreenElement) {
      try { await document.documentElement.requestFullscreen(); } catch {}
    }
    fullButton();
  }
  function sync() {
    const status = vault.status();
    $('admin-open').hidden = !status.configured;
    // Do not unlock an active session just because storage became unavailable.
    const next = status.active || (!status.available && !!active);
    if (next !== active) {
      if (active !== undefined) { dismiss(); beforeOpen(); }
      active = next;
      setMode(active);
      fullButton();
    }
    return status;
  }
  function error(key) {
    label('access-error', key);
    $('access-error').hidden = false;
  }
  function prompt(admin = false) {
    if (embedded) return;
    const s = sync();
    beforeOpen();
    wipe();
    purpose = active || admin ? 'admin' : s.configured ? 'start' : 'create';
    const setup = purpose === 'create';
    const paused = active && !s.ready;
    label('access-title', setup ? 'setupStand' : paused ? 'pausedStand' : admin || active ? 'adminLabel' : 'enterStandMode');
    label('access-detail', setup ? 'setupDetail' : paused ? 'pausedDetail' : 'adminDetail');
    label('access-submit', purpose === 'admin' ? 'adminUnlock' : 'standActivate');
    $('access-fields').hidden = !s.available;
    $('access-repeat').hidden = !setup;
    confirm.disabled = !setup;
    if (!s.available) error('standUnavailable');
    if (!dialog.open) dialog.showModal();
    if (s.available) password.focus();
    protectFields();
  }
  function protectFields() {
    if (!dialog.open || capabilities) return;
    clearTimeout(timeout);
    timeout = setTimeout(dismiss, 60000);
  }
  async function verify() {
    if (!dialog.open || $('access-submit').disabled || $('access-fields').hidden) return;
    const ticket = epoch;
    const valid = () => ticket === epoch && dialog.open && !document.hidden;
    if (purpose === 'create') {
      if (password.value.trim().length < 10) { error('passwordShort'); password.focus(); return; }
      if (password.value !== confirm.value) { error('passwordMismatch'); confirm.value = ''; confirm.focus(); return; }
    }
    $('access-submit').disabled = true;
    $('access-error').hidden = true;
    const job = vault.authenticate(password.value, purpose, valid);
    password.value = confirm.value = '';
    try {
      const session = await job;
      if (!valid()) return;
      if (!session) {
        dismiss(); sync(); await fullscreen();
        return;
      }
      capabilities = session;
      $('access-fields').hidden = true;
      $('admin-panel').hidden = false;
      label('access-title', 'adminLabel');
      $('admin-total').textContent = String(session.total);
      $('admin-warning').hidden = !countFailed;
      $('admin-exit').hidden = !active;
      label('admin-resume', active ? 'standContinue' : 'adminClose');
      $('admin-resume').focus();
      clearTimeout(timeout);
      timeout = setTimeout(dismiss, 30000);
    } catch (e) {
      if (!valid()) return;
      error(({ wrong:'wrongPassword', wait:'standWait', changed:'standChanged' })[e.code] || 'standUnavailable');
      password.focus();
    } finally {
      if (valid()) $('access-submit').disabled = false;
    }
  }
  async function action(name) {
    if (!capabilities || !dialog.open || $('admin-exit').disabled) return;
    const ticket = epoch;
    if (name === 'resume' && !active) { dismiss(); return; }
    $('admin-exit').disabled = $('admin-resume').disabled = $('zero-yes').disabled = true;
    try {
      await capabilities[name]();
      if (ticket !== epoch || !dialog.open) return;
      if (name === 'reset') {
        $('admin-total').textContent = '0';
        countFailed = false;
        $('admin-warning').hidden = $('zero-confirm').hidden = true;
        $('admin-resume').focus();
        return;
      }
      dismiss(); sync();
      if (active) await fullscreen();
      else if (document.fullscreenElement) {
        try { await document.exitFullscreen(); } catch {}
      }
    } catch {
      if (ticket === epoch) { dismiss(); sync(); prompt(true); error('standChanged'); }
    } finally {
      if (ticket === epoch) $('admin-exit').disabled = $('admin-resume').disabled = $('zero-yes').disabled = false;
    }
  }
  function refresh() {
    const s = sync();
    if (active && !s.ready && !document.hidden && !dialog.open) prompt(true);
  }
  $('stand-mode-link').addEventListener('click', () => prompt());
  $('admin-open').addEventListener('click', () => prompt(true));
  $('access-submit').addEventListener('click', verify);
  dialog.addEventListener('input', protectFields);
  for (const field of [password, confirm]) field.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (field === password && purpose === 'create') confirm.focus();
    else return verify();
  });
  $('admin-exit').addEventListener('click', () => action('exit'));
  $('admin-resume').addEventListener('click', () => action('resume'));
  $('admin-zero').addEventListener('click', () => { $('zero-confirm').hidden = false; $('zero-no').focus(); });
  $('zero-no').addEventListener('click', () => { $('zero-confirm').hidden = true; $('admin-zero').focus(); });
  $('zero-yes').addEventListener('click', () => { if (!$('zero-confirm').hidden) return action('reset'); });
  $('full-screen').addEventListener('click', fullscreen);
  document.addEventListener('fullscreenchange', fullButton);
  dialog.addEventListener('close', () => { if (!dialog.open) wipe(); });
  dialog.addEventListener('cancel', wipe);
  window.addEventListener('storage', e => {
    if (e.key !== STAND_STORE && e.key !== null) return;
    if (capabilities) dismiss();
    const s = sync();
    if (active && !s.ready && !dialog.open && !document.hidden) prompt(true);
  });
  document.addEventListener('visibilitychange', () => document.hidden ? dismiss() : refresh());
  window.addEventListener('blur', () => { if (capabilities) dismiss(); });
  window.addEventListener('pagehide', dismiss);
  window.addEventListener('jesuita-native-pause', dismiss);
  window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
  return {
    init() {
      const s = sync();
      if (!embedded && (active ? !s.ready : requested)) prompt(active);
    },
    admin: () => prompt(true),
    canCapture() {
      const s = sync();
      if (active && !s.ready) { prompt(true); return false; }
      return !dialog.open;
    },
    record() {
      if (active) vault.count().catch(() => { countFailed = true; });
    }
  };
}
