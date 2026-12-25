// A copy button on every code block. Without scripts the text can still be selected.
(function () {
  var say = document.getElementById('copy-say');

  document.querySelectorAll('.code').forEach(function (block) {
    var code = block.querySelector('code');
    var button = document.createElement('button');
    var timer;
    button.type = 'button';
    button.className = 'copy';
    button.textContent = 'Copy';
    button.setAttribute('aria-describedby', block.querySelector('.code-label').id);

    function show(text) {
      button.textContent = text;
      say.textContent = text;
      clearTimeout(timer);
      timer = setTimeout(function () { button.textContent = 'Copy'; say.textContent = ''; }, 3000);
    }

    button.addEventListener('click', function () {
      // Without a secure address there is no clipboard, which counts as a failure.
      Promise.resolve()
        .then(function () { return navigator.clipboard.writeText(code.textContent); })
        .then(function () { show('Copied'); }, function () {
          getSelection().selectAllChildren(code);
          show('Select the text and copy it');
        });
    });
    block.querySelector('.code-head').append(button);
  });
})();
