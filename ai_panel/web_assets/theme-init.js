// Restore the palette before the first paint, including the standalone page.
try {
  const name = localStorage.getItem('aip_theme');
  if (name) document.documentElement.dataset.theme = name === 'system'
    ? matchMedia('(prefers-color-scheme: dark)').matches ? 'graphite' : 'daylight'
    : name;
} catch (_) { /* Storage may be disabled. */ }
