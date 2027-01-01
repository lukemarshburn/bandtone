// BandTone line icons. Paths from Lucide 1.98.0 (https://lucide.dev), ISC licence:
// see LUCIDE-LICENSE.txt. One size (24), one stroke (1.5), text colour.
//
//   icon('songs')              decorative, sits beside a label
//   icon('favourite', true)    filled, for a favourite that is set

const PATHS = {
  songs: '<path d="M21 16V3a1 1 0 0 0-1.28-.96l-10 2.917a1 1 0 0 0-.72.96V19"/><circle cx="18" cy="16" r="3"/><circle cx="6" cy="19" r="3"/>', // music
  setlists: '<path d="M16 5H3"/><path d="M11 12H3"/><path d="M11 19H3"/><path d="M21 16V5"/><circle cx="18" cy="16" r="3"/>', // list-music
  presets: '<path d="M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z"/>', // bookmark
  sound: '<path d="M10 8h4"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M17 16h4"/><path d="M19 12V3"/><path d="M19 21v-5"/><path d="M3 14h4"/><path d="M5 10V3"/><path d="M5 21v-7"/>', // sliders-vertical
  volume: '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>', // volume-2
  practice: '<path d="M12 11.4V9.1"/><path d="m12 17 6.59-6.59"/><path d="m15.05 5.7-.218-.691a3 3 0 0 0-5.663 0L4.418 19.695A1 1 0 0 0 5.37 21h13.253a1 1 0 0 0 .951-1.31L18.45 16.2"/><circle cx="20" cy="9" r="2"/>', // metronome
  tuner: '<path d="M8 3v6a4 4 0 0 0 8 0V3"/><path d="M12 13v8"/>', // a tuning fork, not from Lucide
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>', // search
  favourite: '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/>', // heart
  menu: '<path d="M4 5h16"/><path d="M4 12h16"/><path d="M4 19h16"/>', // menu
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', // x
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>', // arrow-left
  next: '<path d="m9 18 6-6-6-6"/>', // chevron-right
  previous: '<path d="m15 18-6-6 6-6"/>', // chevron-left
  up: '<path d="m18 15-6-6-6 6"/>', // chevron-up
  down: '<path d="m6 9 6 6 6-6"/>', // chevron-down
  add: '<path d="M5 12h14"/><path d="M12 5v14"/>', // plus
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/>', // share-2
  link: '<path d="M21 11V9a2 2 0 0 0-2-2h-4\"/><path d="M14 7h-7a4 4 0 0 0-4 4v2\"/><path d="M7 15v5\"/><path d="m21 21-4.34-4.34\"/><circle cx="11" cy="11" r="8"/>', // a link: arrow-outgoing (Lucide), custom for clarity
  check: '<path d="M20 6 9 17l-5-5"/>', // check
  warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>', // triangle-alert
};

export const ICONS = Object.keys(PATHS);

export function icon(name, filled = false) {
  if (!PATHS[name]) throw new Error(`No icon called ${name}`);
  return `<svg class="icon" viewBox="0 0 24 24" width="24" height="24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;
}
