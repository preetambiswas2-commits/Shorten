(function initShortenTheme() {
  var STORAGE_KEY = 'shorten-theme';
  var subscribers = [];
  var mediaQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

  function readSaved() {
    try {
      var val = localStorage.getItem(STORAGE_KEY);
      return val === 'light' || val === 'dark' ? val : null;
    } catch {
      return null;
    }
  }

  function resolveInitial() {
    return readSaved() || (mediaQuery && mediaQuery.matches ? 'light' : 'dark');
  }

  function buildThemeIcon(theme) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'theme-icon');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');

    if (theme === 'dark') {
      // Dark mode active -> show sun icon to switch to Light mode
      var sunCore = document.createElementNS(ns, 'circle');
      sunCore.setAttribute('cx', '10');
      sunCore.setAttribute('cy', '10');
      sunCore.setAttribute('r', '3.6');
      sunCore.setAttribute('stroke', 'currentColor');
      sunCore.setAttribute('stroke-width', '1.7');

      var rays = document.createElementNS(ns, 'path');
      rays.setAttribute(
        'd',
        'M10 2.4v2M10 15.6v2M2.4 10h2M15.6 10h2M4.6 4.6l1.4 1.4M14 14l1.4 1.4M15.4 4.6L14 6M6 14l-1.4 1.4'
      );
      rays.setAttribute('stroke', 'currentColor');
      rays.setAttribute('stroke-width', '1.7');
      rays.setAttribute('stroke-linecap', 'round');
      svg.append(sunCore, rays);
    } else {
      // Light mode active -> show crescent moon icon to switch to Dark mode
      var moon = document.createElementNS(ns, 'path');
      moon.setAttribute('d', 'M16.2 12.1A6.6 6.6 0 0 1 7.9 3.8a6.8 6.8 0 1 0 8.3 8.3z');
      moon.setAttribute('stroke', 'currentColor');
      moon.setAttribute('stroke-width', '1.7');
      moon.setAttribute('stroke-linecap', 'round');
      moon.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(moon);
    }
    return svg;
  }

  function syncToggleButton(theme) {
    var btn = document.getElementById('theme-toggle');
    if (!btn) return;
    var nextLabel = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    var shortText = theme === 'dark' ? 'Light' : 'Dark';
    btn.setAttribute('aria-label', nextLabel);
    btn.setAttribute('title', nextLabel);
    btn.setAttribute('aria-pressed', String(theme === 'light'));
    btn.dataset.mode = theme;

    var iconSlot = btn.querySelector('.theme-icon-slot');
    if (iconSlot) {
      iconSlot.replaceChildren(buildThemeIcon(theme));
    }
    var textEl = btn.querySelector('.theme-toggle-label');
    if (textEl) {
      textEl.textContent = shortText;
    }
  }

  function applyTheme(next, opts) {
    var theme = next === 'light' ? 'light' : 'dark';
    var persist = !opts || opts.persist !== false;
    document.documentElement.dataset.theme = theme;
    if (persist) {
      try {
        localStorage.setItem(STORAGE_KEY, theme);
      } catch {
        // Ignore storage failures
      }
    }
    syncToggleButton(theme);
    for (var i = 0; i < subscribers.length; i++) {
      try {
        subscribers[i](theme);
      } catch {
        // Ignore listener errors
      }
    }
    return theme;
  }

  var initial = resolveInitial();
  document.documentElement.dataset.theme = initial;

  function onReady() {
    syncToggleButton(window.__shortenTheme.get());
    var btn = document.getElementById('theme-toggle');
    if (btn && !btn.dataset.themeBound) {
      btn.dataset.themeBound = '1';
      btn.addEventListener('click', function () {
        window.__shortenTheme.toggle();
      });
    }
  }

  if (mediaQuery && typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', function (event) {
      if (!readSaved()) {
        applyTheme(event.matches ? 'light' : 'dark', { persist: false });
      }
    });
  }

  window.__shortenTheme = {
    get: function () {
      return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    },
    set: function (theme) {
      return applyTheme(theme, { persist: true });
    },
    toggle: function () {
      var next = this.get() === 'dark' ? 'light' : 'dark';
      return applyTheme(next, { persist: true });
    },
    subscribe: function (fn) {
      if (typeof fn === 'function') subscribers.push(fn);
    },
    refreshUi: onReady,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onReady);
  } else {
    onReady();
  }
})();
