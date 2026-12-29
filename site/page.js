import { h } from './dom.js';
import { icon } from './icons.js';
import { droplet } from './mascot.js';
import { t } from './strings.js';

// The frame every page is drawn into: the view, the site title, a page's heading and its back button.

export const view = document.getElementById('view');
// the window title: a page's name before the site's, or the site's alone
export const pageTitle = (name) => (name ? `${name} · ${t('site.title')}` : t('site.title'));

// a page's title, and a lead line under it (a tag's Tâi-lô, `isReading`, follows the 台羅 switch);
// `mascot`: the droplet over the title (the homepage, 已經送出)
export const hero = (title, lead, { isReading = false, mascot = false } = {}) =>
  h(
    'header',
    { class: mascot ? 'hero has-mascot' : 'hero' },
    mascot ? droplet({ size: 88, animated: true }) : null,
    h('h1', {}, title),
    lead ? h('p', { class: isReading ? 'tl' : null }, lead) : null,
  );

// The 「‹ 轉去頭頁」 link above a subpage's title: to the homepage, except on the plain lists of words
// (scripts/word-pages.js), which go up one level.
export const backButton = ({ href = '#/', label = t('nav.back') } = {}) => h('a', { class: 'back-link', href }, icon('back'), label);
