import './style.css';
const build = import.meta.env.VITE_RELEASE;
const preserve = import.meta.env.VITE_PRESERVE === 'true';
const key = 'releasegap:one-shot-overlay-recovery';
const retryKey = 'releasegap:auto-refresh-used';
const overlay = document.getElementById('overlay');
const draft = document.getElementById('draft');
const settings = document.getElementById('settings');
document.querySelector('#version').textContent = build;
let intended = false;
async function openSettings() {
  intended = true;
  const module = await import('./settings.js');
  if (!module) return;
  module.render(overlay);
  settings.setAttribute('aria-expanded', 'true');
}
settings.setAttribute('aria-expanded', 'false');
settings.addEventListener('click', () => void openSettings());
document.querySelector('#close').addEventListener('click', () => {
  intended = false;
  overlay.hidden = true;
  settings.setAttribute('aria-expanded', 'false');
});
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  // Always bounded to one auto-refresh; a demo-only control.
  if (sessionStorage.getItem(retryKey) === build) return;
  sessionStorage.setItem(retryKey, build);
  if (preserve && intended) {
    // Replay only an opt-in read-only action, never a write/confirmation.
    sessionStorage.setItem(key, JSON.stringify({ overlay: 'settings', note: draft.value }));
  }
  window.location.reload();
});
// One-shot token is consumed before restoring the UI. Manual refresh is normal.
const snapshot = sessionStorage.getItem(key);
sessionStorage.removeItem(key);
if (preserve && snapshot) {
  const recovered = JSON.parse(snapshot);
  if (recovered.overlay === 'settings') {
    draft.value = recovered.note;
    void openSettings();
  }
}
