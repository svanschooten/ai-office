// Runs before the first paint, so the page never flashes in the wrong theme.
(function () {
  var root = document.documentElement;
  var read = function (key) { try { return localStorage.getItem(key); } catch (e) { return null; } };
  var style = read('style');
  var mode = read('mode');
  root.classList.add('js');
  root.dataset.style = style === 'retro' ? 'retro' : 'cyber';
  root.dataset.mode = mode === 'light' || mode === 'dark'
    ? mode
    : (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
})();
