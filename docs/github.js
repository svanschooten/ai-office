(() => {
  'use strict';

  const repository = 'https://api.github.com/repos/svanschooten/ai-office';
  const numberFormat = new Intl.NumberFormat('en');

  async function showMetadata(id, url, format) {
    const target = document.getElementById(id);
    if (!target) return;

    try {
      const response = await fetch(url, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
      });
      if (!response.ok) return;
      const text = format(await response.json());
      if (!text) return;
      target.textContent = text;
      target.hidden = false;
    } catch {
      // Optional data: leave this value hidden if GitHub is unavailable.
    }
  }

  // Neither request waits on the other or delays the static content.
  showMetadata('github-stars', repository, data => {
    const count = data?.stargazers_count;
    if (!Number.isSafeInteger(count) || count < 0) return '';
    return `${numberFormat.format(count)} GitHub ${count === 1 ? 'star' : 'stars'}`;
  });

  showMetadata('github-release', `${repository}/releases/latest`, data => {
    if (data?.draft || data?.prerelease || typeof data?.tag_name !== 'string') return '';
    const tag = data.tag_name.trim();
    return tag ? `Latest release: ${tag}` : '';
  });
})();
