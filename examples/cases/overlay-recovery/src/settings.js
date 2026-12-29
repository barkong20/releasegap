// Real source change produces a different hashed dynamic chunk for each build.
export function render(panel) {
  panel.querySelector('#overlay-copy').textContent =
    'Read-only workspace configuration · ' + import.meta.env.VITE_RELEASE;
  panel.hidden = false;
}
