// The S-style guitar, drawn in code. An original outline, not a copy of any maker's body.
//
//   guitar({ position, size, id })   position 1..5 or null, size 'wide' or 'small'; each
//                                    drawing on a page needs its own id
//
// Returns an SVG string. No external files, no style attributes, no filters.
// Orientation: neck to the right, low E string at the top, so the bridge is on
// the left. Position 1 leans the lever left, toward the bridge; 5 right, toward
// the neck.
//
// Drawing units: 33.7 per inch, so spacing follows a 25.5 inch scale: pickup
// centres 1.6, 3.9 and 6.4 inches from the saddles.

const ON = { 1: ['bridge'], 2: ['bridge', 'middle'], 3: ['middle'], 4: ['middle', 'neck'], 5: ['neck'] };
const NAMES = ['bridge', 'middle', 'neck'];

const BODY = 'M20 270C10 196 34 122 92 76C134 42 190 30 236 44C274 56 296 84 338 91C384 98 416 70 450 42C480 18 526 8 548 28C566 46 554 72 532 88C512 103 508 124 508 148C508 166 514 180 526 189L534 262L474 262C466 286 474 306 496 316C526 330 562 326 592 336C622 347 626 376 600 389C562 408 508 406 466 394C430 384 404 366 368 370C318 376 286 412 232 428C178 442 118 436 78 408C42 382 28 322 20 270Z';
const GUARD = 'M203 172C200 150 212 134 238 130C284 123 328 134 370 139C408 143 438 138 466 128C486 121 498 133 495 152L491 187H448V260H462C451 284 457 307 479 321C506 337 542 336 568 348C588 358 584 377 564 381C530 387 490 381 457 369C421 355 393 338 351 342C308 346 276 370 238 387C208 401 182 408 160 405C147 403 147 390 155 380C172 360 190 346 196 322C202 303 203 286 203 262Z';
const PICKUPS = {
  bridge: { x: 258.5, y: 218, tilt: 9.5 },
  middle: { x: 335.5, y: 219.5, tilt: 0 },
  neck: { x: 416.5, y: 221, tilt: 0 },
};
const SCREWS = [[219, 148], [352, 151], [481, 142], [446, 270], [564, 365], [430, 343], [164, 392], [211, 276], [334, 329]];
const KNOBS = [[244, 291, 24], [215, 341, -8], [175, 386, -34]];
// Saddle and neck-end height of each string, low E first.
const STRINGS = [184, 198, 212, 226, 240, 254].map((y, i) => [y, 203.5 + i * 9.3, [2.3, 2, 1.7, 1.4, 1.15, 1][i]]);
const FRETS = Array.from({ length: 16 }, (_, i) => 21 - i).map((n) => [n, 205 + 859 / 2 ** (n / 12)]);

const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
function mix(stops, t) {
  const i = Math.max(1, stops.findIndex(([at]) => t <= at));
  const [a, from] = stops[i - 1], [b, to] = stops[i];
  const f = (t - a) / (b - a), [p, q] = [hex(from), hex(to)];
  return `#${p.map((v, k) => Math.round(v + (q[k] - v) * f).toString(16).padStart(2, '0')).join('')}`;
}
// Centre to edge, as sprayed: amber, orange, red, deep red, near black.
const BURST = [[0, '#d88b2b'], [.12, '#d28026'], [.3, '#b9521a'], [.48, '#852613'], [.66, '#481510'], [.84, '#23110e'], [1, '#1b100e']];

const screw = (x, y, turn = 0) => `<g transform="translate(${x} ${y}) rotate(${turn})"><circle r="4.4" fill="#5d584c"/><circle r="3.5" cy="-.4" fill="#c9c4b6"/><path d="M-2.2 0H2.2M0-2.2V2.2" stroke="#3b372f" stroke-width="1.1"/></g>`;

function pickup(name, lit, dim, id, small) {
  const { x, y, tilt } = PICKUPS[name];
  const cover = lit ? `url(#${id}lit)` : `url(#${id}cover)`;
  const poles = [-34.5, -20.7, -6.9, 6.9, 20.7, 34.5].map((p) => small
    ? `<circle cy="${p}" r="4" fill="${lit ? '#7a4b17' : '#5c5748'}"/>`
    : `<circle cy="${p}" r="4.5" fill="${lit ? '#8a5a20' : '#6d6756'}"/><circle cy="${p}" r="3.6" fill="url(#${id}pole)"/>`).join('');
  return `<g class="guitar-pickup${lit ? ' is-lit' : ''}" data-pickup-name="${name}" transform="translate(${x} ${y}) rotate(${tilt})">`
    + `<rect x="-11" y="-44" width="26" height="94" rx="12.5" fill="#1a1408" opacity=".34"/>`
    + `<rect x="-12.5" y="-46.5" width="25" height="93" rx="12.5" fill="${cover}" stroke="${lit ? '#a85f12' : '#77705a'}" stroke-width="${lit ? 1.6 : 1.2}"/>`
    + (small ? '' : `<path d="M-9.6 -33V33" stroke="#fffdf0" stroke-width="1.6" stroke-linecap="round" opacity="${lit ? .85 : .4}"/>`)
    + (dim && !lit ? '<rect x="-12.5" y="-46.5" width="25" height="93" rx="12.5" fill="#1d1710" opacity=".3"/>' : '')
    + `${poles}</g>`
    + (small ? '' : screw(x + (tilt ? 9.5 : .5), y - 54, 20) + screw(x - (tilt ? 9.5 : .5), y + 54, 65));
}

function lamp(name, id) {
  const { x, y, tilt } = PICKUPS[name];
  return `<ellipse cx="${x}" cy="${y}" rx="46" ry="86" transform="rotate(${tilt} ${x} ${y})" fill="url(#${id}lamp)"/>`;
}

function bridge(id, small) {
  const saddles = STRINGS.map(([y]) => `<rect x="180" y="${y - 6}" width="27" height="12" rx="1.6" fill="url(#${id}steel)" stroke="#3f3d39" stroke-width=".9"/>`
    + (small ? '' : `<path d="M172 ${y}H181" stroke="#76726a" stroke-width="2.2"/><circle cx="200" cy="${y - 3.2}" r="1.3" fill="#33312e"/><circle cx="200" cy="${y + 3.2}" r="1.3" fill="#33312e"/>`)).join('');
  return `<rect x="168" y="172" width="54" height="99" rx="4" fill="#120b06" opacity=".45"/>`
    + `<rect x="165" y="169" width="54" height="99" rx="3.5" fill="url(#${id}chrome)" stroke="#45423d" stroke-width="1"/>`
    + `<path d="M170.5 171V266" stroke="#f4f1e8" stroke-width="2" opacity=".75"/>${saddles}`
    + (small ? '' : STRINGS.map(([y]) => `<circle cx="213.5" cy="${y}" r="2.7" fill="#dedad0" stroke="#55524b" stroke-width=".8"/>`).join(''));
}

function neck(id, small) {
  const top = (x) => 186.5 + (x - 446) * .026, low = (x) => 259.5 - (x - 446) * .008;
  const frets = FRETS.filter(([n]) => !small || n % 2).map(([, x]) => `M${x.toFixed(1)} ${(top(x) + 1).toFixed(1)}V${(low(x) - 1).toFixed(1)}`).join('');
  const dots = FRETS.filter(([n]) => [15, 17, 19, 21].includes(n)).map(([n, x]) => `<circle cx="${((x + 205 + 859 / 2 ** ((n - 1) / 12)) / 2).toFixed(1)}" cy="222.5" r="4.2"/>`).join('');
  const twelve = (205 + 859 / 2 ** 1 + 205 + 859 / 2 ** (11 / 12)) / 2;
  return `<path d="M450 192H820V270H456Z" fill="#0c0705" opacity=".5"/>`
    + `<path d="M455 186.5L820 196V257L455 259.5Q446 259 446 250V196Q446 187 455 186.5Z" fill="url(#${id}maple)" stroke="#5e3b18" stroke-width="1"/>`
    + `<path d="M455 188L820 197.5" stroke="#f8dca4" stroke-width="1.4" opacity=".6"/>`
    + `<path d="${frets}" stroke="#4e3a22" stroke-width="3.4" opacity=".55"/><path d="${frets}" stroke="#e6e0d0" stroke-width="1.7"/>`
    + `<g fill="#2a211a">${dots}<circle cx="${twelve.toFixed(1)}" cy="209" r="4.2"/><circle cx="${twelve.toFixed(1)}" cy="236" r="4.2"/></g>`;
}

function knob([x, y, turn], id, small) {
  const ticks = small ? '' : `<path d="${Array.from({ length: 10 }, (_, i) => { const a = (i * 30 - 135) * Math.PI / 180; return `M${(14.2 * Math.cos(a)).toFixed(1)} ${(14.2 * Math.sin(a)).toFixed(1)}L${(16 * Math.cos(a)).toFixed(1)} ${(16 * Math.sin(a)).toFixed(1)}`; }).join('')}" stroke="#5b5038" stroke-width="1.3"/>`;
  return `<g transform="translate(${x} ${y})"><ellipse cx="3" cy="4" rx="18.5" ry="18" fill="#1a1408" opacity=".36"/>`
    + `<g transform="rotate(${turn})"><circle r="17.5" fill="url(#${id}skirt)" stroke="#867c62" stroke-width="1"/>${ticks}</g>`
    + `<circle r="11.8" fill="#93886b"/><circle r="11.2" cy="-.8" fill="url(#${id}cap)"/></g>`;
}

const SLOT = { x1: 261, y1: 362, x2: 293, y2: 330 };
function lever(position, id, small) {
  const t = ((position ?? 3) - 3) / 2, cx = 277, cy = 346;
  // The tip stands above the slot, so it travels a little further than the slot is long.
  const x = cx + t * 19, y = cy - t * 19, k = small ? 1.35 : 1.12;
  const blade = `M${cx + t * 9} ${cy - t * 9}L${x} ${y}`;
  return (small ? '' : screw(SLOT.x1 - 8, SLOT.y1 + 8, 10) + screw(SLOT.x2 + 9, SLOT.y2 - 9, 50))
    + `<path d="M${SLOT.x1} ${SLOT.y1}L${SLOT.x2} ${SLOT.y2}" stroke="#15120d" stroke-width="5" stroke-linecap="round"/>`
    + `<path d="${blade}" stroke="#a9a498" stroke-width="3.4"/>`
    + `<g class="guitar-lever" transform="translate(${x} ${y}) rotate(-45) scale(${k})">`
    + `<rect x="-9" y="-4" width="22" height="13" rx="6.5" fill="#1a1408" opacity=".4"/>`
    + `<rect x="-11" y="-6.5" width="22" height="13" rx="6" fill="url(#${id}tip)" stroke="#6f5a2c" stroke-width="1"/>`
    + `<path d="M-6.5 -3.2H6.5" stroke="#fffdf2" stroke-width="1.8" stroke-linecap="round" opacity=".8"/></g>`;
}

function jack(id, small) {
  if (small) return '';
  return `<g transform="translate(124 343) rotate(-57)"><path d="M-50 3C-34 -19 -14 -22 4 -22C28 -22 44 -12 51 3C44 18 28 24 4 24C-14 24 -34 23 -50 3Z" fill="#0d0705" opacity=".55"/>`
    + `<path d="M-52 0C-36 -21 -16 -23 3 -23C27 -23 43 -14 50 0C43 14 27 23 3 23C-16 23 -36 21 -52 0Z" fill="url(#${id}chrome)" stroke="#3f3c37" stroke-width="1"/>`
    + `<rect x="-29" y="-13.5" width="59" height="27" rx="13.5" fill="url(#${id}well)" stroke="#6b675e" stroke-width="1"/>`
    + `<circle cx="8" r="8.5" fill="#b9b3a4"/><circle cx="8" r="5.4" fill="#0b0908"/>${screw(-41, 0, 15)}${screw(40, 0, 70)}</g>`;
}

export function guitar({ position = null, size = 'wide', id = 'guitar-' } = {}) {
  const small = size === 'small';
  const at = ON[position] ? position : null, lit = ON[at] ?? [], dim = lit.length > 0;
  const steps = small ? 12 : 30, reach = 172;
  const burst = Array.from({ length: steps }, (_, i) => `<use href="#${id}body" stroke="${mix(BURST, (i + 1) / steps)}" stroke-width="${(reach * (1 - i / steps)).toFixed(1)}"/>`).join('');
  const grain = small ? '' : `<g clip-path="url(#${id}clip)" stroke="#5a2608" stroke-width="1" opacity=".2"><path d="M40 92C100 84 150 90 210 96S330 116 380 112M40 122C90 116 140 124 200 121M40 151C90 148 130 152 200 149M40 176C80 173 120 180 165 176M40 203C80 199 130 206 165 202M40 231C90 226 120 234 165 230M40 258C90 254 130 262 165 257M60 287C110 282 150 291 200 285M150 312L198 308"/></g>`;
  const strings = STRINGS.map(([a, b, w]) => `M206 ${a}L820 ${b}`);
  return `<svg class="guitar guitar-${small ? 'small' : 'wide'}" viewBox="${small ? '132 98 432 324' : '0 2 792 438'}" preserveAspectRatio="xMidYMid slice" fill="none" stroke="none" aria-hidden="true" focusable="false">
<defs><path id="${id}body" d="${BODY}"/><path id="${id}guard" d="${GUARD}"/>
<clipPath id="${id}clip"><use href="#${id}body"/></clipPath><clipPath id="${id}gclip"><use href="#${id}guard"/></clipPath>
<radialGradient id="${id}glow" gradientUnits="userSpaceOnUse" cx="170" cy="190" r="190"><stop stop-color="#ffd077" stop-opacity=".5"/><stop offset="1" stop-color="#ffb44d" stop-opacity="0"/></radialGradient>
<linearGradient id="${id}sheen" x1=".2" y1="0" x2=".6" y2="1"><stop stop-color="#fff0d8" stop-opacity=".15"/><stop offset=".4" stop-color="#fff0d8" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".3"/></linearGradient>
<linearGradient id="${id}rim" x1=".2" y1="0" x2=".5" y2="1"><stop stop-color="#ffe4c0" stop-opacity=".5"/><stop offset=".5" stop-color="#d9b48c" stop-opacity=".2"/><stop offset="1" stop-color="#c9a27c" stop-opacity=".24"/></linearGradient>
${small ? '' : `<linearGradient id="${id}horn" gradientUnits="userSpaceOnUse" x1="512" y1="142" x2="562" y2="70"><stop stop-color="#fff1dc" stop-opacity="0"/><stop offset=".55" stop-color="#fff1dc" stop-opacity=".34"/><stop offset="1" stop-color="#fff1dc" stop-opacity="0"/></linearGradient><linearGradient id="${id}bout" gradientUnits="userSpaceOnUse" x1="30" y1="160" x2="170" y2="22"><stop stop-color="#fff1dc" stop-opacity="0"/><stop offset=".55" stop-color="#fff1dc" stop-opacity=".2"/><stop offset="1" stop-color="#fff1dc" stop-opacity="0"/></linearGradient>`}
<linearGradient id="${id}ply" x1="0" y1="0" x2=".5" y2="1"><stop stop-color="#f0e7c9"/><stop offset="1" stop-color="#cfc19b"/></linearGradient>
<linearGradient id="${id}cover" x1="0" x2="1"><stop stop-color="#efe3bd"/><stop offset=".6" stop-color="#e2d3a6"/><stop offset="1" stop-color="#b8a87b"/></linearGradient>
<linearGradient id="${id}lit" x1="0" x2="1"><stop stop-color="#fff2c8"/><stop offset=".55" stop-color="#ffd98a"/><stop offset="1" stop-color="#eea63e"/></linearGradient>
<radialGradient id="${id}lamp"><stop stop-color="#ffb23e" stop-opacity=".95"/><stop offset=".45" stop-color="#ffa52e" stop-opacity=".5"/><stop offset="1" stop-color="#ff9a1f" stop-opacity="0"/></radialGradient>
<radialGradient id="${id}pole" cx=".35" cy=".3"><stop stop-color="#f3f0e6"/><stop offset="1" stop-color="#8d887b"/></radialGradient>
<linearGradient id="${id}chrome" x1="0" y1="0" x2=".25" y2="1"><stop stop-color="#e9e6de"/><stop offset=".35" stop-color="#a29e95"/><stop offset=".55" stop-color="#d5d1c7"/><stop offset="1" stop-color="#6d6962"/></linearGradient>
<linearGradient id="${id}steel" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#efece4"/><stop offset="1" stop-color="#8b877e"/></linearGradient>
<linearGradient id="${id}well" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#1c1a18"/><stop offset="1" stop-color="#6f6b63"/></linearGradient>
<linearGradient id="${id}maple" gradientUnits="userSpaceOnUse" x1="446" y1="186" x2="800" y2="262"><stop stop-color="#dcaa62"/><stop offset=".5" stop-color="#b9854a"/><stop offset="1" stop-color="#54381f"/></linearGradient>
<radialGradient id="${id}skirt" cx=".38" cy=".3"><stop stop-color="#f1ebd3"/><stop offset="1" stop-color="#beb290"/></radialGradient>
<linearGradient id="${id}cap" x1=".2" y1="0" x2=".7" y2="1"><stop stop-color="#fbf6e2"/><stop offset="1" stop-color="#cdc1a0"/></linearGradient>
<linearGradient id="${id}tip" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff6d8"/><stop offset="1" stop-color="#dcc48a"/></linearGradient></defs>
<use href="#${id}body" fill="${BURST[0][1]}"/><g clip-path="url(#${id}clip)" stroke-linejoin="round">${burst}</g><use href="#${id}body" fill="url(#${id}glow)"/>${grain}
<g clip-path="url(#${id}clip)"><use href="#${id}body" fill="url(#${id}sheen)"/><use href="#${id}body" stroke="url(#${id}rim)" stroke-width="${small ? 8 : 12}" opacity=".25"/><use href="#${id}body" stroke="url(#${id}rim)" stroke-width="3.4"/>${dim ? `<use href="#${id}body" fill="#120a06" opacity=".22"/>` : ''}${small ? '' : `<path d="M516 142C519 112 534 102 550 72" stroke="url(#${id}horn)" stroke-width="6" stroke-linecap="round"/><path d="M40 196C50 140 96 66 196 52" stroke="url(#${id}bout)" stroke-width="8" stroke-linecap="round"/>`}</g>
<use href="#${id}guard" fill="#0c0705" opacity=".5" transform="translate(2 4)"/><use href="#${id}guard" fill="url(#${id}ply)" stroke="#5f5a49" stroke-width="1.6"/>
<g clip-path="url(#${id}gclip)"><use href="#${id}guard" stroke="#fbf8e6" stroke-width="5" opacity=".55"/>${dim ? `${lit.map((n) => lamp(n, id)).join('')}` : ''}</g>
${small ? '' : SCREWS.map(([x, y], i) => screw(x, y, i * 37)).join('')}${bridge(id, small)}${neck(id, small)}${NAMES.map((n) => pickup(n, lit.includes(n), dim, id, small)).join('')}
<path d="${strings.join('')}" stroke="#1a140c" stroke-width="1.6" opacity=".3" transform="translate(0 3.5)"/>${strings.map((d, i) => `<path d="${d}" stroke="${i < 3 ? '#cfc4ab' : '#e6e3da'}" stroke-width="${small ? 1.5 : STRINGS[i][2]}"/>`).join('')}
${KNOBS.map((k) => knob(k, id, small)).join('')}${lever(at, id, small)}${jack(id, small)}</svg>`;
}
