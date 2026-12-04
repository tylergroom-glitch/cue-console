import { define, emit, uid } from './shared.js';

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
export class TcTabs extends HTMLElement {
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
