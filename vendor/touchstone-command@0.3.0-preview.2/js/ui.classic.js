// Touchstone Command Design System — ui v0.3.0-preview.2. Generated; do not edit.
// Classic (non-module) build: defines every Touchstone Command custom element. For file:// pages.
(() => {
'use strict';
// Helpers shared by Touchstone Command custom elements. No network, no timers that drive show
// logic, no third-party imports: elements only render state and dispatch tc-* events.

let counter = 0;
/** Unique id for ARIA relationships. */
const uid = (prefix = 'tc') => `${prefix}-${(++counter).toString(36)}`;

/** Define a custom element once (safe if the module is loaded twice). */
function define(name, ctor) {
  if (typeof customElements !== 'undefined' && !customElements.get(name))
    customElements.define(name, ctor);
}

/** Dispatch a bubbling, composed tc-* event. Returns false if a listener called preventDefault(). */
function emit(el, type, detail = {}, { cancelable = false } = {}) {
  return el.dispatchEvent(
    new CustomEvent(type, { bubbles: true, composed: true, cancelable, detail }),
  );
}

const isMac = () =>
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const MAC = {
  mod: '⌘',
  cmd: '⌘',
  ctrl: '⌃',
  alt: '⌥',
  option: '⌥',
  shift: '⇧',
  enter: '↩',
  backspace: '⌫',
  delete: '⌦',
  escape: 'Esc',
  esc: 'Esc',
  tab: '⇥',
  space: 'Space',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
};
const PC = {
  mod: 'Ctrl',
  cmd: 'Ctrl',
  ctrl: 'Ctrl',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  enter: 'Enter',
  backspace: 'Backspace',
  delete: 'Del',
  escape: 'Esc',
  esc: 'Esc',
  tab: 'Tab',
  space: 'Space',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
};
const SPOKEN = {
  mod: null,
  cmd: 'Command',
  ctrl: 'Control',
  alt: 'Alt',
  option: 'Option',
  shift: 'Shift',
  enter: 'Enter',
  esc: 'Escape',
  escape: 'Escape',
  up: 'Up arrow',
  down: 'Down arrow',
  left: 'Left arrow',
  right: 'Right arrow',
};

/**
 * 'Mod+Shift+L' → { keys: ['⌘','⇧','L'], label: 'Command Shift L' } on macOS,
 * { keys: ['Ctrl','Shift','L'], label: 'Control Shift L' } elsewhere. `mod` is ⌘ on Mac, Ctrl elsewhere.
 * @param {string} combo
 * @param {{ platform?: 'mac' | 'other' }} [options]
 */
function formatShortcut(combo, { platform } = {}) {
  const mac = platform ? platform === 'mac' : isMac();
  const map = mac ? MAC : PC;
  const parts = combo
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  const keys = parts.map((p) => map[p.toLowerCase()] ?? (p.length === 1 ? p.toUpperCase() : p));
  const label = parts
    .map((p) => {
      const k = p.toLowerCase();
      if (k === 'mod') return mac ? 'Command' : 'Control';
      return SPOKEN[k] ?? (p.length === 1 ? p.toUpperCase() : p);
    })
    .join(' ');
  return { keys, label };
}

{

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
class TcNumericInput extends HTMLElement {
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

}
{

/**
 * <tc-search-input>
 *   <div class="tc-input-group tc-search-input">
 *     <span class="tc-input-affix" data-side="start"><svg class="tc-icon">…</svg></span>
 *     <input type="search" class="tc-input" aria-label="Search cues">
 *   </div>
 *   <span class="tc-search-input__count">12 cues</span>
 * </tc-search-input>
 *
 * Adds a "Clear search" button that shows only when there is text. Escape clears a non-empty
 * field and stops there (so it doesn't also close a dialog); on an empty field Escape propagates.
 * Clearing dispatches a native `input` event and then `tc-clear`. An optional
 * .tc-search-input__count is linked to the input with aria-describedby. Searching, filtering and
 * debouncing are the app's job.
 */
class TcSearchInput extends HTMLElement {
  get input() {
    return this.querySelector('input');
  }
  get clearButton() {
    return this.querySelector('.tc-search-input__clear');
  }
  get value() {
    return this.input?.value ?? '';
  }
  set value(v) {
    if (!this.input) return;
    this.input.value = v ?? '';
    this.#sync();
  }

  connectedCallback() {
    this.#build();
    this.addEventListener('input', this.#sync);
    this.addEventListener('keydown', this.#onKeydown);
    this.addEventListener('click', this.#onClick);
  }
  disconnectedCallback() {
    this.removeEventListener('input', this.#sync);
    this.removeEventListener('keydown', this.#onKeydown);
    this.removeEventListener('click', this.#onClick);
  }

  /** Empty the field (no-op when already empty). */
  clear() {
    const input = this.input;
    if (!input || !input.value || input.disabled || input.readOnly) return;
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    this.#sync();
    emit(this, 'tc-clear');
  }

  #build() {
    const input = this.input;
    if (!input) return;
    let group = input.closest('.tc-input-group');
    if (!group || !this.contains(group)) {
      group = document.createElement('div');
      group.className = 'tc-input-group';
      input.before(group);
      group.append(...this.querySelectorAll(':scope > .tc-input-affix[data-side="start"]'), input);
    }
    group.classList.add('tc-search-input');
    if (!this.clearButton) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tc-search-input__clear';
      b.setAttribute('aria-label', 'Clear search');
      group.append(b);
    }
    const count = this.querySelector('.tc-search-input__count');
    if (count) {
      if (!count.id) count.id = uid('tc-search-count');
      const ids = (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
      if (!ids.includes(count.id))
        input.setAttribute('aria-describedby', [...ids, count.id].join(' '));
    }
    this.#sync();
  }

  #sync = () => {
    const input = this.input;
    const b = this.clearButton;
    if (input && b) b.hidden = !input.value || input.disabled || input.readOnly;
  };

  #onKeydown = (event) => {
    const input = this.input;
    if (
      event.key !== 'Escape' ||
      event.target !== input ||
      !input.value ||
      input.disabled ||
      input.readOnly
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    this.clear();
  };

  #onClick = (event) => {
    const b = event.target.closest?.('.tc-search-input__clear');
    if (!b || !this.contains(b)) return;
    this.clear();
    this.input?.focus();
  };
}

define('tc-search-input', TcSearchInput);

}
{

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/**
 * <tc-tabs activation="automatic|manual">
 *   <div class="tc-tabs__list" role="tablist" aria-label="Settings sections">
 *     <button class="tc-tab" role="tab" id="tab-net" aria-controls="panel-net" aria-selected="true">Network</button>
 *     <button class="tc-tab" role="tab" id="tab-audio" aria-controls="panel-audio">Audio</button>
 *   </div>
 *   <div class="tc-tabs__panel" role="tabpanel" id="panel-net" aria-labelledby="tab-net">…</div>
 *   <div class="tc-tabs__panel" role="tabpanel" id="panel-audio" aria-labelledby="tab-audio">…</div>
 * </tc-tabs>
 *
 * Keeps aria-selected, a roving tabindex (selected tab 0, others -1) and the panels' hidden state
 * in sync. Arrow keys (Up/Down when the tablist has aria-orientation="vertical") and Home/End move
 * between enabled tabs. "automatic" (default) selects as focus moves; "manual" moves focus only and
 * selects on Enter/Space or click. Each selection emits a cancelable `tc-change` { index, id };
 * preventDefault() keeps the selection controlled by the app (set `selectedIndex` yourself).
 * Switching tabs only changes the view; it never executes anything.
 */
class TcTabs extends HTMLElement {
  static observedAttributes = ['activation'];

  get tablist() {
    return this.querySelector('[role="tablist"]');
  }
  get tabs() {
    return [...(this.tablist?.querySelectorAll('[role="tab"]') ?? [])];
  }
  get activation() {
    return this.getAttribute('activation') === 'manual' ? 'manual' : 'automatic';
  }
  set activation(value) {
    this.setAttribute('activation', value);
  }
  get selectedIndex() {
    return this.tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
  }
  /** Select a tab from the app. No event. */
  set selectedIndex(index) {
    if (this.tabs[index]) this.#apply(index);
  }

  connectedCallback() {
    this.addEventListener('click', this.#onClick);
    this.addEventListener('keydown', this.#onKeydown);
    const tabs = this.tabs;
    const current = this.selectedIndex;
    this.#apply(
      current >= 0
        ? current
        : Math.max(
            0,
            tabs.findIndex((t) => this.#enabled(t)),
          ),
    );
  }
  disconnectedCallback() {
    this.removeEventListener('click', this.#onClick);
    this.removeEventListener('keydown', this.#onKeydown);
  }
  attributeChangedCallback() {}

  #enabled(tab) {
    return !tab.disabled && tab.getAttribute('aria-disabled') !== 'true';
  }

  #panelFor(tab) {
    const id = tab.getAttribute('aria-controls');
    return id ? this.querySelector(`#${CSS.escape(id)}`) : null;
  }

  #apply(index) {
    this.tabs.forEach((tab, i) => {
      const selected = i === index;
      if (!tab.id) tab.id = uid('tc-tab');
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      const panel = this.#panelFor(tab);
      if (!panel) return;
      panel.hidden = !selected;
      if (!panel.hasAttribute('aria-labelledby')) panel.setAttribute('aria-labelledby', tab.id);
      // A panel with nothing focusable takes focus itself so its content can be reached.
      if (panel.querySelector(FOCUSABLE)) panel.removeAttribute('tabindex');
      else panel.tabIndex = 0;
    });
  }

  #choose(index) {
    const tab = this.tabs[index];
    if (!tab || !this.#enabled(tab) || index === this.selectedIndex) return;
    if (emit(this, 'tc-change', { index, id: tab.id }, { cancelable: true })) this.#apply(index);
  }

  #onClick = (event) => {
    const tab = event.target.closest?.('[role="tab"]');
    if (!tab || !this.tablist?.contains(tab)) return;
    this.#choose(this.tabs.indexOf(tab));
  };

  #onKeydown = (event) => {
    const tab = event.target.closest?.('[role="tab"]');
    if (!tab || !this.tablist?.contains(tab) || event.altKey || event.ctrlKey || event.metaKey)
      return;
    const tabs = this.tabs;
    const vertical = this.tablist.getAttribute('aria-orientation') === 'vertical';
    const rtl = !vertical && getComputedStyle(this).direction === 'rtl';
    const prevKey = vertical ? 'ArrowUp' : rtl ? 'ArrowRight' : 'ArrowLeft';
    const nextKey = vertical ? 'ArrowDown' : rtl ? 'ArrowLeft' : 'ArrowRight';
    const from = tabs.indexOf(tab);
    const enabled = tabs.map((t, i) => (this.#enabled(t) ? i : -1)).filter((i) => i >= 0);
    if (!enabled.length) return;
    let target;
    if (event.key === prevKey || event.key === nextKey) {
      const dir = event.key === nextKey ? 1 : -1;
      target = from;
      for (let n = 0; n < tabs.length; n++) {
        target = (target + dir + tabs.length) % tabs.length;
        if (this.#enabled(tabs[target])) break;
      }
    } else if (event.key === 'Home') target = enabled[0];
    else if (event.key === 'End') target = enabled[enabled.length - 1];
    else return;
    event.preventDefault();
    tabs[target].focus();
    if (this.activation === 'automatic') this.#choose(target);
  };
}

define('tc-tabs', TcTabs);

}
{

/**
 * <tc-toggle-button pressed>
 *   <button class="tc-button" type="button">Loop</button>
 * </tc-toggle-button>
 *
 * Toggles aria-pressed on the inner button and emits a cancelable `tc-change` { pressed }.
 * Call event.preventDefault() to keep it controlled (the app then sets `pressed` itself).
 * Toggling a mode never executes a live command; the app decides what the mode means.
 */
class TcToggleButton extends HTMLElement {
  static observedAttributes = ['pressed'];

  get button() {
    return this.querySelector(':scope > button');
  }
  get pressed() {
    return this.hasAttribute('pressed');
  }
  set pressed(value) {
    this.toggleAttribute('pressed', Boolean(value));
  }

  connectedCallback() {
    this.addEventListener('click', this.#onClick);
    this.#sync();
  }
  disconnectedCallback() {
    this.removeEventListener('click', this.#onClick);
  }
  attributeChangedCallback() {
    this.#sync();
  }

  #onClick = (event) => {
    const button = this.button;
    if (!button || !button.contains(event.target)) return;
    if (button.disabled || button.getAttribute('aria-disabled') === 'true') return;
    const next = !this.pressed;
    if (emit(this, 'tc-change', { pressed: next }, { cancelable: true })) this.pressed = next;
  };

  #sync() {
    this.button?.setAttribute('aria-pressed', String(this.pressed));
  }
}

define('tc-toggle-button', TcToggleButton);

}
{

const ITEMS = ':scope > :is(button, .tc-button, .tc-icon-button)';
const isDisabled = (el) => el.disabled || el.getAttribute('aria-disabled') === 'true';

/**
 * <tc-toggle-group selection="single" aria-label="Monitor layout" value="quad" required>
 *   <button class="tc-icon-button" type="button" data-value="single" aria-label="Single view">…</button>
 *   <button class="tc-icon-button" type="button" data-value="quad" aria-label="Quad view">…</button>
 * </tc-toggle-group>
 *
 * Manages aria-pressed on its buttons and a roving tabindex (one tab stop; arrow keys, Home and
 * End move focus; Space or Enter toggles through the native button). `selection="single"` (the
 * default) is exclusive; with `required` the pressed item can't be un-pressed. Emits a cancelable
 * `tc-change` with { value } (single) or { values } (multiple). Call event.preventDefault() to keep
 * it controlled; the app then sets `value` / `values` itself.
 * Choosing a mode never executes a live command: the app decides what the mode means.
 */
class TcToggleGroup extends HTMLElement {
  static observedAttributes = ['value', 'values', 'selection'];

  #observer = null;
  #current = null;

  get items() {
    return [...this.querySelectorAll(ITEMS)];
  }
  get multiple() {
    return this.getAttribute('selection') === 'multiple';
  }
  get required() {
    return this.hasAttribute('required');
  }

  /** Single mode: the pressed item's data-value, or '' when none. */
  get value() {
    return this.getAttribute('value') ?? '';
  }
  set value(v) {
    if (v == null || v === '') this.removeAttribute('value');
    else this.setAttribute('value', String(v));
  }

  /** Multiple mode: the pressed items' data-values. */
  get values() {
    return (this.getAttribute('values') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  set values(list) {
    const v = [...(list ?? [])].join(',');
    if (v) this.setAttribute('values', v);
    else this.removeAttribute('values');
  }

  connectedCallback() {
    if (!this.hasAttribute('role')) this.setAttribute('role', 'group');
    this.addEventListener('click', this.#onClick);
    this.addEventListener('keydown', this.#onKeydown);
    this.addEventListener('focusin', this.#onFocusin);
    this.#observer = new MutationObserver(() => this.#sync());
    this.#observer.observe(this, {
      childList: true,
      subtree: true,
      attributeFilter: ['disabled', 'aria-disabled', 'data-value'],
    });
    this.#sync();
  }
  disconnectedCallback() {
    this.removeEventListener('click', this.#onClick);
    this.removeEventListener('keydown', this.#onKeydown);
    this.removeEventListener('focusin', this.#onFocusin);
    this.#observer?.disconnect();
    this.#observer = null;
  }
  attributeChangedCallback() {
    if (this.isConnected) this.#sync();
  }

  #selected() {
    return this.multiple ? this.values : this.value ? [this.value] : [];
  }

  #sync() {
    // Our own aria-pressed / tabindex writes are not observed (attributeFilter), so no loop.
    const selected = new Set(this.#selected());
    const items = this.items;
    for (const item of items)
      item.setAttribute('aria-pressed', String(selected.has(item.dataset.value)));
    const focusable = items.filter((i) => !i.disabled);
    if (!focusable.includes(this.#current))
      this.#current = focusable.find((i) => selected.has(i.dataset.value)) ?? focusable[0] ?? null;
    for (const item of items) item.tabIndex = item === this.#current ? 0 : -1;
  }

  #setCurrent(item) {
    this.#current = item;
    for (const i of this.items) i.tabIndex = i === item ? 0 : -1;
  }

  #onFocusin = (event) => {
    const item = this.items.find((i) => i === event.target);
    if (item) this.#setCurrent(item);
  };

  #onKeydown = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const focusable = this.items.filter((i) => !i.disabled);
    const index = focusable.indexOf(event.target);
    if (index < 0) return;
    const rtl = getComputedStyle(this).direction === 'rtl';
    const step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: 1, ArrowUp: -1 }[
      event.key
    ];
    let next;
    if (step) next = focusable[(index + step + focusable.length) % focusable.length];
    else if (event.key === 'Home') next = focusable[0];
    else if (event.key === 'End') next = focusable[focusable.length - 1];
    else return;
    event.preventDefault();
    this.#setCurrent(next);
    next.focus();
  };

  #onClick = (event) => {
    const item = this.items.find((i) => i.contains(event.target));
    if (!item || isDisabled(item)) return;
    const value = item.dataset.value;
    if (value == null) return;
    this.#setCurrent(item);
    const pressed = item.getAttribute('aria-pressed') === 'true';

    if (this.multiple) {
      const values = pressed ? this.values.filter((v) => v !== value) : [...this.values, value];
      if (this.required && values.length === 0) return;
      if (emit(this, 'tc-change', { values }, { cancelable: true })) this.values = values;
    } else {
      if (pressed && this.required) return;
      const next = pressed ? '' : value;
      if (emit(this, 'tc-change', { value: next }, { cancelable: true })) this.value = next;
    }
    this.#sync();
  };
}

define('tc-toggle-group', TcToggleGroup);

}
{

// UI timing constants (not show logic): how long the pointer must rest on the target before the
// tooltip opens, and the grace period that lets the pointer cross onto the tooltip (WCAG 1.4.13).
const SHOW_DELAY = 400;
const HIDE_GRACE = 120;

const FLIP = { top: 'bottom', bottom: 'top', start: 'end', end: 'start' };

/**
 * <button class="tc-icon-button" id="next" aria-label="Next slide">…</button>
 * <tc-tooltip for="next" placement="top" label>Next slide <kbd class="tc-kbd">…</kbd></tc-tooltip>
 *
 * A non-interactive hint for its target. Uses the Popover API (popover="manual", top layer) and
 * role="tooltip". Opens after a short hover, or at once on keyboard focus; closes on pointer leave,
 * blur and Escape. The pointer can move onto the tooltip without it closing. Never takes focus.
 *
 * Adds its id to the target's aria-describedby, unless `label` is present: use `label` when the
 * tooltip only repeats the target's accessible name (an icon button's aria-label), so screen
 * readers don't announce it twice. Works on aria-disabled targets (e.g. "Locked by Show Lock");
 * natively disabled buttons receive no pointer or focus events, so use aria-disabled instead.
 */
class TcTooltip extends HTMLElement {
  static observedAttributes = ['for', 'label', 'placement'];

  #target = null;
  #showTimer = 0;
  #hideTimer = 0;
  #dismissed = false;
  #retry = 0;

  get target() {
    return this.#target;
  }
  get open() {
    return this.isConnected && this.matches(':popover-open');
  }

  connectedCallback() {
    if (!this.id) this.id = uid('tc-tooltip');
    this.setAttribute('role', 'tooltip');
    if (!this.hasAttribute('popover')) this.setAttribute('popover', 'manual');
    this.addEventListener('pointerenter', this.#onTooltipEnter);
    this.addEventListener('pointerleave', this.#onLeave);
    this.#bind();
  }

  disconnectedCallback() {
    cancelAnimationFrame(this.#retry);
    this.removeEventListener('pointerenter', this.#onTooltipEnter);
    this.removeEventListener('pointerleave', this.#onLeave);
    this.#unbind();
    this.hide();
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (!this.isConnected || oldValue === newValue) return;
    if (name === 'placement') {
      if (this.open) this.#position();
      return;
    }
    this.#unbind();
    this.#bind();
  }

  /** Open now, positioned next to the target. */
  show() {
    clearTimeout(this.#showTimer);
    clearTimeout(this.#hideTimer);
    if (!this.#target || !this.isConnected) return;
    if (!this.open) {
      this.showPopover();
      document.addEventListener('keydown', this.#onKeydown, true);
      window.addEventListener('scroll', this.#reposition, true);
      window.addEventListener('resize', this.#reposition);
    }
    this.#position();
  }

  /** Close now. */
  hide() {
    clearTimeout(this.#showTimer);
    clearTimeout(this.#hideTimer);
    document.removeEventListener('keydown', this.#onKeydown, true);
    window.removeEventListener('scroll', this.#reposition, true);
    window.removeEventListener('resize', this.#reposition);
    if (this.open) this.hidePopover();
  }

  #bind() {
    const id = this.getAttribute('for');
    const target = id
      ? (this.getRootNode().getElementById?.(id) ?? document.getElementById(id))
      : null;
    if (!target) {
      // The target may be inserted after the tooltip; look once more on the next frame.
      if (id)
        this.#retry = requestAnimationFrame(
          () => this.isConnected && !this.#target && this.#bind(),
        );
      return;
    }
    this.#target = target;
    target.addEventListener('pointerenter', this.#onTargetEnter);
    target.addEventListener('pointerleave', this.#onLeave);
    target.addEventListener('pointerdown', this.#onPointerdown);
    target.addEventListener('focusin', this.#onFocusin);
    target.addEventListener('focusout', this.#onFocusout);
    if (!this.hasAttribute('label')) {
      const ids = (target.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
      if (!ids.includes(this.id))
        target.setAttribute('aria-describedby', [...ids, this.id].join(' '));
    }
  }

  #unbind() {
    const target = this.#target;
    if (!target) return;
    target.removeEventListener('pointerenter', this.#onTargetEnter);
    target.removeEventListener('pointerleave', this.#onLeave);
    target.removeEventListener('pointerdown', this.#onPointerdown);
    target.removeEventListener('focusin', this.#onFocusin);
    target.removeEventListener('focusout', this.#onFocusout);
    const ids = (target.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter((i) => i && i !== this.id);
    if (ids.length) target.setAttribute('aria-describedby', ids.join(' '));
    else target.removeAttribute('aria-describedby');
    this.#target = null;
  }

  #onTargetEnter = (event) => {
    if (event.pointerType === 'touch') return;
    clearTimeout(this.#hideTimer);
    if (this.open || this.#dismissed) return;
    clearTimeout(this.#showTimer);
    this.#showTimer = setTimeout(() => this.show(), SHOW_DELAY);
  };

  #onTooltipEnter = () => clearTimeout(this.#hideTimer);

  #onLeave = (event) => {
    clearTimeout(this.#showTimer);
    const to = event.relatedTarget;
    if (to && (this.contains(to) || this.#target?.contains(to))) return;
    this.#dismissed = false;
    if (this.#target?.matches(':focus-visible')) return;
    clearTimeout(this.#hideTimer);
    this.#hideTimer = setTimeout(() => this.hide(), HIDE_GRACE);
  };

  // Operating the control means the hint has done its job; don't reopen until the pointer leaves.
  #onPointerdown = () => {
    this.#dismissed = true;
    this.hide();
  };

  #onFocusin = () => {
    // Only keyboard focus opens it immediately; a mouse click focuses without :focus-visible.
    if (this.#target?.matches(':focus-visible')) {
      this.#dismissed = false;
      this.show();
    }
  };

  #onFocusout = () => {
    this.#dismissed = false;
    this.hide();
  };

  // Escape dismisses without moving focus. Not swallowed: an open dialog still sees it too.
  #onKeydown = (event) => {
    if (event.key !== 'Escape') return;
    this.#dismissed = true;
    this.hide();
  };

  #reposition = () => {
    if (this.open) this.#position();
  };

  #position() {
    const target = this.#target;
    if (!target) return;
    const t = target.getBoundingClientRect();
    const own = this.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const gap = parseFloat(getComputedStyle(this).getPropertyValue('--_offset')) || 0;
    const rtl = getComputedStyle(target).direction === 'rtl';

    const requested = FLIP[this.getAttribute('placement')] ? this.getAttribute('placement') : 'top';
    const physical = (p) =>
      p === 'start' ? (rtl ? 'right' : 'left') : p === 'end' ? (rtl ? 'left' : 'right') : p;
    const fits = {
      top: t.top - gap - own.height >= 0,
      bottom: t.bottom + gap + own.height <= vh,
      left: t.left - gap - own.width >= 0,
      right: t.right + gap + own.width <= vw,
    };
    let placement = requested;
    if (!fits[physical(requested)] && fits[physical(FLIP[requested])]) placement = FLIP[requested];
    const side = physical(placement);

    let x;
    let y;
    if (side === 'top' || side === 'bottom') {
      x = t.left + t.width / 2 - own.width / 2;
      y = side === 'top' ? t.top - gap - own.height : t.bottom + gap;
    } else {
      x = side === 'left' ? t.left - gap - own.width : t.right + gap;
      y = t.top + t.height / 2 - own.height / 2;
    }
    // Keep it on screen, one offset clear of the viewport edge.
    x = Math.max(gap, Math.min(x, vw - own.width - gap));
    y = Math.max(gap, Math.min(y, vh - own.height - gap));
    this.style.left = `${Math.round(x)}px`;
    this.style.top = `${Math.round(y)}px`;
    this.dataset.placement = placement;
  }
}

define('tc-tooltip', TcTooltip);

}
window.TouchstoneCommandUI = Object.freeze({ formatShortcut, version: "0.3.0-preview.2" });
})();
