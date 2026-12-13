(() => {
  const key = 'spotlight-theme';
  const backgrounds = { purple:'#0d0a12', ascent:'#0b0d0a', mono:'#0b0b0b' };

  function apply(value) {
    const theme = Object.hasOwn(backgrounds, value) ? value : 'purple';
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', backgrounds[theme]);
    for (const choice of document.querySelectorAll('[data-theme-choice]')) {
      choice.setAttribute('aria-pressed', String(choice.dataset.themeChoice === theme));
    }
  }

  let saved;
  try { saved = localStorage.getItem(key); } catch { /* the tab still supports themes */ }
  apply(saved);

  document.addEventListener('click', event => {
    const choice = event.target.closest?.('[data-theme-choice]');
    const value = choice?.dataset.themeChoice;
    if (!Object.hasOwn(backgrounds, value)) return;
    apply(value);
    try { localStorage.setItem(key, value); } catch { /* the tab still supports themes */ }
    const menu = choice.closest('details');
    menu.open = false;
    menu.querySelector('summary').focus({ preventScroll:true });
  });
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply(event.newValue);
  });
})();
