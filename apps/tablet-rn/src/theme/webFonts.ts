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
}

export function isWebReducedMotion(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
