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

const FILES = {
  'app/res/drawable/ic_background.xml': drawable('The launcher icon’s back layer: a cream pickguard.', 108, background),
  'app/res/drawable/ic_foreground.xml': drawable('A five-way pickup switch. Inside the 66 dp safe zone.', 108, foreground),
  'app/res/drawable/ic_monochrome.xml': drawable('The switch in one colour, for themed icons.', 108, themed),
  'app/res/drawable/ic_notification.xml': drawable('The switch in one colour, for the status bar.', 24, small),
  'docs/logo/icon.svg': file('0 0 108 108', svg([...background, ...foreground], 'icon-')),
  // What a launcher shows of the icon (72 of 108 dp), with round corners, for the README.
  'docs/logo/rounded.svg': file('18 18 72 72', `<defs><clipPath id="round"><rect x="18" y="18" width="72" height="72" rx="16"/></clipPath></defs><g clip-path="url(#round)">${svg([...background, ...foreground], 'round-')}</g>`),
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
