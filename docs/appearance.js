(() => {
  'use strict';

  const root = document.documentElement;
  const controls = document.querySelector('.appearance');
  if (!controls) return;

  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const groups = {
    'site-style': ['retro', 'cyber'],
    'site-mode': ['system', 'light', 'dark'],
  };
  const storageKey = name => `ai.office.${name}`;

  function readChoice(name, values) {
    try {
      const stored = localStorage.getItem(storageKey(name));
      if (values.includes(stored)) return stored;
    } catch {
      // The controls still work for this page when storage is unavailable.
    }
    return values[0];
  }

  const choices = Object.fromEntries(Object.entries(groups).map(([name, values]) => [name, readChoice(name, values)]));
  for (const input of controls.querySelectorAll('input')) input.checked = choices[input.name] === input.value;

  const assets = [
    ...Array.from(document.querySelectorAll('picture[data-theme-image] source'), element => [element, 'srcset']),
    ...Array.from(document.querySelectorAll('picture[data-theme-image] img'), element => [element, 'src']),
    ...Array.from(document.querySelectorAll('.tour-figure a[data-theme-link]'), element => [element, 'href']),
  ].map(([element, attribute]) => [element, attribute, element.getAttribute(attribute)]);

  function applyAppearance() {
    const style = choices['site-style'];
    const choice = choices['site-mode'];
    const mode = choice === 'system' ? (system.matches ? 'dark' : 'light') : choice;
    root.dataset.style = style;
    root.dataset.mode = mode;

    // Keep source media queries (and intrinsic sizes) in charge of the crop.
    // Replace only the palette suffix; the browser still handles lazy loading.
    for (const [element, attribute, original] of assets) {
      const next = original.replace(/-retro-(light|dark)\.webp$/, (_, fallbackMode) => {
        const imageMode = choice === 'system' && attribute !== 'href' ? fallbackMode : mode;
        return `-${style}-${imageMode}.webp`;
      });
      if (next !== element.getAttribute(attribute)) element.setAttribute(attribute, next);
    }
  }

  controls.addEventListener('change', ({ target }) => {
    if (!Object.hasOwn(groups, target.name) || !groups[target.name].includes(target.value) || !target.checked) return;
    choices[target.name] = target.value;
    try {
      localStorage.setItem(storageKey(target.name), target.value);
    } catch {
      // Persisting the preference is optional.
    }
    applyAppearance();
  });
  system.addEventListener('change', () => {
    if (choices['site-mode'] === 'system') applyAppearance();
  });

  applyAppearance();
  controls.hidden = false;
})();
