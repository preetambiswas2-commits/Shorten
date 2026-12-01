import { createFluidField } from '/fluid.js';

const fluid = createFluidField(document.getElementById('fluid-canvas'));
fluid.setTheme(window.__shortenTheme?.get() || 'dark');
window.__shortenTheme?.subscribe((nextTheme) => fluid.setTheme(nextTheme));

const telemetryNavBtn = document.getElementById('telemetry-nav-btn');
const footerStatsLink = document.getElementById('footer-stats-link');

fetch('/api/me')
  .then((res) => (res.ok ? res.json() : { authenticated: false }))
  .then((auth) => {
    const signedIn = Boolean(auth?.authenticated);
    if (telemetryNavBtn) telemetryNavBtn.hidden = !signedIn;
    if (footerStatsLink) footerStatsLink.hidden = !signedIn;
  })
  .catch(() => {});
