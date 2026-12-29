// The few DOM calls the site's element builders make (site/dom.js h and svg), writing HTML text, so
// the build draws a card with site/cards.js itself and the plain word pages cannot drift from the
// app. Import this before any module that touches `document` as it loads.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ESCAPES[c]);
const VOID = new Set(['img', 'input']);

class StaticElement {
  attributes = new Map();
  children = [];

  constructor(tag) {
    this.tag = tag;
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  // nothing runs on a page that is only text
  addEventListener() {}

  // `mapHref` rewrites a link's address. An icon button does nothing before the app loads: an empty
  // box of its size holds its place, so nothing moves when the real one arrives.
  html(mapHref = (href) => href) {
    const className = this.attributes.get('class') ?? '';
    if (/\bicon-button\b/.test(className)) return `<span class="${escapeHtml(className)}" aria-hidden="true"></span>`;
    const attributes = [...this.attributes].map(([name, value]) => ` ${name}="${escapeHtml(name === 'href' ? mapHref(value) : value)}"`).join('');
    const open = `<${this.tag}${attributes}>`;
    if (VOID.has(this.tag)) return open;
    return `${open}${this.children.map((child) => (child instanceof StaticElement ? child.html(mapHref) : escapeHtml(child))).join('')}</${this.tag}>`;
  }
}

export const createElement = (tag) => new StaticElement(tag);

globalThis.document ??= {
  baseURI: 'https://taigikeyboard.tw/community-dictionary/',
  createElement,
  createElementNS: (_, tag) => createElement(tag),
  getElementById: () => null,
};
