import { define, emit } from './shared.js';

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
export class TcToggleGroup extends HTMLElement {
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
