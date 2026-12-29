import { svg } from './dom.js';

// Line icons (24×24, 1.5 stroke, round caps) built as SVG elements — no HTML parsing.

const PATHS = {
  // a rounded speaker with two sound waves, the outer one wider
  audio: [
    'M10.5 5.75 6.6 9H4.75A1.25 1.25 0 0 0 3.5 10.25v3.5A1.25 1.25 0 0 0 4.75 15H6.6l3.9 3.25a.75.75 0 0 0 1.25-.58V6.33a.75.75 0 0 0-1.25-.58z',
    'M15 9.25a4 4 0 0 1 0 5.5',
    'M17.75 6.5a8 8 0 0 1 0 11',
  ],
  back: ['M15 5l-7 7 7 7'],
  check: ['M5.5 12.5l4 4 9-9.5'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  copy: [
    'M10.75 8.5h6.5a2.25 2.25 0 0 1 2.25 2.25v6.5a2.25 2.25 0 0 1-2.25 2.25h-6.5a2.25 2.25 0 0 1-2.25-2.25v-6.5a2.25 2.25 0 0 1 2.25-2.25z',
    'M15.5 5.5v-.25A1.75 1.75 0 0 0 13.75 3.5h-7.5A1.75 1.75 0 0 0 4.5 5.25v7.5a1.75 1.75 0 0 0 1.75 1.75h.25',
  ],
  // a pencil
  edit: ['M4.5 19.5h3.75L18.4 9.35a2.65 2.65 0 0 0-3.75-3.75L4.5 15.75v3.75z', 'M13.5 6.75l3.75 3.75'],
  // a flag on its pole
  flag: ['M6 20.5V4', 'M6 4.5h11l-2.5 4 2.5 4H6'],
  // a microphone on its stand
  mic: ['M12 3.5a2.75 2.75 0 0 0-2.75 2.75v5.5a2.75 2.75 0 0 0 5.5 0v-5.5A2.75 2.75 0 0 0 12 3.5z', 'M6.5 11.25a5.5 5.5 0 0 0 11 0', 'M12 16.75v3.75', 'M9 20.5h6'],
  // a picture: a frame with a sun and a hill
  image: [
    'M6.25 4.5h11.5a1.75 1.75 0 0 1 1.75 1.75v11.5a1.75 1.75 0 0 1-1.75 1.75H6.25a1.75 1.75 0 0 1-1.75-1.75V6.25A1.75 1.75 0 0 1 6.25 4.5z',
    'M9 7.75a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5z',
    'M4.75 17.25l4-3.75 2.5 2.25 4-4.25 4.25 4.25',
  ],
  minus: ['M5 12h14'],
  // a chevron pointing right: opens what sits under its neighbour
  more: ['M9.5 6l6 6-6 6'],
  plus: ['M12 5v14', 'M5 12h14'],
  search: ['M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z', 'M15.5 15.5 20 20'],
  share: [
    'M12 14.5V3.5',
    'M8 7.25 12 3.25l4 4',
    'M8.5 10H6.75A1.75 1.75 0 0 0 5 11.75v7A1.75 1.75 0 0 0 6.75 20.5h10.5A1.75 1.75 0 0 0 19 18.75v-7A1.75 1.75 0 0 0 17.25 10H15.5',
  ],
};

// The GitHub mark, filled (Font Awesome Free 7.3.1, CC BY 4.0, Copyright Fonticons, Inc.; the
// sidebar's link uses the same path).
const GITHUB_MARK = 'M216.5 362.5c-66-8-112.5-55.5-112.5-117 0-25 9-52 24-70-6.5-16.5-5.5-51.5 2-66 20-2.5 47 8 63 22.5 19-6 39-9 63.5-9s44.5 3 62.5 8.5c15.5-14 43-24.5 63-22 7 13.5 8 48.5 1.5 65.5 16 19 24.5 44.5 24.5 70.5 0 61.5-46.5 108-113.5 116.5 17 11 28.5 35 28.5 62.5l0 52C323 491.5 335.5 500 350.5 494 441 459.5 512 369 512 257 512 115.5 397 0 255.5 0S0 115.5 0 257c0 111 70.5 203 165.5 237.5 13.5 5 26.5-4 26.5-17.5l0-40c-7 3-16 5-24 5-33 0-52.5-18-66.5-51.5-5.5-13.5-11.5-21.5-23-23-6-.5-8-3-8-6 0-6 10-10.5 20-10.5 14.5 0 27 9 40 27.5 10 14.5 20.5 21 33 21s20.5-4.5 32-16c8.5-8.5 15-16 21-21z';
export const githubIcon = () => svg('svg', { viewBox: '0 0 512 512', class: 'icon icon-brand', 'aria-hidden': 'true' }, svg('path', { d: GITHUB_MARK }));

export const icon = (name, className = 'icon') =>
  svg('svg', { viewBox: '0 0 24 24', class: className, 'aria-hidden': 'true' }, PATHS[name].map((d) => svg('path', { d })));
