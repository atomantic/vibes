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

// Side elevations of the castings in frameModels. The common grip, glass
// reserve dial and lance chamber stay put when a different barrel is fitted.
// All colour passes are local to the drawing. Several copies of a frame can
// appear together (rack, inspection plate and the in-world pickup ticker).
const INK = '#171426', STEEL = '#85839d', BONE = '#fff0d1', PLUM = '#413954';
const repeat = (n, paint) => Array.from({ length: n }, (_, i) => paint(i)).join('');
const enamel = (d, color = 'currentColor') => `<path fill="${color}" d="${d}"/>`;
const dark = (d) => `<path fill="#261939" opacity=".43" stroke="none" d="${d}"/>`;
const glint = (d) => `<path fill="#fffaf0" opacity=".85" stroke="none" d="${d}"/>`;
const etch = (d, color = INK) => `<path fill="none" stroke="${color}" stroke-width="1.3" d="${d}"/>`;
const mirrored = (art) => art + `<g transform="translate(0 112) scale(1 -1)">${art}</g>`;
function drum(x, y, r, slots) {
  return `<g transform="translate(${x} ${y}) scale(${r / 30})">
    <circle r="30" fill="${PLUM}"/><circle r="26" fill="${BONE}"/>
    <circle r="22" fill="${STEEL}"/><circle r="14" fill="${INK}"/>
    ${repeat(slots, (i) => `<rect x="-3" y="-24" width="6" height="9" rx="2" transform="rotate(${i * 360 / slots})"/>`)}
    <path d="m-9 0 5-8h8l5 8-5 8h-8Z"/>
    ${dark('M-29 1Q6 25 26-14A30 30 0 0 1-29 1')}
    ${glint('M-6-1 0-6H4L0-2Z')}
  </g>`;
}

const mount = [
  enamel('M26 39h51L58 67H37L20 80H7l4-34Z', STEEL),
  enamel('M7 44h10l-5 37H3Z', PLUM),
  enamel('M19 50h22v9H18Z', INK),
  etch('m17 43-4 29m14-4-10 7M74 74Q73 85 81 86'),
  `<path fill="${STEEL}" fill-rule="evenodd" d="M69 64h45l-6 28-42 3Zm13 9-4 15 25-2 2-13Z"/>`,
  enamel('M54 64h29l-6 18-10 32H40l-3-5Z', PLUM),
  enamel('m41 97 9-26 12 1-12 27Z', STEEL),
  enamel('m39 102 31 1-3 12H37l-3-4Z'),
  dark('M36 109h33l-2 6H37Z'),
  etch('M53 78l18 1m-20 5 18 1m-20 5 18 1m-20 5 18 1'),
].join('');

const receiver = [
  enamel('M31 44 51 32h65l19 12v25l-15 10H86l-8-4H40L28 64Z', PLUM),
  enamel('M33 43 49 31h67l14 10v24l-13 9H62l-9-7H32Z'),
  dark('m31 55 47-5 52 5v10l-13 9H62l-9-7H32Z'),
  glint('m35 45 15-12h62l-15 4H55Z'),
  enamel('M36 49 56 39h48l10 8-8 15-9 5H49L38 62Z', BONE),
  dark('M38 58h65l10-10-7 14-9 5H49Z'),
  enamel('M68 53h35l-4 6H68Z', INK),
  etch('M72 56h26', '#89ffde'),
  enamel('m78 45 4 4m4-4 4 4m4-4 4 4'),
  drum(55, 54, 13, 9),
  enamel('M47 54q3-11 13-7l5 8-8 8-9-3Z', INK),
  enamel('m51 55 4-6 5 6-5 3Z'),
  glint('m51 54 2-5 4 1-1 2Z'),
  etch('M29 60h6m45 6h12m13 1h6m-9 4h10m-47 0h9', BONE),
  repeat(3, (i) => enamel(`M${114 + 8 * i} 46h5l-3 18h-5Z`, PLUM)),
].join('');

const BARRELS = {
  rook: [
    enamel('M104 44h167v23H104Z', STEEL),
    enamel('M130 50h128v8H130Z', INK),
    etch('M137 54h120', BONE),
    enamel('M119 31h74l17 8-8 22-8 12h-54l-14-9Z', BONE),
    dark('m127 47 76 2-4 14-5 10h-54l-12-7Z'),
    enamel('M115 33h70l9 6h-70Z'),
    repeat(5, (i) => enamel(`M${143 + i * 11} 45h7l-9 19h-6Z`, PLUM)),
    enamel('M96 30v-9l10-8h9l-3 15h29v-8l7-4h6l-2 15Z', PLUM),
    enamel('m95 22 12-12h10l-6 13Zm120 14h7v37h-7Zm33 0h27l7 9v21l-8 7h-26Z'),
    enamel('M256 38h20l6 7v21l-7 6h-19Z', BONE),
    dark('M256 55h26v11l-7 6h-19Z'),
    etch('M261 43h12m-12 6h12m-12 6h12M227 46v20m4-21v21'),
  ].join(''),
  finch: [
    enamel('M97 34h134v42H97Z', STEEL),
    mirrored(enamel('M132 33h125v22H132Z', PLUM)
      + enamel('M146 31h63l8 17-69 3Z')
      + glint('m156 35 51-1 4 5h-27Z')
      + enamel('M223 29h25l9 6v18h-34Z', BONE)
      + dark('M223 44h34v9h-34Z')
      + etch('M228 32v15m5-14v14m6-14v14')),
    enamel('M56 32 71 23h68l20 17-9 35h-16l-9-36Z'),
    glint('M73 25h66l7 7-26-3H66Z'),
    enamel('m124 64 68-4 7 9-10 20H127l-9-6Z', PLUM),
    enamel('m131 67 61-3-8 20h-62Z'),
    dark('m125 78 61 1-2 5h-62Z'),
    repeat(5, (i) => etch(`M${138 + i * 10} 69l-5 11`)),
    etch('M151 51h56M155 56h33', BONE),
  ].join(''),
  ibis: [
    enamel('M95 50h192v12H95Z'),
    glint('M155 53h130v3H155Z'),
    mirrored(enamel('M119 39h178v10H119Z', BONE)
      + enamel('m137 33 72-9-16 17-41 5-9 10-25-11Z')
      + dark('m154 40 50-12-11 13-40 5-9 10-25-11Z')
      + etch('M211 44h48m7 0h9')),
    enamel('M267 35h12v42h-12ZM71 34l7-15h43l3 15Z', STEEL),
    enamel('M52 13h98v14H52Z', PLUM),
    enamel('M42 10h21v20H42Zm79 3 19-9h25v29h-24l-20-7Z', BONE),
    enamel('M86 5h12v25H86Zm65 0h8v27h-8Z'),
    etch('M51 13v13m5-13v13m47-10h15m-15 5h15'),
  ].join(''),
  kestrel: [
    enamel('M124 38h118v33H124Z', STEEL),
    enamel('m78 29 11-16 50 16 45-9 19 15-16 11H99Z', BONE),
    enamel('M154 43h99v21h-99Z', PLUM),
    enamel('m121 32 60-6 20 11-13 39-62 3Z'),
    glint('m133 35 46-7 16 10h-42Z'),
    dark('m124 49 58 10 17-18-11 35-62 3Z'),
    enamel('m139 72 41 1-14 36-29-8Z', PLUM),
    enamel('m137 93 32 8-3 9-30-8ZM224 39h18l5 6v19l-7 7h-16Z', BONE),
    repeat(4, (i) => enamel(`M${147 + 12 * i} 37h6l-10 29h-6Z`, PLUM)),
    etch('M230 45v20m5-20v20M147 79l-2 11m7-11-2 12M201 52h17', BONE),
  ].join(''),
  helion: [
    enamel('M89 25h127l21 13v45H117Z', PLUM),
    enamel('M125 32h129v50H125Z'),
    dark('M125 54h129v28H125Z'),
    enamel('M89 28 107 9h57l14 20-30 14-18-4Z'),
    glint('m98 24 11-12h53l-38 5Z'),
    enamel('m119 36 50 10-7 34h-42Z', BONE),
    repeat(3, (i) => enamel(`M${176 + 16 * i} 29h8v56h-8Z`, STEEL)),
    enamel('M223 30h31l10 11v34l-10 10h-31Z', BONE),
    dark('M223 61h41v14l-10 10h-31Z'),
    etch('M231 39h20m-20 6h20m-20 6h20m-20 6h20M119 15v8m6-8v8m6-8v8'),
    drum(138, 83, 31, 8),
  ].join(''),
  shrike: [
    mirrored(enamel('M135 29h116v19H135Z', STEEL)
      + enamel('M146 33h75v7h-75Z', INK)
      + enamel('m99 37-21-25 47 15-4-14 55 12 22 22h-44Z')
      + glint('m131 19 44 9 12 11-37-12Z')
      + enamel('M224 25h29l7 8v13l-8 7h-28Z', BONE)
      + enamel('M248 26h12v25h-12Z')
      + etch('M229 33h13m-13 6h13m-13 6h13')),
    drum(145, 56, 35, 12),
  ].join(''),
  afterglow: [
    enamel('M129 50h140l23 6-23 6H129Z', BONE),
    mirrored(enamel('m88 36 42-23 56 15L166 7l52 16 29-15-21 45h-25l-35-19-38-6Z', BONE)
      + enamel('m136 34 43 4-3-23 41 16 19-12-17 30h-24l-43-3Z')
      + dark('m173 37 41 5 19-17-14 24h-24Z')
      + etch('m130 21 28 6M249 16l18 34', BONE)),
    drum(187, 56, 39, 12),
    enamel('m187 11 10 34 31 11-31 10-10 35-10-35-31-10 31-11Z'),
    glint('m187 21 1 36-31-1 22-8Z'),
    dark('m215 56-20 7-8 26V56Z'),
    etch('m188 50 5 6-5 6-6-6Z'),
  ].join(''),
  vortex: [
    enamel('m124 31 61 9 17 16-17 17-61 8Z'),
    mirrored(enamel('M126 39 159 11l78 6 27 18-7 10-36-12-45 3-45 20Z', BONE)
      + enamel('m147 29 13-16 62 6-39 5-26 14Z')
      + dark('m170 32 57-9 29 17-35-7-45 3-45 20Z')
      + etch('m145 22 15 8m-23 0 13 7')),
    drum(211, 56, 44, 14),
    `<circle cx="211" cy="56" r="28" fill="${INK}"/>`,
    `<circle cx="211" cy="56" r="18"/>`,
    dark('M194 47q23 15 32-2c16 23-24 45-32 2Z'),
    etch('M184 46c-27 7 32 31 61 21m-6-9-8-6', '#ffefde'),
    glint('M201 46q12-10 20 1l-15 3-3 5Z'),
  ].join(''),
  solaris: [
    enamel('M112 50h178v12H112Z'),
    glint('M136 53h148v4H136Z'),
    mirrored(enamel('M118 33h144l24 10-12 8H118Z', BONE)
      + enamel('M128 24h76l16 11h-92Z')
      + dark('M118 42h156l-6 9H118Z')
      + etch('M140 37h98m10 0h16')),
    enamel('M208 32 226 56 208 80 190 56Z'),
    glint('M208 39 218 56 208 66 198 56Z'),
    repeat(4, (i) => enamel(`M${138 + i * 14} 28h7v14h-7Z`, PLUM)),
  ].join(''),
  tempest: [
    enamel('M112 46h166v20H112Z', STEEL),
    enamel('M126 51h144v10H126Z'),
    glint('M134 54h132v3H134Z'),
    repeat(5, (i) => enamel(`M${134 + i * 24} 30h11v52h-11Z`, i % 2 ? BONE : PLUM)),
    repeat(5, (i) => etch(`M${139 + i * 24} 33v46`, '#89ffde')),
    mirrored(enamel('M118 34h128l18 7h-146Z', BONE)
      + etch('M254 36l16 12-16 8', '#89ffde')),
    drum(212, 56, 30, 10),
  ].join(''),
  glacier: [
    enamel('M110 49h176l10 7-10 7H110Z'),
    glint('M132 52h150v4H132Z'),
    mirrored(enamel('M118 34h136l28 12-14 6H118Z', BONE)
      + enamel('M146 25l16-8 14 14-14 8-16-6Z')
      + dark('M118 43h148l-6 9H118Z')
      + etch('M136 38h108m10 0h18', '#e6ffff')),
    enamel('M226 30l24 26-24 26-14-26Z'),
    glint('M226 38l14 18-14 14-7-14Z'),
    repeat(3, (i) => enamel(`M${142 + i * 24} 22l7-6 7 12-7 6Z`, STEEL)),
  ].join(''),
  eclipse: [
    enamel('M112 45h154v22H112Z', PLUM),
    enamel('M124 50h148v12H124Z'),
    glint('M134 53h130v4H134Z'),
    mirrored(enamel('M116 32h124l24 14-18 6H116Z', STEEL)
      + enamel('M132 24h78l16 10h-94Z', BONE)
      + etch('M134 36h96', '#f2d4ff')),
    drum(208, 56, 34, 12),
    `<circle cx="208" cy="56" r="19" fill="${INK}"/>`,
    `<circle cx="208" cy="56" r="11"/>`,
    etch('M176 42c16-14 52-14 64 14s-24 40-56 26', '#ffe4ff'),
  ].join(''),
};

export function frameArt(id) {
  return `<svg class="kit-frame" aria-hidden="true" viewBox="0 0 300 120" fill="currentColor" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">
    ${mount}${BARRELS[id]}${receiver}
  </svg>`;
}

const ORDNANCE_ART = {
  frag: [
    enamel('M24 10h16l5 6v28l-5 6H24l-5-6V16Z', STEEL),
    enamel('M20 22h24v16H20Z'),
    enamel('M27 5h10v6H27Z', BONE),
    glint('M23 25h8v10h-8Z'),
    etch('M20 30h24M32 22v16'),
  ].join(''),
  mirv: [
    enamel('M17 18h30l4 7v16l-4 7H17l-4-7V25Z', PLUM),
    enamel('M14 23h10v14H14Zm13-4h10v22H27Zm13 4h10v14H40Z'),
    enamel('M25 8h14l3 7H22Z', BONE),
    glint('M29 22h4v14h-4Z'),
    etch('M18 46l-5 6m19-4v7m14-9 5 6', '#ffe49e'),
  ].join(''),
  stasis: [
    enamel('M32 8 50 18v24L32 52 14 42V18Z', PLUM),
    enamel('M32 14 44 21v18L32 46 20 39V21Z'),
    glint('M32 17 40 22v11l-8 5-8-5V22Z'),
    etch('M32 8v44M14 18l36 24M50 18 14 42', '#eaffff'),
  ].join(''),
  seeker: [
    enamel('M32 9 43 32l-11 7-11-7Z'),
    enamel('M12 24 23 33l-5 10-8-8Zm40 0-11 9 5 10 8-8Z', BONE),
    enamel('M27 38h10l-5 13Z', STEEL),
    glint('M32 15 37 28h-10Z'),
    etch('M32 39v10M16 38l-4 8m36-8 4 8', '#e6c8ff'),
  ].join(''),
};

export function ordnanceArt(id) {
  return `<svg class="kit-item kit-ordnance-art" aria-hidden="true" viewBox="0 0 64 60" fill="currentColor" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">${ORDNANCE_ART[id] || ORDNANCE_ART.frag}</svg>`;
}

// Looking out across the Serath mesas. Only the sky changes with the frame.
export function plateScenery() {
  return `<svg class="kit-sky" aria-hidden="true" viewBox="0 0 640 270" preserveAspectRatio="xMidYMid slice">
    <circle fill="#fff4d3" stroke="#42304b" stroke-width="1.6" r="122" cx="427" cy="158"/>
    <g fill="none" stroke="#463047">
      <ellipse transform="rotate(-23 427 158)" cx="427" cy="158" rx="183" ry="38"/>
      <ellipse transform="rotate(-23 427 158)" cx="427" cy="158" rx="198" ry="45"/>
    </g>
    <g fill="#fff5dc">
      <path d="M34 152 214 107 90 146ZM0 168l118-28L0 176ZM245 52 457 0 305 46ZM475 127l165-38v17ZM198 198l205-58-81 35Z"/>
      <path d="m262 24 3 8 9 2-9 2-3 8-2-8-8-2 8-2Zm300 40 2 11 13 2-13 2-2 11-2-11-11-2 11-2Z"/>
    </g>
    <path fill="#5e3b5d" opacity=".55" d="m0 193 20-4 6-9 60-4 26 14 121 21 101-16 32-15 28 2 70 7 32-9 16-26 14-1 32-11 24-27 36-3 22-11v169H0Z"/>
    <path fill="#42324e" stroke="#251932" stroke-width="2" d="m0 154 32 14 8 33 26 4 6 8 45 11 56 5 23-8 28 2 26 10 111 13 67-28 30-2 25-21 14-3 6-17 18-2 18 22 32-22 16-38 22-1 5-27 16-4v179H0Z"/>
    <path fill="#211c36" d="m0 201 23 18 39 9 7 8 119 18 80-5 206-18 72-13 16-20 38-21 42-12v114H0Z"/>
    ${etch('M513 180l-5 25-21 10m34-33-3 14-6 5m89-61-5 21-24 23m37-46-4 21 4 5m11-53-3 29M31 203l-5-26-19-9m1 8 12 4 6 22', '#ffddb8')}
    ${etch('m21 246 70 12m3 0 15 2m401-22 78-17m-46 30 81-19M607 213l20-6', '#ffe6c4')}
  </svg>`;
}
