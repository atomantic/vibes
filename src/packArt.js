// The equipment plate and pickup ticker share miniature schematics. The
// swatch is supplied by the same material / frame the player is inspecting.
const MATERIALS = {
  ferrite: `
    <path d="M4 40 9 21 25 9 43 13 58 34 44 52 21 55Z"/>
    <path class="shine" d="M9 21 25 9 43 13 29 24Z"/>
    <path class="shade" d="m4 40 18-6 7-10 14-11 15 21-14 18-23 3Z"/>
    <path class="edge" d="m4 40 18-6 21 5 15-5M22 34 9 21l20 3-7 10-1 21m8-31 14 15 1 13"/>
    <path d="m31 30 9 3 4-12Z" stroke="none"/>`,
  quartz: `
    <g transform="translate(23,13) rotate(26,12,28) scale(.78)"><path d="M5 52V16L19 2l9 17v30L15 60Z"/><path class="shade" d="m19 2 9 17v30L15 60V18Z"/></g>
    <path d="M16 52 9 23 20 4l15 13 5 29-9 13Z"/>
    <path class="shine" d="M9 23 20 4l4 22Z"/>
    <path class="shade" d="M31 59 24 26 20 4l15 13 5 29Z"/>
    <path class="edge" d="m9 23 15 3 11-9M20 4l4 22 7 33"/>`,
  beryl: `
    <path d="M32 3 53 22 48 43 32 60 16 43 11 22Z"/>
    <path class="shine" d="M11 22 32 3l-8 30Z"/>
    <path class="shade" d="m24 33 16-1 13-10-5 21-16 17-16-17Z"/>
    <path class="edge" d="m11 22 13 11 16-1 13-10M32 3l-8 30 8 27 8-28-8-29"/>`,
  sungold: `
    <path d="m5 37 24-18 23 5 6 14-28 17-24-6Z"/>
    <path class="shade" d="m5 37 24 5 23-18 6 14-28 17-24-6Z"/>
    <path class="edge" d="m5 37 24 5 23-18M29 42l1 13"/>
    <path d="M11 26 33 10l18 4 4 11-23 16-20-4Z"/>
    <path class="shine" d="M11 26 33 10l18 4-21 16Z"/>
    <path class="shade" d="M30 30 51 14l4 11-23 16Z"/>
    <path class="edge" d="m11 26 19 4 2 11"/>`,
  core: `
    <path d="m17 8 30 0 13 24-13 24H17L4 32Z"/>
    <path class="shade" d="m17 56-13-24 20 4 8 16 9-18 19-2-13 24Z"/>
    <path class="edge" d="m17 8 8 14m22-14-8 14M4 32h14m42 0H46M17 56l8-14m22 14-8-14"/>
    <circle cx="32" cy="32" r="17" fill="#24233a"/>
    <circle cx="32" cy="32" r="11"/>
    <circle cx="30" cy="29" r="4" fill="white" stroke="none"/>`,
  cell: `
    <rect x="13" y="10" width="38" height="45" rx="11"/>
    <path class="shade" d="M32 10h9a10 10 0 0 1 10 10v25a10 10 0 0 1-10 10h-9Z"/>
    <path d="M20 5h24v9H20zM20 50h24v9H20Z" fill="#e9ecfa"/>
    <path d="M21 28h7v-7h8v7h7v8h-7v7h-8v-7h-7Z" fill="#171c31" stroke="none"/>`,
  patch: `
    <path d="m8 19 24-13 24 13v25L32 58 8 44Z"/>
    <path class="shade" d="M8 19 32 32l24-13v25L32 58 8 44Z"/>
    <path class="edge" d="M8 19 32 32l24-13M32 58V32M8 31l24 13 24-13"/>
    <path d="m32 12 12 7-12 7-12-7Z" fill="#242239"/>`,
};

export function itemArt(id) {
  return `<svg class="kit-item" aria-hidden="true" viewBox="0 0 64 64" fill="currentColor" stroke="#161327" stroke-width="2" stroke-linejoin="round">${MATERIALS[id]}</svg>`;
}

// Receiver, guard and grip stay with the suit. The attachments ahead of
// that mount change silhouette as well as colour between the five frames.
const BARRELS = {
  rook: `<path d="M90 39h98v16H90Z" fill="#515374"/>
    <path d="M108 34h14v26h-14zm23 0h14v26h-14zm23 0h14v26h-14z"/>
    <path d="m179 33 18 4v21l-18 3ZM34 32V20h27v12h-8v-6H42v6Z" fill="#eee9fb"/>`,
  finch: `<path d="M83 32h83v29H83Z" fill="#6d6f88"/>
    <path d="M97 50h46l-4 17H95Z"/>
    <path d="M152 29h24v16h-24zm0 18h24v16h-24z" fill="#f4efeb"/>
    <path class="edge" d="m107 54-2 8m12-8-2 8m12-8-2 8M89 45h60"/>`,
  ibis: `<path d="M82 34h125v9H82zm0 16h125v9H82Z" fill="#efedfa"/>
    <path d="m89 33 64-6-12 15-44 3-9 16Zm106 1h6v25h-6Z"/>
    <path d="M42 34V13h42v11H70v10ZM29 11h13v15H29ZM80 8h15v21H80Z" fill="#b8bdde"/>`,
  shrike: `<path d="M94 33h77v11H94zm0 16h77v11H94Z" fill="#f4efeb"/>
    <path d="M161 29h20v16h-20zm0 18h20v16h-20Zm-99-9L50 13l31 16-6-16 31 18 32 2-13 28H92Z"/>
    <circle cx="102" cy="61" r="19" fill="#cdcdde"/><circle cx="102" cy="61" r="12"/><circle cx="102" cy="61" r="5" fill="#31334e"/>`,
  afterglow: `<path d="M81 39h112v14H81Z" fill="#eee9fb"/>
    <path d="m147 46-36-33 43 10 19-17-10 34v12l10 34-19-17-43 10Z"/>
    <circle cx="141" cy="46" r="31" fill="#efecff"/>
    <circle cx="141" cy="46" r="24" fill="#25233a"/>
    <path d="m141 18 6 22 24 6-24 6-6 22-6-22-24-6 24-6Z" stroke="none"/>`,
  kestrel: `<path d="M84 36h86v18H84Z" fill="#e9f6ff"/>
    <path d="M96 28h54l12 8H90zm8 26h42l-6 18h-28Z"/>
    <path d="M170 38h22v14h-22Z" fill="#7ce8ff"/>
    <path class="edge" d="M112 36v18m16-18v18m16-18v18"/>`,
  helion: `<path d="M82 31h108v30H82Z" fill="#5b4352"/>
    <circle cx="112" cy="64" r="18" fill="#463b54"/><circle cx="112" cy="64" r="9"/>
    <path d="M138 28h14v36h-14zm22 0h14v36h-14zm28 1h18v34h-18Z"/>`,
  vortex: `<path d="M82 38h88v16H82Z" fill="#efe9fb"/>
    <path d="M112 24h58l14 14h-72zm0 44h58l14-14h-72Z"/>
    <circle cx="176" cy="46" r="22" fill="none" stroke="#c47dff" stroke-width="5"/>
    <circle cx="176" cy="46" r="9"/>`,
};

export function frameArt(id) {
  return `<svg class="kit-frame" aria-hidden="true" viewBox="0 0 216 92" fill="currentColor" stroke="#131226" stroke-width="3" stroke-linejoin="round">
    <path d="M12 32h48v24H29l-7 9H8Z" fill="#979bbd"/>
    <path d="M47 48h39v24H47Z" fill="none"/>
    <path d="m50 48-12 34h19l14-34Z" fill="#cccce1"/>
    <path class="edge" d="M46 71h12m-15 5h12"/>
    ${BARRELS[id]}
    <path d="M29 38 41 29h53l13 18-9 14H61l-6-6H29Z" fill="#f5efe6"/>
    <path d="M29 38 41 29h53l9 12H55l-12 9H29Z"/>
    <circle cx="62" cy="48" r="8" fill="#34344e"/>
    <circle cx="62" cy="48" r="4" stroke="none"/>
    <path class="edge" d="m81 46-4 9m12-9-4 9m12-9-4 9M16 39h8m-9 6h8"/>
  </svg>`;
}
