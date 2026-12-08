(() => {
  const preference = 'chartreview-theme';
  const root = document.documentElement;

  function storedTheme() {
    try { return localStorage.getItem(preference) === 'dark' ? 'dark' : 'light'; }
    catch { return root.dataset.theme ?? 'light'; }
  }

  function applyTheme(theme) {
    const changed = root.dataset.theme !== theme;
    const dark = theme === 'dark';
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101725' : '#f4f7fd');
    const button = document.getElementById('theme-toggle');
    if (button) {
      button.setAttribute('aria-checked', String(dark));
      button.title = dark ? '라이트 모드 사용' : '다크 모드 사용';
      button.querySelector('.theme-toggle-label').textContent = dark ? '다크' : '라이트';
    }
    if (changed) document.dispatchEvent(new Event('chartreview:theme-change'));
  }

  applyTheme(storedTheme());
  document.addEventListener('DOMContentLoaded', () => {
    applyTheme(root.dataset.theme);
    document.getElementById('theme-toggle').addEventListener('click', () => {
      const theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(preference, theme); } catch { /* Use the current page setting. */ }
      applyTheme(theme);
    });
  }, { once: true });
  window.addEventListener('storage', ({ key }) => { if (key === preference || key === null) applyTheme(storedTheme()); });
  window.addEventListener('pageshow', ({ persisted }) => { if (persisted) applyTheme(storedTheme()); });
})();
