import { Platform } from 'react-native';

let injected = false;

export function ensureWebFonts(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.documentElement && document.documentElement.lang !== 'zh-CN') {
    document.documentElement.lang = 'zh-CN';
  }
  if (injected) return;
  injected = true;

  const head = document.head;
  if (!head) return;

  if (!document.querySelector('style[data-localdm-web-base]')) {
    const style = document.createElement('style');
    style.setAttribute('data-localdm-web-base', '1');
    style.textContent = `
      html, body, #root {
        font-family: "Noto Sans SC", system-ui, sans-serif;
        -webkit-font-smoothing: antialiased;
        user-select: none;
        -webkit-user-select: none;
      }
      input, textarea {
        user-select: text;
        -webkit-user-select: text;
      }
      :focus-visible {
        outline: 2px solid var(--localdm-focus-ring, #edd19a);
        outline-offset: 2px;
      }
      [role="button"]:focus:not(:focus-visible),
      [role="tab"]:focus:not(:focus-visible),
      button:focus:not(:focus-visible) {
        outline: none;
      }
      html:not([data-localdm-kbd="1"]) [data-localdm-auto-focus="1"]:focus {
        outline: none;
      }
      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after {
          animation-duration: .01ms !important;
          animation-iteration-count: 1 !important;
          transition-duration: .01ms !important;
          transition-delay: 0s !important;
        }
      }
    `;
    head.appendChild(style);
  }

  const rootEl = document.documentElement;
  if (rootEl && !rootEl.hasAttribute('data-localdm-modality-bound')) {
    rootEl.setAttribute('data-localdm-modality-bound', '1');
    document.addEventListener(
      'keydown',
      (e) => {
        if (
          e.key === 'Tab' ||
          e.key === 'Enter' ||
          e.key === ' ' ||
          e.key === 'Escape' ||
          e.key.startsWith('Arrow')
        ) {
          rootEl.setAttribute('data-localdm-kbd', '1');
        }
      },
      true,
    );
    const clearKbd = () => {
      rootEl.removeAttribute('data-localdm-kbd');
    };
    document.addEventListener('pointerdown', clearKbd, true);
    document.addEventListener('mousedown', clearKbd, true);
    document.addEventListener('touchstart', clearKbd, true);
  }
}

export function isWebReducedMotion(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
