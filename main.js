// The page frame: style and mode switches, and the phone menu.
(function () {
  var root = document.documentElement;
  var dark = matchMedia('(prefers-color-scheme: dark)');
  var save = function (key, value) { try { localStorage.setItem(key, value); } catch (e) { /* private window */ } };
  var saved = function (key) { try { return localStorage.getItem(key); } catch (e) { return null; } };

  // Theme: the pictures follow the style and the mode.
  var modeButton = document.getElementById('mode');
  var styleButtons = document.querySelectorAll('[data-set-style]');

  function paint() {
    var theme = root.dataset.style + '-' + root.dataset.mode;
    document.querySelectorAll('img[data-pic]').forEach(function (img) {
      var file = 'img/' + img.dataset.pic + '-' + theme + '.webp';
      var source = img.parentNode.querySelector('source');
      var shown = source && dark.matches ? source.getAttribute('srcset') : img.getAttribute('src');
      if (shown === file) return;
      img.setAttribute('src', file);
      if (source) source.remove();
    });
    styleButtons.forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.setStyle === root.dataset.style));
    });
    modeButton.setAttribute('aria-pressed', String(root.dataset.mode === 'dark'));
  }

  styleButtons.forEach(function (b) {
    b.addEventListener('click', function () {
      root.dataset.style = b.dataset.setStyle;
      save('style', b.dataset.setStyle);
      paint();
    });
  });
  modeButton.addEventListener('click', function () {
    root.dataset.mode = root.dataset.mode === 'dark' ? 'light' : 'dark';
    save('mode', root.dataset.mode);
    paint();
  });
  dark.addEventListener('change', function () {
    if (!saved('mode')) root.dataset.mode = dark.matches ? 'dark' : 'light';
    paint();
  });
  document.getElementById('switches').hidden = false;
  paint();

  // The phone menu
  var menu = document.getElementById('menu');
  var menuButton = document.getElementById('menu-button');

  function openMenu(open) {
    menu.classList.toggle('open', open);
    menuButton.setAttribute('aria-expanded', String(open));
  }

  menuButton.hidden = false;
  menuButton.addEventListener('click', function () {
    openMenu(!menu.classList.contains('open'));
  });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || !menu.classList.contains('open')) return;
    openMenu(false);
    menuButton.focus();
  });
  // Keyboard focus that leaves the header must not end up behind the open menu.
  document.querySelector('.top').addEventListener('focusout', function (event) {
    if (event.relatedTarget && !this.contains(event.relatedTarget)) openMenu(false);
  });
  document.addEventListener('click', function (event) {
    if (!event.target.closest('.top') || event.target.closest('.top a')) openMenu(false);
  });
})();
