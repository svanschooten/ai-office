// The building and the tour: the lift, and numbered words with their pins.
(function () {
  var all = function (selector) { return Array.from(document.querySelectorAll(selector)); };

  // The lift: one floor at a time. Without scripts all floors stand below each other.
  var stops = Array.from(document.querySelectorAll('[data-floor]'));
  var floors = stops.map(function (a) { return document.querySelector(a.getAttribute('href')); });
  var say = document.getElementById('say');

  function go(index, speak) {
    floors.forEach(function (floor, i) {
      floor.classList.toggle('here', i === index);
      floor.classList.toggle('above', i < index);
      floor.classList.toggle('below', i > index);
      if (i === index) stops[i].setAttribute('aria-current', 'true');
      else stops[i].removeAttribute('aria-current');
    });
    if (speak) {
      say.textContent = floors[index].querySelector('h3').textContent + ': ' +
        floors[index].querySelector('.stands').textContent;
    }
  }

  function indexOf(hash) {
    return floors.findIndex(function (floor) { return '#' + floor.id === hash; });
  }

  // Centre the lift and the room; if they don't fit, start at the lift.
  function showExplorer() {
    var explorer = document.querySelector('.explorer');
    var room = innerHeight - 2 * document.querySelector('.top').offsetHeight;
    explorer.scrollIntoView({ block: explorer.offsetHeight <= room ? 'center' : 'start' });
  }

  document.querySelectorAll('a[href^="#floor-"]').forEach(function (a) {
    a.addEventListener('click', function (event) {
      event.preventDefault();
      var index = indexOf(a.getAttribute('href'));
      go(index, true);
      if (!a.hasAttribute('data-floor')) {
        showExplorer();
        stops[index].focus({ preventScroll: true });
      }
    });
  });

  stops.forEach(function (stop, i) {
    stop.addEventListener('keydown', function (event) {
      var step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      var next = Math.min(stops.length - 1, Math.max(0, i + step));
      stops[next].focus();
      go(next, true);
    });
  });

  var start = indexOf(location.hash);
  go(start < 0 ? 0 : start, false);
  if (start >= 0) showExplorer();

  // Wide pictures scroll sideways on a phone; only then are they a keyboard stop.
  var boxes = all('[data-scroll]');

  function markBoxes() {
    boxes.forEach(function (box) {
      if (getComputedStyle(box).overflowX === 'auto' && box.scrollWidth > box.clientWidth) {
        box.tabIndex = 0;
        box.setAttribute('role', 'region');
        box.setAttribute('aria-label', box.dataset.scroll);
      } else {
        ['tabindex', 'role', 'aria-label'].forEach(function (name) { box.removeAttribute(name); });
      }
    });
  }

  function reveal(pin) {
    var box = pin.closest('[data-scroll]');
    if (box) box.scrollLeft = pin.offsetLeft - box.clientWidth / 2;
  }

  addEventListener('resize', markBoxes);
  markBoxes();

  // Words and pins: pointing at one lights up the other.
  all('a.t').forEach(function (term) {
    var pin = document.querySelector(term.getAttribute('href'));
    var clip = pin.parentNode.querySelector('.clip');
    var light = function (on) {
      if (on) {
        clip.style.setProperty('--sx', getComputedStyle(pin).left);
        clip.style.setProperty('--sy', getComputedStyle(pin).top);
      }
      term.classList.toggle('lit', on);
      pin.classList.toggle('lit', on);
      clip.classList.toggle('spot', on);
    };
    var on = function () {
      all('.lit').forEach(function (el) { el.classList.remove('lit'); });
      all('.spot').forEach(function (el) { el.classList.remove('spot'); });
      light(true);
    };
    var off = function () { light(false); };
    term.addEventListener('pointerenter', on);
    term.addEventListener('pointerleave', off);
    term.addEventListener('focus', function () { on(); reveal(pin); });
    term.addEventListener('blur', off);
    term.addEventListener('click', function (event) { event.preventDefault(); on(); reveal(pin); });
    pin.addEventListener('pointerenter', on);
    pin.addEventListener('pointerleave', function (event) { if (event.pointerType === 'mouse') off(); });
    pin.addEventListener('click', on);
  });
})();
