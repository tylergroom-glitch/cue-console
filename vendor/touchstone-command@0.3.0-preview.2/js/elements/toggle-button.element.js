import { define, emit } from './shared.js';

/**
 * <tc-toggle-button pressed>
 *   <button class="tc-button" type="button">Loop</button>
 * </tc-toggle-button>
 *
 * Toggles aria-pressed on the inner button and emits a cancelable `tc-change` { pressed }.
 * Call event.preventDefault() to keep it controlled (the app then sets `pressed` itself).
 * Toggling a mode never executes a live command; the app decides what the mode means.
 */
export class TcToggleButton extends HTMLElement {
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
