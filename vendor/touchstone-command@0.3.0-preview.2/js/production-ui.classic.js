// Touchstone Command Design System — production-ui v0.3.0-preview.2. Generated; do not edit.
(() => {
'use strict';
{
/**
 * <tc-hold-confirm duration="1200" hint="Hold to end show">
 *   <button type="button" class="tc-production-button" data-command="stop">…</button>
 * </tc-hold-confirm>
 *
 * Hold-to-confirm for disruptive commands. A click on the inner button is swallowed (the app's
 * click listeners never see it) and only shows the hint. Holding the pointer, Space or Enter for
 * `duration` ms emits `tc-execute`; releasing early, leaving the button, losing focus or Esc emits
 * `tc-cancel` { reason }. `tc-hold` fires when a hold starts. The element reports intent only: the
 * app sends the command and shows the verified result elsewhere. The hold timer is interaction
 * feedback, never show logic.
 *
 * Attributes: duration (ms, default 1200, min 400) · hint (default "Hold to confirm") ·
 * data-placement="bottom" to show the hint below the button.
 */
const define = (name, ctor) => {
  if (typeof customElements !== 'undefined' && !customElements.get(name))
    customElements.define(name, ctor);
};
const emit = (el, type, detail = {}) =>
  el.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail }));
const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

class TcHoldConfirm extends HTMLElement {
  static observedAttributes = ['hint'];

  #start = 0;
  #frame = 0;
  #done = 0;
  #via = null;
  #bar = null;
  #hint = null;
  #executed = false;

  get button() {
    return this.querySelector(':scope > button');
  }
  get duration() {
    const ms = Number(this.getAttribute('duration'));
    return Number.isFinite(ms) && ms >= 400 ? ms : 1200;
  }
  set duration(ms) {
    this.setAttribute('duration', String(ms));
  }
  /** True while a hold is in progress. */
  get holding() {
    return this.#via !== null;
  }

  connectedCallback() {
    const button = this.button;
    if (!button) return;
    if (!this.#bar) {
      this.#bar = document.createElement('span');
      this.#bar.className = 'tc-hold-confirm__progress';
      this.#bar.setAttribute('aria-hidden', 'true');
      this.#hint = document.createElement('span');
      this.#hint.className = 'tc-hold-confirm__hint';
      this.#hint.setAttribute('role', 'status');
      this.#hint.id = `tc-hold-hint-${Math.random().toString(36).slice(2, 8)}`;
    }
    button.append(this.#bar);
    this.append(this.#hint);
    this.#syncHint();
    const described = (button.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    if (!described.includes(this.#hint.id))
      button.setAttribute('aria-describedby', [...described, this.#hint.id].join(' '));

    this.addEventListener('click', this.#onClick, true);
    this.addEventListener('pointerdown', this.#onPointerDown);
    this.addEventListener('pointerup', this.#onPointerEnd);
    this.addEventListener('pointercancel', this.#onPointerEnd);
    this.addEventListener('pointerleave', this.#onPointerEnd);
    this.addEventListener('contextmenu', this.#onContextMenu);
    this.addEventListener('keydown', this.#onKeyDown);
    this.addEventListener('keyup', this.#onKeyUp);
    this.addEventListener('focusout', this.#onFocusOut);
  }
  disconnectedCallback() {
    this.#cancel('disconnected', false);
    this.removeEventListener('click', this.#onClick, true);
    this.removeEventListener('pointerdown', this.#onPointerDown);
    this.removeEventListener('pointerup', this.#onPointerEnd);
    this.removeEventListener('pointercancel', this.#onPointerEnd);
    this.removeEventListener('pointerleave', this.#onPointerEnd);
    this.removeEventListener('contextmenu', this.#onContextMenu);
    this.removeEventListener('keydown', this.#onKeyDown);
    this.removeEventListener('keyup', this.#onKeyUp);
    this.removeEventListener('focusout', this.#onFocusOut);
  }
  attributeChangedCallback() {
    this.#syncHint();
  }

  /** Stop a hold in progress (e.g. the app locked the control). Emits tc-cancel. */
  cancel() {
    this.#cancel('cancelled');
  }

  #syncHint() {
    if (this.#hint) this.#hint.textContent = this.getAttribute('hint') || 'Hold to confirm';
  }
  #enabled() {
    const b = this.button;
    return Boolean(
      b &&
        !b.disabled &&
        b.getAttribute('aria-disabled') !== 'true' &&
        b.getAttribute('aria-busy') !== 'true',
    );
  }
  #onButton(event) {
    const b = this.button;
    return Boolean(b && b.contains(event.target));
  }

  // Swallow every click on the button: only a completed hold executes.
  #onClick = (event) => {
    if (!this.#onButton(event)) return;
    event.preventDefault();
    event.stopPropagation();
    // The click that ends a completed hold (pointerup, Space keyup) is not a short press.
    if (this.#executed) this.#executed = false;
    else if (!this.holding && this.#enabled()) this.toggleAttribute('data-hint', true);
  };
  #onContextMenu = (event) => {
    if (this.holding) event.preventDefault();
  };
  #onPointerDown = (event) => {
    if (!this.#onButton(event) || event.button !== 0 || !this.#enabled() || this.holding) return;
    this.#begin('pointer');
  };
  #onPointerEnd = (event) => {
    if (this.#via !== 'pointer') {
      if (event.type === 'pointerleave') this.removeAttribute('data-hint');
      return;
    }
    this.#cancel(event.type === 'pointerup' ? 'released' : 'left');
  };
  #onKeyDown = (event) => {
    if (event.key === 'Escape' && this.holding) {
      event.preventDefault();
      this.#cancel('escape');
      return;
    }
    if ((event.key !== ' ' && event.key !== 'Enter') || !this.#onButton(event)) return;
    event.preventDefault();
    if (event.repeat || this.holding || !this.#enabled()) return;
    this.#begin(event.key);
  };
  #onKeyUp = (event) => {
    if (event.key === this.#via) {
      event.preventDefault();
      this.#cancel('released');
    }
  };
  #onFocusOut = () => {
    if (this.#via && this.#via !== 'pointer') this.#cancel('blur');
    this.removeAttribute('data-hint');
  };

  #begin(via) {
    this.#via = via;
    this.#executed = false;
    this.#start = performance.now();
    this.removeAttribute('data-hint');
    this.toggleAttribute('data-holding', true);
    emit(this, 'tc-hold', { duration: this.duration });
    const steps = reducedMotion() ? 4 : 0;
    const tick = (now) => {
      let p = Math.min(1, (now - this.#start) / this.duration);
      if (steps) p = Math.floor(p * steps) / steps;
      this.style.setProperty('--_progress', String(p));
      if (this.holding) this.#frame = requestAnimationFrame(tick);
    };
    this.#frame = requestAnimationFrame(tick);
    // Completion runs on a timeout, not the frame loop, so a throttled window still completes.
    this.#done = setTimeout(() => this.#complete(), this.duration);
  }
  #reset() {
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#done);
    this.#via = null;
    this.removeAttribute('data-holding');
    this.style.setProperty('--_progress', '0');
  }
  #complete() {
    if (!this.holding) return;
    this.#reset();
    this.#executed = true;
    if (this.#enabled()) emit(this, 'tc-execute', { duration: this.duration });
  }
  #cancel(reason, notify = true) {
    if (!this.holding) return;
    const held = performance.now() - this.#start;
    this.#reset();
    this.toggleAttribute('data-hint', reason === 'released');
    if (notify) emit(this, 'tc-cancel', { reason, held: Math.round(held) });
  }
}

define('tc-hold-confirm', TcHoldConfirm);

}
window.TouchstoneCommandProductionUI = Object.freeze({ version: "0.3.0-preview.2" });
})();
