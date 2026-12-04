import { define, emit } from './shared.js';

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;

/**
 * <tc-numeric-input min="0" max="5000" step="10" precision="0" unit="ms">
 *   <div class="tc-input-group tc-numeric-input">
 *     <input class="tc-input" id="preroll" data-mono inputmode="decimal" value="250">
 *     <span class="tc-input-affix" data-side="end">ms</span>
 *   </div>
 * </tc-numeric-input>
 *
 * Gives the input spinbutton semantics and appends decrease/increase stepper buttons.
 * Typing is free. A value is committed on Enter, blur, an arrow/Page/Home/End key or a stepper:
 * it is parsed, clamped to min/max and rounded to `precision` (default: the decimals in `step`),
 * then a cancelable `tc-change` { value, clamped } is emitted. Text that can't be parsed emits
 * `tc-invalid` { text } and is left exactly as typed: marking the field invalid (aria-invalid,
 * data-tone="error") is the app's job. Committing a value never fires a live command; the app
 * decides when to apply it.
 */
export class TcNumericInput extends HTMLElement {
  static observedAttributes = ['min', 'max', 'step', 'precision', 'unit'];

  #observer = null;
  #seen = null; // the text last committed or reported, so blur doesn't repeat an event

  get input() {
    return this.querySelector('input');
  }
  get group() {
    return this.input?.closest('.tc-input-group') ?? null;
  }
  get min() {
    return this.#number('min', -Infinity);
  }
  get max() {
    return this.#number('max', Infinity);
  }
  get step() {
    const s = this.#number('step', 1);
    return s > 0 ? s : 1;
  }
  get precision() {
    const p = Number.parseInt(this.getAttribute('precision') ?? '', 10);
    if (Number.isInteger(p) && p >= 0) return Math.min(p, 10);
    return ((this.getAttribute('step') ?? '1').split('.')[1] ?? '').length;
  }
  get unit() {
    return (
      this.getAttribute('unit') ??
      this.querySelector('.tc-input-affix[data-side="end"]')?.textContent.trim() ??
      ''
    );
  }
  /** The number currently shown, or null when the field is empty or unparseable. */
  get value() {
    return this.#parse(this.input?.value ?? '');
  }
  /** Set by the app (for example after cancelling tc-change). Clamped and formatted; no event. */
  set value(v) {
    const input = this.input;
    if (!input) return;
    input.value =
      v == null || v === '' || Number.isNaN(Number(v))
        ? ''
        : this.#format(this.#normalize(Number(v)));
    this.#seen = input.value;
    this.#sync();
  }

  connectedCallback() {
    this.#build();
    this.addEventListener('keydown', this.#onKeydown);
    this.addEventListener('focusout', this.#onFocusout);
    this.addEventListener('click', this.#onClick);
    this.addEventListener('mousedown', this.#onMousedown);
    const input = this.input;
    if (input) {
      this.#observer = new MutationObserver(() => this.#sync());
      this.#observer.observe(input, {
        attributes: true,
        attributeFilter: ['disabled', 'readonly', 'aria-label'],
      });
    }
  }
  disconnectedCallback() {
    this.removeEventListener('keydown', this.#onKeydown);
    this.removeEventListener('focusout', this.#onFocusout);
    this.removeEventListener('click', this.#onClick);
    this.removeEventListener('mousedown', this.#onMousedown);
    this.#observer?.disconnect();
    this.#observer = null;
  }
  attributeChangedCallback() {
    if (this.isConnected) this.#sync();
  }

  #build() {
    const input = this.input;
    if (!input) return;
    let group = this.group;
    if (!group || !this.contains(group)) {
      group = document.createElement('div');
      group.className = 'tc-input-group';
      input.before(group);
      group.append(input, ...this.querySelectorAll(':scope > .tc-input-affix'));
    }
    group.classList.add('tc-numeric-input');
    input.setAttribute('role', 'spinbutton');
    if (!input.hasAttribute('inputmode')) input.setAttribute('inputmode', 'decimal');
    input.setAttribute('autocomplete', 'off');
    input.spellcheck = false;
    if (!group.querySelector(':scope > .tc-numeric-input__step')) {
      for (const dir of ['down', 'up']) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tc-numeric-input__step';
        b.dataset.step = dir;
        b.tabIndex = -1;
        group.append(b);
      }
    }
    this.#seen = input.value;
    this.#sync();
  }

  #button(dir) {
    return this.querySelector(`.tc-numeric-input__step[data-step="${dir}"]`);
  }

  #number(name, fallback) {
    const raw = this.getAttribute(name);
    const n = raw == null || raw.trim() === '' ? NaN : Number(raw);
    return Number.isFinite(n) ? n : fallback;
  }

  #parse(text) {
    let t = String(text).trim().replace(/−/g, '-');
    const unit = this.unit;
    if (unit && t.toLowerCase().endsWith(unit.toLowerCase())) t = t.slice(0, -unit.length).trim();
    return NUMBER.test(t) ? Number(t) : null;
  }

  #round(v) {
    return Number(v.toFixed(this.precision));
  }
  #normalize(v) {
    return Math.min(this.max, Math.max(this.min, this.#round(v)));
  }
  #format(v) {
    return v.toFixed(this.precision);
  }

  #locked() {
    const input = this.input;
    return !input || input.disabled || input.readOnly;
  }

  /** Commit a number: clamp, round, emit a cancelable tc-change, then show it. */
  #commit(raw) {
    if (this.#locked()) return;
    const input = this.input;
    const value = this.#normalize(raw);
    const clamped = value !== this.#round(raw);
    if (!emit(this, 'tc-change', { value, clamped }, { cancelable: true })) {
      this.#seen = input.value;
      return;
    }
    input.value = this.#format(value);
    this.#seen = input.value;
    this.#sync();
  }

  /** Commit what the operator typed (Enter or blur). */
  #commitText() {
    if (this.#locked()) return;
    const input = this.input;
    const text = input.value;
    if (text === this.#seen) return;
    if (text.trim() === '') {
      this.#seen = text;
      if (input.required) emit(this, 'tc-invalid', { text });
      else if (emit(this, 'tc-change', { value: null, clamped: false }, { cancelable: true }))
        this.#sync();
      return;
    }
    const n = this.#parse(text);
    if (n === null) {
      this.#seen = text;
      emit(this, 'tc-invalid', { text });
      return;
    }
    this.#commit(n);
  }

  #stepBy(multiplier) {
    if (this.#locked()) return;
    const text = this.input.value;
    if (text.trim() === '') return this.#commit(Math.min(this.max, Math.max(this.min, 0)));
    const current = this.#parse(text);
    if (current === null) {
      // Never overwrite what the operator typed; report it instead.
      if (text !== this.#seen) {
        this.#seen = text;
        emit(this, 'tc-invalid', { text });
      }
      return;
    }
    this.#commit(current + multiplier * this.step);
  }

  #onKeydown = (event) => {
    if (event.target !== this.input || event.altKey || event.ctrlKey || event.metaKey) return;
    const big = event.shiftKey ? 10 : 1;
    switch (event.key) {
      case 'ArrowUp':
        this.#stepBy(big);
        break;
      case 'ArrowDown':
        this.#stepBy(-big);
        break;
      case 'PageUp':
        this.#stepBy(10);
        break;
      case 'PageDown':
        this.#stepBy(-10);
        break;
      case 'Home':
        if (!Number.isFinite(this.min)) return;
        this.#commit(this.min);
        break;
      case 'End':
        if (!Number.isFinite(this.max)) return;
        this.#commit(this.max);
        break;
      case 'Enter':
        this.#commitText();
        return;
      default:
        return;
    }
    event.preventDefault();
  };

  #onFocusout = (event) => {
    if (event.target === this.input) this.#commitText();
  };

  // Keep focus in the input when a stepper is pressed with the mouse.
  #onMousedown = (event) => {
    if (event.target.closest?.('.tc-numeric-input__step')) event.preventDefault();
  };

  #onClick = (event) => {
    const b = event.target.closest?.('.tc-numeric-input__step');
    if (!b || !this.contains(b) || b.disabled) return;
    this.#stepBy(b.dataset.step === 'up' ? 1 : -1);
  };

  #sync() {
    const input = this.input;
    if (!input) return;
    const { min, max, unit } = this;
    if (Number.isFinite(min)) input.setAttribute('aria-valuemin', String(min));
    else input.removeAttribute('aria-valuemin');
    if (Number.isFinite(max)) input.setAttribute('aria-valuemax', String(max));
    else input.removeAttribute('aria-valuemax');
    const v = this.#parse(input.value);
    if (v === null) {
      input.removeAttribute('aria-valuenow');
      input.removeAttribute('aria-valuetext');
    } else {
      input.setAttribute('aria-valuenow', String(v));
      if (unit) input.setAttribute('aria-valuetext', `${this.#format(v)} ${unit}`);
      else input.removeAttribute('aria-valuetext');
    }
    if (unit) this.group?.style.setProperty('--_unit-ch', String(unit.length));
    const name =
      (input.labels?.[0]?.textContent ?? input.getAttribute('aria-label') ?? '').trim() || 'value';
    for (const [dir, verb, atLimit] of [
      ['down', 'Decrease', v !== null && v <= min],
      ['up', 'Increase', v !== null && v >= max],
    ]) {
      const b = this.#button(dir);
      if (!b) continue;
      b.setAttribute('aria-label', `${verb} ${name}`);
      b.disabled = input.disabled || atLimit;
      b.hidden = input.readOnly;
    }
  }
}

define('tc-numeric-input', TcNumericInput);
