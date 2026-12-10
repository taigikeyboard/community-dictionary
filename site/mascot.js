import { svg } from './dom.js';

// The site's mascot, Tsuí-tih (a water droplet: one contribution, many make a sea), drawn inline so it
// can blink and bob (styles.css § mascot). favicon.svg is the same droplet as a file. The geometry
// came from the design canvas's playground (maintainer 2026-12-09): the classic drop, ringed eyes
// set high and a little close, and a 50° V smile with a softened tip. A future variant (another
// body or face, a colour a contributor picks) changes these numbers, not the markup.

const BODY = 'M60 10C74 38 98 62 98 92A38 38 0 0 1 22 92C22 62 46 38 60 10Z';
const EYES = [47.5, 72.5];
const EYE_Y = 84;
const EYE_WHITE = 8.5;
const PUPIL = 7;
const MOUTH = 'M55 97L58.5 101.2Q60 103 61.5 101.2L65 97';
// the drop's own box (x 22–98, y 10–130) with a point of air around it
const VIEW = { x: 20, y: 8, width: 80, height: 124 };

// `size`: the height in px (the width follows the drop's shape). `label`: read aloud; without
// one the drop is decoration. `animated`: it bobs and blinks, unless motion is reduced.
export function droplet({ size = 32, label = null, animated = false, className = '' } = {}) {
  const eyes = (r, fill) => EYES.map((cx) => svg('circle', { cx, cy: EYE_Y, r, fill }));
  return svg(
    'svg',
    {
      class: ['mascot', animated ? 'is-animated' : null, className || null].filter(Boolean).join(' '),
      viewBox: `${VIEW.x} ${VIEW.y} ${VIEW.width} ${VIEW.height}`,
      width: Math.round((size * VIEW.width) / VIEW.height),
      height: size,
      ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' }),
    },
    svg(
      'g',
      { class: 'mascot-body' },
      svg('path', { class: 'mascot-drop', d: BODY }),
      svg('g', { class: 'mascot-eyes' }, eyes(EYE_WHITE, '#fff'), eyes(PUPIL, '#111')),
      svg('path', { class: 'mascot-mouth', d: MOUTH }),
    ),
  );
}
