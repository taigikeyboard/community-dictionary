import { AUDIO_SOURCES, audioKey } from '../lib/audio.js';
import { AUDIO_URL } from './config.js';
import { h, svg } from './dom.js';
import { icon } from './icons.js';
import { contributorRoute, tagRoute } from './logic.js';
import { t, tagLabel } from './strings.js';

// Small pieces that show a word's readings, their play buttons and its tag / contributor links,
// shared by the cards, the search results and the homepage, and a contributor's picture.

// A word's Tâi-lô: hidden with the 台羅 switch (class tl), unless the word has no Hanji, when it is
// the word itself, or `switchable` is false (a card's later reading, which its Tâi-lô sets apart).
export const tlSpan = (row, { switchable = Boolean(row.hanji) } = {}) => h('span', { class: switchable ? 'result-tl tl' : 'result-tl' }, row.tl);

// Pe̍h-ōe-jī (only where it differs) and 方音符號, which the sidebar's 選單顯示 switches hide
// through <html data-poj / data-tps>.
export const readings = (row) => [row.poj ? h('span', { class: 'poj' }, row.poj) : null, row.tps ? h('span', { class: 'tps' }, row.tps) : null];

// One player for the page, so a new tap stops the word before it; made on the first tap.
let player = null;

// A reading's audio button (row.audio, its manifest source; compile.js), right after its Tâi-lô: an icon only, no UI
// text (maintainer 2026-12-02); its aria-label is the Tâi-lô it plays. The key's SHA-256 digest is async, so it is
// computed when the button is drawn and the tap calls play() synchronously, as iOS requires. A tap
// on another word aborts this load (AbortError), which is no failure.
function playButton(row) {
  const button = h('button', { class: 'icon-button audio-button', type: 'button', 'aria-label': row.tl }, icon('audio'));
  let url = null;
  audioKey(row.tl).then(
    (key) => (url = `${AUDIO_URL}/${key}.mp3`),
    (error) => console.warn('audio.key.failed', error.name),
  );
  button.addEventListener('click', () => {
    if (!url) return;
    player ??= new Audio();
    player.src = url;
    player.play().catch((error) => {
      if (error.name !== 'AbortError') console.warn('audio.play.failed', error.name, url);
    });
  });
  return button;
}

// A reading's audio button, if it has audio; a synthesized sound's TTS mark (maintainer 2026-12-04)
// shares one item with its button, so the two wrap together.
export function audioItem(row) {
  if (!row.audio) return null;
  if (AUDIO_SOURCES[row.audio] !== 'tts') return playButton(row);
  return h('span', { class: 'audio-pair' }, playButton(row), h('span', { class: 'audio-tts' }, 'TTS'));
}

// One tag as a link to its cards page, drawn as #label (the # from styles.css).
export const tagLink = (name, reading = null) => h('a', { class: 'tag', href: tagRoute(name), title: reading }, tagLabel(name));

// Tag links in a row labelled 標籤 (a card's foot, a group's page); `className` adds to .card-tags.
export const tagNav = (links, className = '') => h('nav', { class: `card-tags ${className}`.trim(), 'aria-label': t('field.tags') }, links);

// A card's contributor byline: names as plain links to their cards pages, joined as a list.
export const contributorLinks = (names) => names.flatMap((name, i) => [i > 0 ? t('list.separator') : null, h('a', { class: 'person', href: contributorRoute(name) }, name)]).filter(Boolean);

// The grey default picture (a head and shoulders, after GitHub's default avatar), drawn inline so
// it follows the light and dark themes.
const defaultFace = () =>
  svg(
    'svg',
    { class: 'face-default', viewBox: '0 0 64 64', width: 64, height: 64, 'aria-hidden': 'true' },
    svg('circle', { cx: 32, cy: 25, r: 11 }),
    svg('path', { d: 'M12 56c1.5-11 9.5-17 20-17s18.5 6 20 17z' }),
  );

// A contributor's picture `size` pixels wide: their GitHub one by account ID (drawn at twice the
// size for sharp screens), or the grey default for a credited name (id null).
export const face = (id, size) =>
  id === null
    ? defaultFace()
    : h('img', { src: `https://avatars.githubusercontent.com/u/${id}?s=${size * 2}`, alt: '', width: size, height: size, loading: 'lazy', decoding: 'async' });
