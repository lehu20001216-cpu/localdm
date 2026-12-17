import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { SingleSideCardCover } from '../src/components/SingleSideCardCover';

const { createRoot } = require('react-dom/client');

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    brass: '#C9A86A',
    ink: '#F4EFE6',
    ink3: '#9C9488',
  }),
}));

describe('SingleSideCardCover zero-spoiler fallback', () => {
  let dom: JSDOM;
  let container: HTMLElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    container = dom.window.document.getElementById('root')!;
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  it('renders safe fallback label and never leaks card.cardId when displayName is empty or whitespace', () => {
    const internalCardId = 'INTERNAL_SECRET_CLUE_ID_42';

    act(() => {
      root.render(
        <SingleSideCardCover
          card={{ cardId: internalCardId, displayName: '', groupName: '书房' }}
        />,
      );
    });
    expect(container.textContent).toContain('线索卡');
    expect(container.textContent).not.toContain(internalCardId);

    act(() => {
      root.render(
        <SingleSideCardCover
          card={{ cardId: internalCardId, displayName: '   \t\n  ', groupName: '书房' }}
        />,
      );
    });
    expect(container.textContent).toContain('线索卡');
    expect(container.textContent).not.toContain(internalCardId);

    act(() => {
      root.render(
        <SingleSideCardCover
          card={{ cardId: internalCardId, displayName: undefined as unknown as string, groupName: '书房' }}
        />,
      );
    });
    expect(container.textContent).toContain('线索卡');
    expect(container.textContent).not.toContain(internalCardId);
  });

  it('renders trimmed displayName when present and never leaks card.cardId', () => {
    const internalCardId = 'INTERNAL_SECRET_CLUE_ID_99';

    act(() => {
      root.render(
        <SingleSideCardCover
          card={{ cardId: internalCardId, displayName: '  泛黄的信纸  ', groupName: '客厅' }}
        />,
      );
    });
    expect(container.textContent).toContain('泛黄的信纸');
    expect(container.textContent).not.toContain(internalCardId);
  });
});
