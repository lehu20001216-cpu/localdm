import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

export interface UseWebModalA11yOptions {
  visible: boolean;
  onClose?: () => void;
  dismissible?: boolean;
  containerRef: React.RefObject<unknown>;
  initialFocusRef?: React.RefObject<unknown>;
}

interface ModalEntry {
  id: number;
  getContainer: () => HTMLElement | null;
  getOnClose: () => (() => void) | undefined;
  isDismissible: () => boolean;
  restoreInert: () => void;
  previousFocus: HTMLElement | null;
}

interface SavedInertState {
  count: number;
  hadInertAttr: boolean;
  inertProp: boolean;
  prevAriaHidden: string | null;
}

const modalStack: ModalEntry[] = [];
const inertRefCounts = new WeakMap<Element, SavedInertState>();
let nextModalId = 1;
let keydownBound = false;

const IGNORED_INERT_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT']);

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
  '[role="button"]:not([aria-disabled="true"]):not([tabindex="-1"])',
  '[role="tab"]:not([aria-disabled="true"]):not([tabindex="-1"])',
  '[role="radio"]:not([aria-disabled="true"]):not([tabindex="-1"])',
  '[role="checkbox"]:not([aria-disabled="true"]):not([tabindex="-1"])',
].join(', ');

function asHtmlElement(node: unknown): HTMLElement | null {
  if (!node || typeof node !== 'object') return null;
  const candidate = node as { nodeType?: unknown; querySelectorAll?: unknown; focus?: unknown };
  if (candidate.nodeType === 1 && typeof candidate.querySelectorAll === 'function') {
    return node as HTMLElement;
  }
  return null;
}

function isElementHidden(el: HTMLElement): boolean {
  if (el.hasAttribute('inert') || el.getAttribute('aria-hidden') === 'true') return true;
  if (el.getAttribute('aria-disabled') === 'true') return true;
  const style = el.style;
  if (style && (style.display === 'none' || style.visibility === 'hidden')) return true;
  let parent = el.parentElement;
  while (parent) {
    if (parent.hasAttribute('inert') || parent.getAttribute('aria-hidden') === 'true') return true;
    const pStyle = parent.style;
    if (pStyle && (pStyle.display === 'none' || pStyle.visibility === 'hidden')) return true;
    parent = parent.parentElement;
  }
  return false;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR));
  const result: HTMLElement[] = [];
  for (const node of nodes) {
    const el = asHtmlElement(node);
    if (!el) continue;
    const tabIndexAttr = el.getAttribute('tabindex');
    if (tabIndexAttr === '-1') continue;
    if (isElementHidden(el)) continue;
    result.push(el);
  }
  return result;
}

function applyInertToSiblings(container: HTMLElement): () => void {
  const doc = container.ownerDocument;
  if (!doc || !doc.body) return () => {};

  const affected: Element[] = [];
  let current: Element | null = container;

  while (current && current !== doc.body && current.parentElement) {
    const parent: Element = current.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === current) continue;
      if (IGNORED_INERT_TAGS.has(sibling.tagName)) continue;

      const existing = inertRefCounts.get(sibling);
      if (existing) {
        existing.count += 1;
      } else {
        const htmlSib = sibling as HTMLElement & { inert?: boolean };
        inertRefCounts.set(sibling, {
          count: 1,
          hadInertAttr: sibling.hasAttribute('inert'),
          inertProp: Boolean(htmlSib.inert),
          prevAriaHidden: sibling.getAttribute('aria-hidden'),
        });
        sibling.setAttribute('inert', '');
        try {
          htmlSib.inert = true;
        } catch {
          // Older WebKit or jsdom without inert property setter
        }
        sibling.setAttribute('aria-hidden', 'true');
      }
      affected.push(sibling);
    }
    current = parent;
  }

  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    for (const sibling of affected) {
      const state = inertRefCounts.get(sibling);
      if (!state) continue;
      state.count -= 1;
      if (state.count <= 0) {
        inertRefCounts.delete(sibling);
        const htmlSib = sibling as HTMLElement & { inert?: boolean };
        if (!state.hadInertAttr) {
          sibling.removeAttribute('inert');
        }
        try {
          htmlSib.inert = state.inertProp;
        } catch {
          // ignore
        }
        if (state.prevAriaHidden === null) {
          sibling.removeAttribute('aria-hidden');
        } else {
          sibling.setAttribute('aria-hidden', state.prevAriaHidden);
        }
      }
    }
  };
}

function getTopModal(): ModalEntry | undefined {
  if (modalStack.length === 0) return undefined;
  for (let i = modalStack.length - 1; i >= 0; i--) {
    const candidate = modalStack[i]!;
    const cEl = candidate.getContainer();
    const hasNestedChild = cEl
      ? modalStack.some((other) => {
          if (other === candidate) return false;
          const oEl = other.getContainer();
          return Boolean(oEl && cEl.contains(oEl));
        })
      : false;
    if (!hasNestedChild) return candidate;
  }
  return modalStack[modalStack.length - 1];
}

function handleDocumentKeyDown(event: KeyboardEvent) {
  const top = getTopModal();
  if (!top) return;

  if (event.key === 'Escape') {
    if (!top.isDismissible()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const onClose = top.getOnClose();
    if (onClose) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
    return;
  }

  if (event.key === 'Tab') {
    const container = top.getContainer();
    if (!container) return;
    const activeBefore = asHtmlElement(container.ownerDocument?.activeElement);
    activeBefore?.removeAttribute('data-localdm-auto-focus');
    const focusables = getFocusableElements(container);
    if (focusables.length === 0) {
      event.preventDefault();
      container.focus?.();
      return;
    }
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    const active = asHtmlElement(container.ownerDocument?.activeElement);

    if (event.shiftKey) {
      if (!active || active === first || !container.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else {
      if (!active || active === last || !container.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    }
  }
}

function syncKeydownListener() {
  if (typeof document === 'undefined') return;
  if (modalStack.length > 0 && !keydownBound) {
    document.addEventListener('keydown', handleDocumentKeyDown, true);
    keydownBound = true;
  } else if (modalStack.length === 0 && keydownBound) {
    document.removeEventListener('keydown', handleDocumentKeyDown, true);
    keydownBound = false;
  }
}

function applyProgrammaticFocus(el: HTMLElement) {
  el.setAttribute('data-localdm-auto-focus', '1');
  const clear = () => {
    el.removeAttribute('data-localdm-auto-focus');
    el.removeEventListener('blur', clear);
  };
  el.addEventListener('blur', clear);
  el.focus();
}

function focusInitialElement(container: HTMLElement, initialFocusEl: HTMLElement | null) {
  if (initialFocusEl && container.contains(initialFocusEl) && !isElementHidden(initialFocusEl)) {
    applyProgrammaticFocus(initialFocusEl);
    return;
  }
  const focusables = getFocusableElements(container);
  if (focusables.length > 0) {
    applyProgrammaticFocus(focusables[0]!);
  } else {
    container.focus?.();
  }
}

/**
 * Manages web modal accessibility:
 * - Shared modal stack so Escape dismisses only the topmost dismissible modal.
 * - Traps Tab / Shift+Tab inside the topmost modal.
 * - Moves initial focus into the modal and restores focus to the trigger on close.
 * - Marks background root/ancestor siblings `inert` + `aria-hidden="true"` while open.
 * No-op on native iOS/Android.
 */
export function useWebModalA11y({
  visible,
  onClose,
  dismissible = true,
  containerRef,
  initialFocusRef,
}: UseWebModalA11yOptions): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dismissibleRef = useRef(dismissible);
  dismissibleRef.current = dismissible;

  useEffect(() => {
    if (Platform.OS !== 'web' || !visible || typeof document === 'undefined') {
      return;
    }

    const previousFocus = asHtmlElement(document.activeElement);
    const id = nextModalId++;
    let restoreInert: () => void = () => {};

    const entry: ModalEntry = {
      id,
      getContainer: () => asHtmlElement(containerRef.current),
      getOnClose: () => onCloseRef.current,
      isDismissible: () => dismissibleRef.current,
      restoreInert: () => restoreInert(),
      previousFocus,
    };

    modalStack.push(entry);
    syncKeydownListener();

    const container = asHtmlElement(containerRef.current);
    if (container) {
      restoreInert = applyInertToSiblings(container);
      const initialEl = asHtmlElement(initialFocusRef?.current);
      const active = asHtmlElement(document.activeElement);
      if (!active || !container.contains(active)) {
        focusInitialElement(container, initialEl);
      }
    }

    return () => {
      const idx = modalStack.findIndex((item) => item.id === id);
      if (idx !== -1) {
        modalStack.splice(idx, 1);
      }
      restoreInert();
      syncKeydownListener();

      if (
        previousFocus &&
        typeof previousFocus.focus === 'function' &&
        (previousFocus.isConnected ?? document.contains(previousFocus))
      ) {
        previousFocus.focus();
      }
    };
  }, [visible, containerRef, initialFocusRef]);
}

/** Test-only helper to clear any leaked modal stack entries between Jest tests. */
export function _resetWebModalStackForTests(): void {
  while (modalStack.length > 0) {
    const entry = modalStack.pop();
    entry?.restoreInert();
  }
  syncKeydownListener();
}
