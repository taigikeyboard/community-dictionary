import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TAG_LIMIT } from '../lib/entry.js';
import { inTagOrder, kautianTags, kunggeTags, taigitvTags, withWordChild } from '../scripts/official-tags.js';
import { planRetag, retagTags } from '../scripts/retag-itaigi.js';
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
  assert.deepEqual(taigitvTags([{ title: '人名' }]), ['姓名']);
  assert.deepEqual(kautianTags('全部,十畫'), ['姓名']);
  assert.deepEqual(kunggeTags({ childTypeName: '設備' }), ['工具']);
});

test('word children: a listed Hanji takes its child in place of the tags it narrows, keeping the rest', () => {
  // trace: 唸歌 [戲劇, 藝術] → 歌 joins, 戲劇 narrowed away; 藝術 stays, site order (藝術 before 歌)
  assert.deepEqual(withWordChild('唸歌', ['戲劇', '藝術']), ['藝術', '歌']);
  assert.deepEqual(withWordChild('立法院', ['政治', '團體', '方位']), ['機關']);
  assert.deepEqual(withWordChild('歌仔戲', ['戲劇']), ['戲劇']);
});

test('retag-itaigi: groups swap for what the 教典 分類 give under them, or what T3 moved out', () => {
  // 衣帽鞋襪 was 家私 before T3: its 衫仔褲 (穿插) takes 家私's place
  assert.deepEqual(retagTags(['家私'], ['衣帽鞋襪']), ['衫仔褲']);
  // each group swaps on its own; 植物 has no 分類 under it and stays
  assert.deepEqual(retagTags(['植物', '食食'], ['食物、飲料、煙酒']), ['食物', '植物']);
  // a 分類 giving the group itself beside a child: the child stays alone
  assert.deepEqual(retagTags(['時間'], ['時間節令', '節氣']), ['節氣']);
  assert.deepEqual(retagTags(['時間'], ['時間節令']), ['時間']);
  // children and contributors' own tags pass through; a retagged file changes no more
  assert.deepEqual(retagTags(['衫仔褲', '夜市仔'], ['衣帽鞋襪']), ['衫仔褲', '夜市仔']);
  // 婚喪喜慶 was 宗教: 風俗 takes its place beside 宗教's own child
  assert.deepEqual(retagTags(['宗教'], ['婚喪喜慶']), ['風俗']);
  assert.deepEqual(retagTags(['宗教'], ['神明、鬼怪、教派', '婚喪喜慶']), ['神明', '風俗']);
});

test('retag-itaigi: only iTaigi files with a 教典 line, by key or by headword', () => {
  const entry = (tags, headword, source = 'itaigi') => ({ hanji: '衫', tl: 'sann', headword, tags, source, credits: source === 'itaigi' ? ['匿名'] : [] });
  const line = (key, headword, sources) => ({ key, headword, sources });
  const files = [
    { path: 'entries/taigikeyboard/a.json', key: 'a', entry: entry(['家私'], 'h1') },
    { path: 'entries/taigikeyboard/b.json', key: 'b', entry: entry(['家私'], 'h2') },
    { path: 'entries/taigikeyboard/c.json', key: 'c', entry: entry(['家私'], 'h3') },
    { path: 'entries/someone/d.json', key: 'd', entry: entry(['家私'], 'h2', '') },
  ];
  const lines = [
    line('a', 'h9', [{ source: 'kautian', id: '1' }]),
    line('x', 'h2', [{ source: 'kautian', id: '1' }]),
    line('c', 'h3', [{ source: 'taigitv', id: '7' }]),
  ];
  const plan = planRetag(files, lines, new Map([['1', '衣帽鞋襪']]));
  // a by key, b by headword; c's line is not 教典's, d is a contributor's
  assert.deepEqual(plan.map((p) => [p.path, p.after]), [['entries/taigikeyboard/a.json', ['衫仔褲']], ['entries/taigikeyboard/b.json', ['衫仔褲']]]);
  assert.match(plan[0].text, /"tags": \[\n {4}"衫仔褲"\n {2}\]/);
  // tags that would only reorder: the file stays as written
  const reordered = [{ path: 'entries/taigikeyboard/e.json', key: 'e', entry: entry(['動作', '交通'], 'h4') }];
  assert.deepEqual(planRetag(reordered, [line('e', 'h4', [{ source: 'kautian', id: '2' }])], new Map([['2', '一般動詞-行為動詞']])), []);
});
