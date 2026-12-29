// The plain pages for search engines (scripts/word-pages.js) load this one script. First, before
// first paint, the display settings and the sidebar's state, as index.html's inline script applies
// them. Then, once the page's own text is in, the app: its sidebar (shell.html, cut from index.html by
// the build) and site/app.js, which draws the same cards with their buttons and the discussion. If
// any of it fails to load, the text stays as it is. A crawler keeps the text too: it has every word on
// the page, and tens of thousands of pages rendered with the discussion would use up the Worker's
// shared limit on discussion reads (worker/wrangler.jsonc DISCUSSION_MISS_LIMITER).
try {
  const root = document.documentElement;
  if (JSON.parse(localStorage.getItem('sidebar')) === 'open') root.dataset.sidebar = 'open';
  const { font, lang, ...shared } = JSON.parse(localStorage.getItem('settings')) || {};
  const own = JSON.parse(localStorage.getItem('community-settings')) || {};
  for (const [name, value] of Object.entries({ ...shared, ...own })) {
    if (typeof value === 'string') root.dataset[name] = value;
  }
} catch {
  // blocked site data: the defaults
}
const CRAWLER_RE = /bot|crawl|spider|slurp/i;
if (!CRAWLER_RE.test(navigator.userAgent)) {
  const shell = fetch('shell.html').then((res) => {
    if (!res.ok) throw new Error(`shell.html: HTTP ${res.status}`);
    return res.text();
  });
  const start = async () => {
    try {
      document.body.insertAdjacentHTML('afterbegin', await shell);
      await import('./site/app.js');
    } catch (error) {
      console.warn('plain.app.failed', error);
    }
  };
  document.addEventListener('DOMContentLoaded', start);
}
