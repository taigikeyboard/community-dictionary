import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accentEntry } from './fixtures.js';

// The 腔口 pills (site/form.js accentPills) against a minimal in-memory DOM: what the form sends
// after places are typed under ＋ and pills are unticked.

class FakeElement {
  constructor(tag) {
    this.tag = tag;
    this.attributes = {};
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.classList = { toggle() {} };
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === 'value') this.value = String(value);
    if (name === 'checked' || name === 'hidden') this[name] = true;
  }
  append(...nodes) {
    for (const node of nodes) if (typeof node !== 'string') node.parentElement = this;
    this.children.push(...nodes);
  }
  before(node) {
    node.parentElement = this.parentElement;
    this.parentElement.children.splice(this.parentElement.children.indexOf(this), 0, node);
  }
  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }
  fire(type, event = {}) {
    for (const listener of this.listeners[type] ?? []) listener({ preventDefault() {}, ...event });
  }
  focus() {}
  get textContent() {
    return this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('');
  }
  *walk() {
    for (const child of this.children) {
      if (typeof child === 'string') continue;
      yield child;
      yield* child.walk();
    }
  }
  querySelector(tag) {
    return [...this.walk()].find((el) => el.tag === tag) ?? null;
  }
}

globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  createElementNS: (_, tag) => new FakeElement(tag),
  documentElement: new FakeElement('html'),
};
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const { accentPills } = await import('../site/form.js');
const { checkForm, rowAccents } = await import('../site/logic.js');
const { describeIssues } = await import('../site/strings.js');
const { toCsv } = await import('../scripts/compile.js');

function openPills(values) {
  const pills = accentPills(values);
  const inputs = () => [...pills.walk()].filter((el) => el.tag === 'input');
  const input = inputs().find((el) => el.attributes.class === 'pill-input');
  const label = (text) => pills.children.find((el) => el.tag === 'label' && el.textContent === text);
  return {
    input,
    open: () => [...pills.walk()].find((el) => el.attributes.class === 'pill-add').fire('click'),
    type: (text) => {
      input.value = text;
      input.fire('keydown', { key: 'Enter' });
    },
    toggle: (text) => {
      const box = label(text).querySelector('input');
      box.checked = !box.checked;
      box.fire('change');
    },
    labels: () => pills.children.filter((el) => el.tag === 'label').map((el) => el.textContent),
    // what FormData would hold: named, enabled, and ticked where it is a checkbox
    sent: () => {
      const named = inputs().filter((el) => el.attributes.name && !el.disabled && (el.attributes.type !== 'checkbox' || el.checked));
      const of = (name) => named.filter((el) => el.attributes.name === name).map((el) => el.value);
      return { accents: of('accents'), place: of('place') };
    },
  };
}

test('腔口 ＋: opens empty, and a typed place joins the one already there', () => {
  const pills = openPills({ accents: ['鹿港偏泉腔', '其他'], place: '南投' });
  assert.deepEqual(pills.sent(), { accents: ['鹿港偏泉腔', '其他'], place: ['南投'] });
  pills.open();
  assert.equal(pills.input.value, '');
  pills.type('永靖');
  assert.equal(pills.input.hidden, false);
  assert.deepEqual(pills.labels().slice(-2), ['南投', '永靖']);
  assert.deepEqual(pills.sent(), { accents: ['鹿港偏泉腔', '其他'], place: ['南投、永靖'] });
});

test('腔口 ＋: unticking takes out one place; with none ticked 其他 is not sent', () => {
  const pills = openPills({ accents: ['其他'], place: '南投、永靖腔' });
  pills.toggle('南投');
  assert.deepEqual(pills.sent(), { accents: ['其他'], place: ['永靖腔'] });
  pills.toggle('永靖');
  assert.deepEqual(pills.sent(), { accents: [], place: [] });
  // typed again it is ticked again, not a second pill
  pills.type('永靖');
  assert.equal(pills.labels().filter((text) => text === '永靖').length, 1);
  assert.deepEqual(pills.sent(), { accents: ['其他'], place: ['永靖腔'] });
});

test('腔口 ＋: several places typed at once are a pill each; an empty Enter adds nothing', () => {
  const pills = openPills({});
  pills.type('');
  assert.deepEqual(pills.sent(), { accents: [], place: [] });
  pills.type('南投、永靖，南投');
  assert.deepEqual(pills.labels().slice(-2), ['南投', '永靖']);
  assert.deepEqual(pills.sent(), { accents: ['其他'], place: ['南投、永靖'] });
});

test('腔口 ＋: places too long together say so', () => {
  const { issues } = checkForm({ tl: 'pueh', accents: ['其他'], place: '南投、永靖、北斗、員林、鹿谷、竹山、集集、名間' });
  assert.deepEqual(describeIssues(issues), [{ field: 'place', text: '其他腔口：全部加起來傷長，上濟 20 字' }]);
});

test('a place two contributors name is listed once, on the card and in the CSV', () => {
  const attestation = (place) => ({ ...accentEntry(), accents: ['其他'], place });
  assert.deepEqual(rowAccents({ attestations: [attestation('南投、永靖'), attestation('永靖')] }), ['南投', '永靖']);
  const csv = toCsv([{ key: 'k', headword: 'k', hanji: '', tl: 'a', attestations: [attestation('南投、永靖'), attestation('永靖')] }]);
  assert.match(csv, /"南投\n永靖"/);
});
