import { define, emit, uid } from './shared.js';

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
export class TcSearchInput extends HTMLElement {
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
