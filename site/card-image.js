import { h } from './dom.js';

// A word card as a PNG for 複製圖片. A copy of the card without its buttons is laid out by the
// browser at a fixed width (styles.css .card-image), measured, and painted onto a canvas: the
// reader's theme, typeface and reading switches all carry over, and no library or font embedding is
// needed (an SVG foreignObject can load neither the page's fonts nor its stylesheet).

// Image pixels per CSS pixel, so the text stays sharp when enlarged.
const SCALE = 2;

// A text node's laid-out lines: { text, left, top, height } each. Whitespace the layout collapsed has
// no box and is dropped.
function textLines(node) {
  const lines = [];
  // made here, not at load: a browser without it loses this button only, not every module
  const graphemes = new Intl.Segmenter('nan', { granularity: 'grapheme' });
  const range = document.createRange();
  for (const { segment, index } of graphemes.segment(node.data)) {
    range.setStart(node, index);
    range.setEnd(node, index + segment.length);
    const rect = [...range.getClientRects()].findLast(({ width }) => width > 0);
    if (!rect) continue;
    const line = lines.at(-1);
    if (line && Math.abs(line.top - rect.top) < rect.height / 2) line.text += segment;
    else lines.push({ text: segment, left: rect.left, top: rect.top, height: rect.height });
  }
  return lines;
}

function paintText(ctx, node, style) {
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  if (style.letterSpacing !== 'normal') ctx.letterSpacing = style.letterSpacing;
  ctx.fillStyle = style.color;
  for (const { text, left, top, height } of textLines(node)) {
    const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = ctx.measureText(text);
    ctx.fillText(text, left, top + (height - ascent - descent) / 2 + ascent);
  }
}

// Paints `el` and everything in it: backgrounds, the top and left borders (the only ones a card
// draws) and text.
function paint(ctx, el) {
  const style = getComputedStyle(el);
  if (style.display === 'none') return;
  ctx.save();
  ctx.globalAlpha *= Number(style.opacity);
  const { left, top, width, height } = el.getBoundingClientRect();
  ctx.fillStyle = style.backgroundColor;
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, parseFloat(style.borderTopLeftRadius) || 0);
  ctx.fill();
  ctx.fillStyle = style.borderTopColor;
  ctx.fillRect(left, top, width, parseFloat(style.borderTopWidth));
  ctx.fillStyle = style.borderLeftColor;
  ctx.fillRect(left, top, parseFloat(style.borderLeftWidth), height);
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) paintText(ctx, child, style);
    else if (child.nodeType === Node.ELEMENT_NODE) paint(ctx, child);
  }
  ctx.restore();
}

// Resolves to `card` (a .word-card) as a PNG blob. `title`, its word, leads the image where the card
// itself leaves it to the page's heading. The copy is added, measured and removed within one task,
// so it is never drawn on the page.
export function cardImage(card, title) {
  const copy = card.cloneNode(true);
  copy.classList.add('card-image');
  if (!copy.querySelector('.card-hanji')) copy.prepend(h('p', { class: 'card-hanji' }, title));
  // a tag's # is drawn by CSS, which has no text node to measure
  for (const tag of copy.querySelectorAll('.tag')) tag.prepend(h('span', { class: 'tag-mark' }, '#'));
  const canvas = h('canvas');
  document.body.append(copy);
  try {
    const { left, top, width, height } = copy.getBoundingClientRect();
    canvas.width = Math.ceil(width * SCALE);
    canvas.height = Math.ceil(height * SCALE);
    const ctx = canvas.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.translate(-left, -top);
    paint(ctx, copy);
  } finally {
    copy.remove();
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('card-image: the canvas gave no PNG'))), 'image/png'));
}
