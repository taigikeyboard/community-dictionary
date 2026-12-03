import assert from 'node:assert/strict';
import { test } from 'node:test';

// The search box's popover (site/search-box.js) against a minimal in-memory DOM: the reference
// dictionaries' group (roadmap § Reference dictionaries) and the menu's arrow keys.

class FakeElement {
  constructor(tag) {
    this.tag = tag;
    this.attributes = {};
    this.children = [];
    this.listeners = {};
    this.hidden = false;
    this.value = '';
    const classes = () => new Set((this.attributes.class ?? '').split(' ').filter(Boolean));
    this.classList = {
      contains: (name) => classes().has(name),
      add: (name) => (this.attributes.class = [...classes().add(name)].join(' ')),
      remove: (name) => {
        const set = classes();
        set.delete(name);
        this.attributes.class = [...set].join(' ');
      },
    };
  }
  setAttribute(name, value) {
    if (name === 'hidden') this.hidden = Boolean(value);
    this.attributes[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  set id(value) {
    this.attributes.id = value;
  }
  get id() {
    return this.attributes.id;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (typeof node !== 'string') node.parentElement = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  contains(other) {
    return other === this || this.children.some((child) => typeof child !== 'string' && child.contains(other));
  }
  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }
  fire(type, event = {}) {
    for (const listener of this.listeners[type] ?? []) listener({ preventDefault() {}, ...event });
  }
  scrollIntoView() {}
  get textContent() {
    return this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('');
  }
  find(match) {
    if (match(this)) return this;
    for (const child of this.children) {
      const found = typeof child === 'string' ? null : child.find(match);
      if (found) return found;
    }
    return null;
  }
}

globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  createElementNS: (_, tag) => new FakeElement(tag),
  getElementById: () => new FakeElement('div'),
  documentElement: new FakeElement('html'),
};
globalThis.location = { origin: 'https://taigikeyboard.tw', pathname: '/community-dictionary/', hash: '#/' };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

// the site's files, the main ones held back until `release()`
const FILES = {
  'search.json': [{ key: 'a'.repeat(16), hanji: '阿爸', tl: 'a-pah', equivalents: { zh: ['爸爸', '父親'] }, attestations: [] }],
  // [key, hanji, tl, headword, sources, accents, poj, tps, others, tags, variant, audio, main, zh]
  'official.json': [['b'.repeat(16), '喙', 'tshuì', 'b'.repeat(16), 'kautian:1', '', '', '', [], '', '', '', '1', '口\n嘴巴']],
  'reference.json': [['阿母', 'a-bó', 'taihoa'], ['', 'a-bú', 'taihoa']],
};
let release;
const mainHeld = new Promise((resolve) => (release = resolve));
globalThis.fetch = async (path) => {
  if (path !== 'reference.json') await mainHeld;
  return { ok: true, json: async () => FILES[path] };
};

const { searchBox } = await import('../site/search-box.js');
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('search box: keystrokes before the main words arrive give one 其他辭典 group; arrow keys skip its label', async () => {
  const box = searchBox();
  const input = box.find((el) => el.tag === 'input');
  for (const value of ['a', 'a-b', '阿']) {
    input.value = value;
    box.fire('input', { target: input });
  }
  release();
  await settle();
  const results = box.find((el) => el.tag === 'ul');
  const rows = () => results.children.map((li) => li.textContent);
  assert.deepEqual(rows(), ['阿爸a-pah', '其他辭典', '阿母a-bó']);
  // ↓ ↓: the main word, then the first reference word (the label is no option)
  input.fire('keydown', { key: 'ArrowDown' });
  input.fire('keydown', { key: 'ArrowDown' });
  assert.equal(results.find((el) => el.classList.contains('active')).textContent, '阿母a-bó');
  assert.equal(results.children[1].getAttribute('role'), 'presentation');
});

test('search box: a 華語 query lists its cards in a 華語 group, the matched values after the reading; a card the words list is not repeated', async () => {
  const box = searchBox();
  const input = box.find((el) => el.tag === 'input');
  const results = () => box.find((el) => el.tag === 'ul').children.map((li) => li.textContent);
  input.value = '嘴';
  box.fire('input', { target: input });
  await settle();
  assert.deepEqual(results(), ['華語', '喙tshuì嘴巴']);
  // 阿爸 is a word match for 爸 already, so its 華語 爸爸 does not bring it twice
  input.value = '爸';
  box.fire('input', { target: input });
  await settle();
  assert.deepEqual(results(), ['阿爸a-pah']);
});
