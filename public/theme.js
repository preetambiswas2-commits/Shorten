(() => {
  let theme = 'light';
  try {
    const saved = localStorage.getItem('shorten-theme');
    if (saved === 'light' || saved === 'dark') {
      theme = saved;
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      theme = 'dark';
    }
  } catch {
    // Ignore storage access errors in restricted browsing contexts
  }
  document.documentElement.dataset.theme = theme;
})();
