'use strict';
// Independent watchdog: show a useful recovery path if the main script fails to load or initialize.
(() => {
  let started = false;
  const fallback = () => {
    if (started) return;
    const status = document.getElementById('status');
    const notice = document.getElementById('startupFallback');
    const panel = document.getElementById('previewPanel');
    const skeleton = document.getElementById('startupSkeleton');
    if (skeleton) skeleton.hidden = true;
    if (status) status.textContent = 'The setup wizard could not start.';
    if (notice) notice.hidden = false;
    if (panel) panel.hidden = true;
  };
  window.addEventListener(
    'gitmetrics-started',
    () => {
      started = true;
    },
    { once: true },
  );
  window.addEventListener('error', fallback, true);
  window.setTimeout(fallback, 15000);
})();
