// Draws the logo, a five-way pickup switch, once and writes every version of it:
// the launcher icon and one-colour icons (Android vector drawables), the mark in
// the app (logo.js) and the same pictures as SVG. Original artwork.
//
//   node tools/make_logo.mjs           write the files
//   node tools/make_logo.mjs --check   fail if a file is out of date
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const n = (v) => String(Math.round(v * 1000) / 1000);

// ---- Geometry. Paths are lists of [command, ...points] with absolute points. ----

const TIP = [['M', [-10.5, -31]], ['L', [-6.8, -52.5]], ['Q', [-6, -57], [-1.5, -57]], ['L', [1.5, -57]], ['Q', [6, -57], [6.8, -52.5]], ['L', [10.5, -31]],
  ['Q', [11.5, -23.5], [4.5, -23.5]], ['L', [-4.5, -23.5]], ['Q', [-11.5, -23.5], [-10.5, -31]], ['Z']];
const box = (x, y, w, h) => [['M', [x, y]], ['L', [x + w, y]], ['L', [x + w, y + h]], ['L', [x, y + h]], ['Z']];
/** A bar with round ends. 'A' holds the radius and the end point; every arc is a clockwise half circle. */
const pill = (x, y, w, h) => [['M', [x + h / 2, y]], ['L', [x + w - h / 2, y]], ['A', h / 2, [x + w - h / 2, y + h]], ['L', [x + h / 2, y + h]], ['A', h / 2, [x + h / 2, y]], ['Z']];

/** Move, turn and scale evenly, which keeps straight gradients and round ends exact. */
function place({ x = 0, y = 0, turn = 0, scale = 1 }) {
  const a = (turn * Math.PI) / 180, c = Math.cos(a) * scale, s = Math.sin(a) * scale;
  const move = ([px, py]) => [x + px * c - py * s, y + px * s + py * c];
  move.scale = scale;
  return move;
}
const after = (outer, inner) => Object.assign((p) => outer(inner(p)), { scale: outer.scale * inner.scale });
const draw = (path, move) => path.map(([command, ...points]) => command
  + points.map((p) => (Array.isArray(p) ? move(p).map(n).join(',') : `${n(p * move.scale)},${n(p * move.scale)} 0 0 1`)).join(' ')).join(' ');

/** The tip's outline, grown evenly on all sides: the soft edge of its shadow. */
function grownTip(by) {
  const points = [];
  let from;
  for (const [command, a, b] of TIP) {
    if (command === 'Q') for (let i = 1; i <= 8; i++) { const t = i / 8; points.push([0, 1].map((k) => (1 - t) ** 2 * from[k] + 2 * t * (1 - t) * a[k] + t * t * b[k])); }
    else if (command !== 'Z') points.push(a);
    from = b ?? a ?? from;
  }
  points.pop(); // the start again
  const grown = points.flatMap((p, i) => {
    const before = points.at(i - 1), next = points[(i + 1) % points.length];
    return [[before, p], [p, next]].map(([q, r]) => { const dx = r[0] - q[0], dy = r[1] - q[1], l = Math.hypot(dx, dy); return [p[0] + (dy / l) * by, p[1] - (dx / l) * by]; });
  });
  return grown.map((p, i) => [i ? 'L' : 'M', p]).concat([['Z']]);
}

// ---- The picture: a list of { path, fill, clip }, all in final coordinates ----

const shade = (move, x1, y1, x2, y2, ...stops) => ({ from: move([x1, y1]), to: move([x2, y2]), stops: stops.map(([at, color, alpha = 1]) => ({ at, color, alpha })) });

function picture(theme, whole) {
  const icon = theme === 'icon';
  const lever = after(whole, place({ x: 48, y: 80, turn: 28 }));
  const metal = icon ? ['#f4f4f2', '#a9a9ad', '#5e5e64'] : ['#fffaf0', '#dcd6c8', '#8d8a84'];
  const slot = draw(pill(20, 68, 56, 15), whole);
  const aboveEdge = draw(box(0, 0, 108, icon ? 83 : 81.75), whole); // the lever ends at the slot's bottom edge
  const parts = [];
  if (icon) {
    // The shadow leans away from the lever as it rises off the pickguard. It
    // stops inside the slot, so nothing of it shows below.
    const clip = [draw(box(0, 0, 108, 74), whole)];
    const shadow = after(whole, place({ x: 49.5, y: 81, turn: 34.5 }));
    for (let w = 9; w >= 0; w--) parts.push({ path: `${draw(box(-(8.5 + w) / 2, -26, 8.5 + w, 26), shadow)} ${draw(grownTip(w / 2), shadow)}`, fill: { color: '#4a2f10', alpha: 0.035 }, clip });
    parts.push({ path: draw(pill(20, 69.6, 56, 15), whole), fill: { color: '#fffdf6', alpha: 1 } });
    parts.push({ path: draw(pill(19.4, 67, 57.2, 15.6), whole), fill: { color: '#a8977a', alpha: 1 } });
  } else parts.push({ path: draw(pill(18.7, 66.7, 58.6, 17.6), whole), fill: shade(whole, 0, 67, 0, 84, [0, '#4c4c52'], [1, '#a5a5ab']) });
  parts.push({ path: slot, fill: shade(whole, 0, 68, 0, 83, [0, '#000000'], [0.55, '#121214'], [1, '#2b2b2f']) });
  parts.push({ path: draw(box(-4.25, -26, 8.5, 42), lever), fill: shade(lever, -4.25, 0, 4.25, 0, [0, metal[1]], [0.28, metal[0]], [0.6, metal[1]], [1, metal[2]]), clip: [aboveEdge] });
  parts.push({ path: draw(box(-4.25, -24, 8.5, 9), lever), fill: shade(lever, 0, -24, 0, -15, [0, '#000000', 0.5], [1, '#000000', 0]) });
  parts.push({ path: slot, fill: shade(whole, 0, 67, 0, 83, [0, '#000000', 0], [1, '#000000', 0.62]), clip: [aboveEdge] });
  parts.push({ path: draw(TIP, lever), fill: shade(lever, -10.5, 0, 10.5, 0, [0, '#ffd07a'], [0.3, '#f5a93a'], [0.68, '#dd861c'], [1, '#a95a0c']) });
  parts.push({ path: draw(TIP, lever), fill: shade(lever, 0, -57, 0, -23.5, [0, '#fff3d0', 0.55], [0.2, '#fff3d0', 0], [0.8, '#5a2c00', 0], [1, '#5a2c00', 0.4]) });
  parts.push({ path: draw([['M', [-7, -33]], ['L', [-4.1, -51]]], lever), line: { color: '#fff6dc', alpha: 0.75, width: 2 * whole.scale } });
  return parts;
}

// One colour: the slot is an outline that opens where the lever passes, so the two stay apart at 24 px.
function flat(whole, width) {
  const lever = after(whole, place({ x: 48, y: 80, turn: 28 }));
  const [left, right, top, bottom, r] = [21.5, 76.5, 65, 82, 8.5];
  const slot = [['M', [47, top]], ['L', [left + r, top]], ['L', [left + r, top]]];
  const arc = (x1, y1, x2, y2) => `A${n(r * whole.scale)},${n(r * whole.scale)} 0 0 0 ${whole([x2, y2]).map(n).join(',')}`;
  const path = `${draw(slot.slice(0, 2), whole)} ${arc(left + r, top, left + r, bottom)} L${whole([right - r, bottom]).map(n).join(',')} ${arc(right - r, bottom, right - r, top)} L${whole([64.5, top]).map(n).join(',')}`;
  return [{ path, line: { color: '#ffffff', alpha: 1, width } },
    { path: draw([['M', [-3.9, -0.5]], ['L', [-3.9, -20.5]], ['L', [3.9, -20.5]], ['L', [3.9, 1.5]], ['Z']], lever), fill: { color: '#ffffff', alpha: 1 } },
    { path: draw(TIP.map(([c, ...p]) => [c, ...p.map(([x, y]) => [x * 1.08, y])]), lever), fill: { color: '#ffffff', alpha: 1 } }];
}

// ---- Writers ----

const argb = (color, alpha) => `#${Math.round(alpha * 255).toString(16).padStart(2, '0')}${color.slice(1)}`.toUpperCase();

function drawable(note, size, parts) {
  const gradient = ({ from, to, stops }) => `<aapt:attr name="android:fillColor">\n            <gradient android:type="linear" android:startX="${n(from[0])}" android:startY="${n(from[1])}" android:endX="${n(to[0])}" android:endY="${n(to[1])}">\n${stops.map((s) => `                <item android:offset="${s.at}" android:color="${argb(s.color, s.alpha)}" />\n`).join('')}            </gradient>\n        </aapt:attr>`;
  const one = ({ path, fill, line }) => {
    const data = `android:pathData="${path}"`;
    if (line) return `    <path android:strokeColor="${argb(line.color, line.alpha)}" android:strokeWidth="${n(line.width)}" android:strokeLineCap="round" ${data} />`;
    return fill.stops ? `    <path ${data}>\n        ${gradient(fill)}\n    </path>` : `    <path android:fillColor="${argb(fill.color, fill.alpha)}" ${data} />`;
  };
  let body = '';
  for (let i = 0; i < parts.length; i++) {
    const { clip } = parts[i];
    if (!clip) { body += `${one(parts[i])}\n`; continue; }
    body += `    <group>\n${clip.map((c) => `    <clip-path android:pathData="${c}" />\n`).join('')}`;
    while (parts[i]?.clip === clip) body += `${one(parts[i++])}\n`;
    i -= 1;
    body += '    </group>\n';
  }
  return `<?xml version="1.0" encoding="utf-8"?>\n<!-- ${note} Made by tools/make_logo.mjs. -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android"\n    xmlns:aapt="http://schemas.android.com/aapt"\n    android:width="${size}dp" android:height="${size}dp"\n    android:viewportWidth="${size}" android:viewportHeight="${size}">\n${body}</vector>\n`;
}

/** SVG without style attributes. `id` goes in front of every ID, so a page can hold several. */
function svg(parts, id) {
  const defs = [], clips = new Map();
  const body = parts.map(({ path, fill, line, clip }, i) => {
    let paint;
    if (line) paint = `fill="none" stroke="${line.color}" stroke-opacity="${line.alpha}" stroke-width="${n(line.width)}" stroke-linecap="round"`;
    else if (fill.stops) {
      defs.push(`<linearGradient id="${id}g${i}" gradientUnits="userSpaceOnUse" x1="${n(fill.from[0])}" y1="${n(fill.from[1])}" x2="${n(fill.to[0])}" y2="${n(fill.to[1])}">${fill.stops.map((s) => `<stop offset="${s.at}" stop-color="${s.color}"${s.alpha < 1 ? ` stop-opacity="${s.alpha}"` : ''}/>`).join('')}</linearGradient>`);
      paint = `fill="url(#${id}g${i})"`;
    } else paint = `fill="${fill.color}"${fill.alpha < 1 ? ` fill-opacity="${fill.alpha}"` : ''}`;
    const key = clip?.join();
    if (key && !clips.has(key)) { clips.set(key, `${id}c${clips.size}`); defs.push(`<clipPath id="${clips.get(key)}"><path d="${key}"/></clipPath>`); }
    return `<path d="${path}" ${paint}${key ? ` clip-path="url(#${clips.get(key)})"` : ''}/>`;
  }).join('');
  return `${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${body}`;
}

// The icon sits so that the smallest circle around it is in the middle of the
// 108 dp square, and that circle stays inside the 66 dp that every mask shows.
const ICON = place({ x: 11.9, y: 6.7, scale: 0.84 });
const MARK = place({ scale: 1 });
const SMALL = place({ x: -6.3, y: -8.65, scale: 0.372 });
const foreground = picture('icon', ICON);
const background = [{ path: 'M0,0 L108,0 L108,108 L0,108 Z', fill: shade(MARK, 20, 10, 88, 98, [0, '#fbf4e2'], [0.55, '#f0e4c8'], [1, '#dccca8']) }];
const themed = flat(ICON, 3);
const small = flat(SMALL, 1.5);
const MARK_BOX = '17 21 66 66';
const file = (box, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${body}</svg>\n`;

// The README banner: the icon as a launcher shows it, and the name beside it, on
// a dark panel with the sunburst of the guitar. The name is Instrument Sans,
// drawn as outlines, because GitHub loads no fonts for pictures.
const NAME = 'M63.13 37.38V34.31H67.65Q69.27 34.31 70.17 33.3Q71.07 32.28 71.07 30.5Q71.07 28.61 70.11 27.53Q69.15 26.45 67.47 26.45H63.13V23.43H67.25Q68.83 23.43 69.7 22.57Q70.56 21.7 70.56 20.03Q70.56 18.39 69.74 17.54Q68.92 16.69 67.37 16.69H63.13V13.62H68.07Q71.01 13.62 72.81 15.22Q74.61 16.83 74.61 19.59Q74.61 21.33 73.89 22.59Q73.17 23.86 71.95 24.53Q70.73 25.2 69.18 25.2L69.26 24.51Q70.94 24.51 72.27 25.31Q73.61 26.12 74.4 27.56Q75.19 29 75.19 30.93Q75.19 32.87 74.34 34.33Q73.5 35.8 71.98 36.59Q70.46 37.38 68.42 37.38ZM59.96 37.38V13.62H64.05V37.38ZM86.97 37.38Q86.79 36.75 86.71 36Q86.64 35.25 86.64 34.3H86.48V25.67Q86.48 24.43 85.9 23.82Q85.32 23.21 84.16 23.21Q82.98 23.21 82.31 23.81Q81.64 24.42 81.55 25.51H77.88Q78.01 23.17 79.72 21.7Q81.44 20.22 84.38 20.22Q87.31 20.22 88.85 21.67Q90.38 23.12 90.38 25.83V34.3Q90.38 35.04 90.48 35.81Q90.57 36.57 90.79 37.38ZM82.03 37.71Q79.97 37.71 78.71 36.5Q77.45 35.29 77.45 33.23Q77.45 31.18 78.72 29.88Q79.98 28.59 82.55 27.84L87.3 26.37V29.15L83.88 30.11Q82.59 30.51 81.97 31.16Q81.35 31.8 81.35 32.79Q81.35 33.72 81.91 34.21Q82.48 34.7 83.46 34.7Q84.75 34.7 85.62 33.96Q86.48 33.22 86.48 32.12L86.87 34.43Q86.29 36.07 85.04 36.89Q83.79 37.71 82.03 37.71ZM94.09 37.38V20.55H97.93V24.11H98.07V37.38ZM104.02 37.38V26.06Q104.02 24.74 103.41 24.11Q102.8 23.48 101.61 23.48Q100.54 23.48 99.74 23.98Q98.94 24.48 98.5 25.34Q98.07 26.2 98.07 27.31L97.61 23.99Q98.36 22.23 99.78 21.23Q101.2 20.22 103.19 20.22Q105.46 20.22 106.73 21.56Q108 22.9 108 25.19V37.38ZM121.98 37.38V33.83L122.27 33.92Q121.88 35.7 120.46 36.71Q119.04 37.71 117.11 37.71Q115.16 37.71 113.73 36.66Q112.3 35.61 111.53 33.68Q110.76 31.76 110.76 29.11Q110.76 26.39 111.56 24.39Q112.37 22.4 113.84 21.31Q115.3 20.23 117.28 20.23Q119.22 20.23 120.59 21.27Q121.96 22.32 122.28 24.22L121.83 24.28V13.62H125.82V37.38ZM118.42 34.45Q120.08 34.45 121.02 33.05Q121.96 31.65 121.96 28.94Q121.96 26.23 121.01 24.86Q120.06 23.48 118.4 23.48Q116.77 23.48 115.82 24.88Q114.87 26.29 114.87 29.01Q114.87 31.71 115.82 33.08Q116.77 34.45 118.42 34.45ZM134.7 37.38V16.87H128.44V13.62H145.04V16.87H138.79V37.38ZM154.36 37.71Q152.02 37.71 150.27 36.59Q148.51 35.48 147.55 33.49Q146.58 31.5 146.58 28.9Q146.58 26.29 147.55 24.34Q148.52 22.4 150.27 21.31Q152.01 20.22 154.36 20.22Q156.73 20.22 158.47 21.31Q160.22 22.4 161.18 24.34Q162.14 26.29 162.14 28.9Q162.14 31.5 161.17 33.49Q160.21 35.48 158.47 36.59Q156.72 37.71 154.36 37.71ZM154.36 34.52Q155.45 34.52 156.27 33.87Q157.09 33.23 157.56 31.97Q158.02 30.71 158.02 28.88Q158.02 26.17 157.01 24.79Q156 23.41 154.36 23.41Q152.73 23.41 151.71 24.8Q150.7 26.18 150.7 28.88Q150.7 30.71 151.16 31.97Q151.63 33.23 152.45 33.87Q153.28 34.52 154.36 34.52ZM164.94 37.38V20.55H168.78V24.11H168.92V37.38ZM174.87 37.38V26.06Q174.87 24.74 174.26 24.11Q173.65 23.48 172.46 23.48Q171.39 23.48 170.59 23.98Q169.79 24.48 169.36 25.34Q168.92 26.2 168.92 27.31L168.46 23.99Q169.21 22.23 170.63 21.23Q172.05 20.22 174.04 20.22Q176.31 20.22 177.58 21.56Q178.85 22.9 178.85 25.19V37.38ZM189.11 37.71Q186.82 37.71 185.1 36.61Q183.39 35.51 182.44 33.54Q181.5 31.56 181.5 28.94Q181.5 26.29 182.45 24.33Q183.41 22.38 185.15 21.3Q186.88 20.22 189.2 20.22Q191.4 20.22 192.97 21.22Q194.53 22.22 195.38 24.09Q196.23 25.96 196.23 28.6Q196.23 29 196.21 29.36Q196.19 29.72 196.13 30.05H183.97V27.29H193.37L192.47 28.26Q192.47 25.65 191.61 24.43Q190.74 23.21 189.14 23.21Q187.42 23.21 186.46 24.66Q185.5 26.1 185.5 28.97Q185.5 31.83 186.44 33.27Q187.39 34.72 189.19 34.72Q190.37 34.72 191.14 34.1Q191.91 33.49 192.22 32.29H195.89Q195.29 34.75 193.57 36.23Q191.85 37.71 189.11 37.71Z';
function banner() {
  const stops = [[0, '#f2a33c'], [0.3, '#b8501c'], [0.62, '#4f1710'], [1, '#141414']].map(([at, color]) => `<stop offset="${at}" stop-color="${color}"/>`).join('');
  return file('0 0 1200 300', `<title>BandTone</title><defs><radialGradient id="burst" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(1215 150) scale(470 330)">${stops}</radialGradient><clipPath id="round"><rect x="18" y="18" width="72" height="72" rx="16"/></clipPath></defs>`
    + '<rect width="1200" height="300" rx="28" fill="#141414"/><rect width="1200" height="300" rx="28" fill="url(#burst)"/>'
    + `<g transform="translate(64 54) scale(2.6667) translate(-18 -18)"><g clip-path="url(#round)">${svg([...background, ...foreground], 'banner-')}</g></g>`
    + `<path transform="translate(300 150) scale(4.2) translate(-59.96 -25.5)" fill="#f4efe4" d="${NAME}"/>`);
}

const FILES = {
  'app/res/drawable/ic_background.xml': drawable('The launcher icon’s back layer: a cream pickguard.', 108, background),
  'app/res/drawable/ic_foreground.xml': drawable('A five-way pickup switch. Inside the 66 dp safe zone.', 108, foreground),
  'app/res/drawable/ic_monochrome.xml': drawable('The switch in one colour, for themed icons.', 108, themed),
  'app/res/drawable/ic_notification.xml': drawable('The switch in one colour, for the status bar.', 24, small),
  'docs/logo/icon.svg': file('0 0 108 108', svg([...background, ...foreground], 'icon-')),
  'docs/logo/banner.svg': banner(),
  'docs/logo/mark.svg': file(MARK_BOX, svg(picture('mark', MARK), 'mark-')),
  'docs/logo/one-colour.svg': file('0 0 24 24', svg(small, 'flat-')).replaceAll('#ffffff', 'currentColor'),
  'app/assets/www/logo.js': `// Made by tools/make_logo.mjs. Each copy on a page needs its own \`id\`.\nexport const mark = (id) => \`<svg class="brand-mark" viewBox="${MARK_BOX}" aria-hidden="true" focusable="false">${svg(picture('mark', MARK), '${id}-')}</svg>\`;\n`,
};

let old = 0;
for (const [name, text] of Object.entries(FILES)) {
  const path = fileURLToPath(new URL(name, ROOT));
  if (!process.argv.includes('--check')) { writeFileSync(path, text); continue; }
  if (readFileSync(path, 'utf8') !== text) { console.error(`${name} is out of date. Run node tools/make_logo.mjs`); old += 1; }
}
process.exitCode = old ? 1 : 0;
