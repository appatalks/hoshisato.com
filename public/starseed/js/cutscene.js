// STARSEED cutscene overlay: letterboxed story cards with typewriter lines.
// Used for mission briefs, debriefs, inspection verdicts and the finale.
export class Cutscene {
  constructor(game, opts = {}) {
    this.game = game;
    this.lines = opts.lines || [];
    this.onDone = opts.onDone || null;
    this.i = 0;
    this.typing = false;
    this.finished = false;
    this._timer = null;

    this.el = document.getElementById('cutscene-overlay');
    this.el.querySelector('.cutscene-title').textContent = opts.title || '';
    this.body = this.el.querySelector('.cutscene-lines');
    this.body.innerHTML = '';
    this.el.classList.remove('hidden');
    this.game.audio.uiSelect();

    this._key = (e) => {
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); this.advance(); }
      else if (e.key === 'Escape') { this.finish(); }
    };
    this._click = (e) => {
      if (e.target && e.target.id === 'cutscene-skip') { this.finish(); return; }
      this.advance();
    };
    window.addEventListener('keydown', this._key, true);
    this.el.addEventListener('click', this._click);
    const skip = document.getElementById('cutscene-skip');
    if (skip) skip.onclick = () => this.finish();

    this._showLine();
  }

  _showLine() {
    const line = this.lines[this.i] || '';
    const div = document.createElement('div');
    div.className = 'cutscene-line';
    this.body.appendChild(div);
    this.typing = true;
    let c = 0;
    this._timer = setInterval(() => {
      c += 2;
      div.textContent = line.slice(0, c);
      if (c >= line.length) {
        clearInterval(this._timer);
        this.typing = false;
      }
    }, 24);
    this._current = div;
    this._full = line;
  }

  advance() {
    if (this.typing) {
      // snap the line to full, wait for the next press
      clearInterval(this._timer);
      this._current.textContent = this._full;
      this.typing = false;
      return;
    }
    this.i++;
    if (this.i >= this.lines.length) this.finish();
    else this._showLine();
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    clearInterval(this._timer);
    window.removeEventListener('keydown', this._key, true);
    this.el.removeEventListener('click', this._click);
    this.el.classList.add('hidden');
    const cb = this.onDone;
    this.onDone = null;
    if (cb) cb();
  }
}
