import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TAG_LIMIT } from '../lib/entry.js';
import { inTagOrder, kautianTags, kunggeTags, taigitvTags } from '../scripts/official-tags.js';
import { checkForm } from '../site/logic.js';
import { TAG_BY_NAME, TAG_NAMES, TAGS, tagWithChildren, withoutCoveredGroups } from '../site/tags.js';

// Tests for the site's two-level tag list (roadmap § Two-level tags).

// the flat list before the children came: official lines store these, so their order holds
const FIRST_TAGS = ['身軀', '病疼', '食食', '厝宅', '家私', '交通', '自然', '時間', '地號名', '動物', '植物', '親情', '人物', '頭路', '生理', '社會', '讀冊', '科技', '運動', '𨑨迌', '宗教', '心情', '性地', '動作', '形容', '俗語', '外來語'];

test('tag names: unique, at most TAG_LIMIT characters, no space, accepted on the form, labelled', () => {
  assert.equal(new Set(TAG_NAMES).size, TAG_NAMES.length);
  assert.equal(TAG_BY_NAME.size, TAG_NAMES.length);
  for (const name of TAG_NAMES) {
    const { tl, ja, en } = TAG_BY_NAME.get(name);
    assert.ok(Array.from(name).length <= TAG_LIMIT, name);
    // official lines join their tags on spaces (lib/official.js packOfficialRow)
    assert.ok(!/\s/u.test(name), name);
    assert.deepEqual(checkForm({ tl: 'pueh', tags: [name] }).issues.filter((i) => i.field === 'tags'), [], name);
    for (const label of [tl, ja, en]) assert.ok(typeof label === 'string' && label.trim() !== '', `${name}: ${label}`);
  }
});

test('tag order: each group followed by its children, the first 27 in their old order', () => {
  assert.deepEqual(TAG_NAMES.filter((name) => FIRST_TAGS.includes(name)), FIRST_TAGS);
  let at = 0;
  for (const group of TAGS) {
    assert.deepEqual(TAG_NAMES.slice(at, at + 1 + group.children.length), tagWithChildren(group.name));
    at += 1 + group.children.length;
  }
  assert.equal(at, TAG_NAMES.length);
});

test('a group beside its own child drops out; beside another group\'s child it stays', () => {
  assert.deepEqual(withoutCoveredGroups(['家私', '工具', '夜市仔']), ['工具', '夜市仔']);
  assert.deepEqual(withoutCoveredGroups(['交通', '車站', '地號名']), ['車站', '地號名']);
  assert.deepEqual(inTagOrder(['工具', '家私', '食食']), ['食食', '工具']);
  assert.deepEqual(tagWithChildren('工具'), ['工具']);
  assert.deepEqual(tagWithChildren('夜市仔'), ['夜市仔']);
});

test('official categories map to the narrowest tag: a child, else its group', () => {
  // a station line is a station and a place; beside a county, 地號名 gives way to its child 縣市
  assert.deepEqual(kautianTags('西部幹線——山線'), ['車站', '地號名']);
  assert.deepEqual(kautianTags('西部幹線——山線,臺南市'), ['車站', '縣市']);
  // moved out of 家私 and 宗教 into the new groups; categories untagged before
  assert.deepEqual(kautianTags('衣帽鞋襪,婚喪喜慶'), ['衫仔褲', '風俗']);
  assert.deepEqual(kautianTags('副詞,空間方位'), ['方位', '副詞']);
  // one category a whole group: the group itself
  assert.deepEqual(kautianTags('時間節令,舊地名'), ['時間', '地號名']);
  assert.deepEqual(kautianTags('泛稱,生活狀況'), []);
  assert.deepEqual(taigitvTags([{ title: '化妝形容' }, { title: '體育' }, { title: '棒球' }]), ['化妝', '野球']);
  assert.deepEqual(kunggeTags({ childTypeName: '設備' }), ['工具']);
});
