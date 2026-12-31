// What comes up over the view while playing: captions for what people say, one
// line at a time, and the card that opens a chapter. Both run on the game
// clock, so they wait while the game is paused or a panel is open.
const LETTERS = 52; // typed per second
const reading = (text) => 1.3 + text.length * 0.043; // seconds a finished line stays up
const GAP = 0.35;
const CARD_SEC = 4.6, CARD_FADE = 0.8;

export class Comms {
  // `voice(line, first)` makes the sound of someone talking.
  constructor({ voice = () => {}, instant = false, onCaptionChange = null } = {}) {
    this.voice = voice;
    this.instant = instant; // reduced motion: show whole lines
    this.onCaptionChange = onCaptionChange;
    this.box = document.getElementById('caption');
    this.name = this.box.querySelector('b');
    this.said = this.box.querySelector('.said');
    this.rest = this.box.querySelector('.rest');
    this.live = document.getElementById('captionLive');
    this.card = document.getElementById('chapterCard');
    this.dismissBtn = this.box.querySelector?.('.hud-dismiss') ?? null;
    this.dismissBtn?.addEventListener?.('pointerdown', (e) => e.stopPropagation());
    this.dismissBtn?.addEventListener?.('click', (e) => {
      e.stopPropagation();
      if (e.detail > 0) e.currentTarget.blur?.();
      this.dismiss();
    });
    this.queue = [];
    this.line = null;
    this.pause = 0;
    this.cardT = 0;
  }

  // { who, kind: 'pip' | 'crew' | 'gull' | 'archive', wait: seconds of quiet first,
  //   now: drop whatever else is being said, front: speak next without clearing
  //   queued task lines, topic: replaces older lines on it, still: () => whether
  //   it is worth saying when its turn comes, at: where the voice comes from }
  say(text, { who = '', kind = 'pip', wait = 0, now = false, front = false, topic = '', still, pitch = 1, at } = {}) {
    if (now) this.clear();
    else if (topic) {
      this.queue = this.queue.filter((l) => l.topic !== topic);
      if (this.line?.topic === topic) {
        this.line = null; // breaks off in the middle of it
        this.box.classList.remove('show');
      }
    }
    const entry = { text, who, kind, wait, now: now || front, topic, still, pitch, at };
    if (front && !now) {
      // A warning can interrupt a briefing before the destination has even
      // appeared. Let it finish afterwards, unless the objective changes.
      if (this.line?.topic === 'task' && this.line.shown < this.line.text.length) this.queue.unshift(this.line);
      this.line = null;
      this.pause = 0;
      this.queue.unshift(entry);
    } else {
      this.queue.push(entry);
    }
    this.onCaptionChange?.();
  }

  clear() {
    this.queue.length = 0;
    this.line = null;
    this.pause = 0;
    this.box.classList.remove('show');
    this.onCaptionChange?.();
  }

  // Dismiss the active caption immediately and advance to the next ready line.
  dismiss() {
    if (!this.line && this.box.hidden && !this.box.classList.contains('show')) return false;
    this.line = null;
    this.pause = 0;
    while (this.queue.length) {
      const next = this.queue[0];
      if ((next.wait ?? 0) > 0 || (!this.card.hidden && !next.now)) break;
      this.queue.shift();
      if (next.still && !next.still()) continue;
      this._begin(next);
      this.onCaptionChange?.();
      return true;
    }
    this.box.classList.remove('show');
    this.box.hidden = true;
    this.pause = -0.5;
    this.onCaptionChange?.();
    return true;
  }

  // Clear, and take the chapter card down with it.
  reset() {
    this.clear();
    this.box.hidden = true;
    this.pause = -0.5;
    this.cardT = -CARD_FADE;
    this.card.classList.remove('show');
    this.card.hidden = true;
    this.onCaptionChange?.();
  }

  // Whether everything has been said, bar lines on one topic.
  done(but) { return (!this.line || this.line.topic === but) && this.queue.every((l) => l.topic === but); }

  // While the card is up the markers make way for it.
  get carding() { return this.cardT > 0; }

  // True whenever a caption is currently visible on screen (or actively playing).
  get captionActive() { return Boolean(this.line || !this.box.hidden || this.box.classList.contains('show')); }

  // True when a queued line is ready to display immediately (no wait delay).
  get captionPending() {
    return this.queue.some((l) => (l.wait ?? 0) <= 0 && (this.card.hidden || l.now) && (!l.still || l.still()));
  }

  announce(kicker, title, text) {
    const [k, h, p] = this.card.children;
    k.textContent = kicker;
    h.textContent = title;
    p.textContent = text;
    this.card.hidden = false;
    void this.card.offsetWidth; // so that it fades in
    this.card.classList.add('show');
    this.cardT = CARD_SEC;
    this.onCaptionChange?.();
  }

  _begin(line) {
    this.line = line;
    line.t = 0;
    line.shown = -1;
    line.spoken = 0;
    this.name.textContent = line.who;
    this.box.dataset.kind = line.kind;
    this.live.textContent = `${line.who}: ${line.text}`;
    if (this.box.hidden) { this.box.hidden = false; void this.box.offsetWidth; }
    this.box.classList.add('show');
    this.onCaptionChange?.();
  }

  update(dt) {
    if (this.cardT > -CARD_FADE) {
      this.cardT -= dt;
      if (this.cardT <= 0) this.card.classList.remove('show');
      if (this.cardT <= -CARD_FADE) this.card.hidden = true;
    }
    if (!this.line) {
      this.pause -= dt;
      const next = this.queue[0];
      if (!next) {
        if (this.pause < -0.4 && !this.box.hidden) {
          this.box.hidden = true;
          this.onCaptionChange?.();
        }
        return;
      }
      next.wait -= dt;
      if (next.wait > 0 || this.pause > 0 || (!this.card.hidden && !next.now)) return; // one thing at a time
      this.queue.shift();
      if (next.still && !next.still()) {
        // A stale .show flag would keep the compass hidden on small screens.
        if (!this.queue.length) this.box.classList.remove('show');
        return;
      }
      this._begin(next);
    }
    const { line } = this, { text } = line;
    line.t += dt;
    const n = this.instant ? text.length : Math.min(text.length, Math.floor(line.t * LETTERS));
    if (n !== line.shown) {
      line.shown = n;
      this.said.textContent = text.slice(0, n);
      this.rest.textContent = text.slice(n);
    }
    // a chirp for every handful of words
    if (line.t >= line.spoken * 0.62 && line.spoken * 0.62 * LETTERS < text.length) this.voice(line, line.spoken++ === 0);
    if (line.t < text.length / LETTERS + reading(text)) return;
    this.line = null;
    this.pause = GAP;
    if (!this.queue.length) this.box.classList.remove('show');
  }
}
