// Live stars and latest release. The page already holds text that reads well
// without them, so anything unexpected leaves that text as it is.
(function () {
  var repo = 'https://api.github.com/repos/svanschooten/ai-office';

  // toText returns the new text, or an empty string to keep the old one.
  function fill(id, url, toText) {
    fetch(url, { signal: AbortSignal.timeout(8000) })
      .then(function (answer) { return answer.ok ? answer.json() : null; })
      .then(function (data) {
        var text = data ? toText(data) : '';
        if (text) document.getElementById(id).textContent = text;
      })
      .catch(function () { /* the first text stays */ });
  }

  try {
    fill('stars', repo, function (data) {
      var count = data.stargazers_count;
      if (!Number.isInteger(count) || count < 1) return '';
      return count.toLocaleString('en-US') + (count === 1 ? ' star' : ' stars') + ' on GitHub';
    });
    // The list, not /releases/latest: that answers 404 while there is none.
    fill('release', repo + '/releases?per_page=10', function (list) {
      var data = Array.isArray(list) && list.find(function (r) { return r && !r.draft && !r.prerelease; });
      var tag = data && typeof data.tag_name === 'string' ? data.tag_name.trim() : '';
      return tag ? 'Latest release: ' + tag : '';
    });
  } catch (e) { /* an old browser: the first text stays */ }
})();
