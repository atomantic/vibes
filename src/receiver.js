import { operation, CHANNELS, SIGNALS, DIALS, STOPS } from './lastLight.js';
import { keepFocus } from './focusTrap.js';

// Original flight-recorder seal. The five lit windows tally recovered bursts.
export function emblem(count) {
  const marks = SIGNALS.map((_, i) => `<path transform="rotate(${(i - 2) * 22} 64 64)" d="M56 14h16l-2 5H58z" fill="${i < count ? '#ffd17a' : '#968bad'}"/>`).join('');
  return `<svg class="moth" viewBox="0 0 128 128" aria-hidden="true">
    <circle cx="64" cy="64" r="60" fill="#231838" stroke="#d4abff" stroke-width="1.5"/>
    <circle cx="64" cy="64" r="56" fill="none" stroke="#92749f" stroke-dasharray="1 3"/>
    ${marks}
    <circle cx="64" cy="62" r="33" fill="#ff8759"/>
    <path fill="#ffdda1" d="M34 49a33 33 0 0 1 60 0ZM32 54h64v3H32z"/>
    <path fill="#271a41" d="M17 90 32 72l5 3 9-16 16 20 8-10 9 4 15-12 17 26-47 19Z"/>
    <g stroke="#160f2e" stroke-linejoin="round" stroke-width="2.3">
    ${[1,-1].map((s) => `<g transform="translate(64 66) scale(${s} 1)">
      <path fill="#a691f3" d="M0 2 31-2 12 29 4 25Z"/>
      <path fill="#8df2ee" d="M2-3Q19-22 54-25L34 2 9 11Z"/>
      <path fill="#4186a5" d="M9 5 48-21 33 0 9 10Z"/>
      <circle cx="26" cy="-8" r="5" fill="#ffd17a"/>
      <path d="m0-6 9-15" fill="none"/>
    </g>`).join('')}
    <path fill="#fff4d9" d="m64 53 7 12-7 18-7-18z"/></g>
    <path fill="#fff4d9" d="m64 94 3 8 8 3-8 3-3 7-3-7-8-3 8-3Z"/></svg>`;
}

function dial(value, index) {
  const match = value === DIALS[index];
  const trace = (n) => Array.from({ length: 101 }, (_, i) =>
    `${i * 2},${(24 - 17 * Math.sin(Math.PI * 2 * (i / 50 + n / STOPS))).toFixed(1)}`).join(' ');
  const label = ['Nest', 'Wing', 'Star'][index];
  return `<button type="button" data-dial="${index}" ${match ? 'disabled' : ''} aria-label="${label} · ${match ? 'in sync' : 'adjust phase'}">
    <span>${label} <b>${match ? 'SYNC' : '↻ ' + (value * 360 / STOPS) + '°'}</b></span>
    <svg viewBox="0 0 200 48" fill="none" stroke-width="3" aria-hidden="true">
      <path d="M0 24H200" stroke="#ffffff1a"/>
      <polyline points="${trace(DIALS[index])}" stroke="#c9bfed" stroke-dasharray="3 5"/>
      <polyline points="${trace(value)}" stroke="currentColor"/>
    </svg></button>`;
}

export function renderReceiver(body, codex, onCommand) {
  const { received, next, channel, complete, tracking } = operation(codex);
  const canTune = next.id === 'dial';
  const inSync = DIALS.every((v, i) => v === codex.dials[i]);
  const links = CHANNELS.map((ch) =>
    `<button type="button" data-link="${ch.id}" aria-pressed="${ch === channel}">${ch.name}<span>${ch.perk}</span></button>`).join('');
  const adjust = canTune && !complete ? `<div class="ll-dials">${codex.dials.map(dial).join('')}</div>` : '';
  const routes = canTune && inSync ? `<p>Route the beacon. You can switch at any time.</p><div class="ll-links">${links}</div>` : '';
  const resume = !complete ? `<button type="button" data-track class="btn${tracking ? '' : ' accent'}">${tracking ? 'Track main story' : 'Track Last Light'}</button>` : '';
  const heading = complete ? 'Beacon online' : canTune ? next.title : next.objective;
  const desc = complete ? channel.reply : next.hint;
  const rows = SIGNALS.map((s, i) => `<li class="${received.includes(s) ? 'heard' : s === next ? 'incoming' : ''}">
    <i>0${i+1}</i><div><b>${s.title} <small>${s.place}</small></b>
    ${received.includes(s) ? `<p>“${s.message}”</p><small>${s.source}</small>` : `<p>${s.objective}</p>`}</div></li>`).join('');
  keepFocus(body, () => { body.innerHTML = `<article class="receiver">
    <header>${emblem(received.length)}
      <div><small>Field operation &nbsp; / &nbsp; ${received.length} of ${SIGNALS.length} signals</small>
      <h3>Last Light</h3>
      <p>An abandoned freighter is still asking for landing lights. Piece together its last flight.</p></div>
    </header>
    <section aria-live="polite">
      <small>${complete ? channel.name : next.place}</small><h4>${heading}</h4>
      <p>${desc}</p>${adjust}${routes}
      <footer><b>${complete ? 'Unlocked' : 'Reward'} · Afterglow <span>Starburst bow</span></b>${resume}</footer>
    </section>
    <ol>${rows}</ol>
    </article>`; });
  for (const btn of body.querySelectorAll('[data-dial]')) {
    btn.onclick = () => onCommand('dial', Number(btn.dataset.dial));
  }
  for (const btn of body.querySelectorAll('[data-link]')) btn.onclick = () => onCommand(btn.dataset.link);
  const track = body.querySelector('[data-track]');
  if (track) track.onclick = () => onCommand(tracking ? 'stop' : 'tracking');
}
