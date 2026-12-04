import { define, uid } from './shared.js';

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
export class TcTooltip extends HTMLElement {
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
