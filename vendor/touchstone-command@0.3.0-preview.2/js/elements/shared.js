// Helpers shared by Touchstone Command custom elements. No network, no timers that drive show
// logic, no third-party imports: elements only render state and dispatch tc-* events.

let counter = 0;
/** Unique id for ARIA relationships. */
export const uid = (prefix = 'tc') => `${prefix}-${(++counter).toString(36)}`;

/** Define a custom element once (safe if the module is loaded twice). */
export function define(name, ctor) {
  if (typeof customElements !== 'undefined' && !customElements.get(name))
    customElements.define(name, ctor);
}

/** Dispatch a bubbling, composed tc-* event. Returns false if a listener called preventDefault(). */
export function emit(el, type, detail = {}, { cancelable = false } = {}) {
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
export function formatShortcut(combo, { platform } = {}) {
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
