import { AppState } from '../src/data/appState';

describe('手册与真相', () => {
  test('V1 手册与真相随时可切换、无锁', async () => {
    const state = new AppState();
    state.loadFixtures();
    expect(state.handbookPageCount).toBe(12);
    expect(state.truthUnlocked).toBe(true);
    expect(state.truthPageCount).toBe(6);

    state.setViewingTruthInHandbook(true);
    expect(state.viewingTruthInHandbook).toBe(true);
    state.setTruthPage(4);
    expect(state.truthPage).toBe(4);
    state.setViewingTruthInHandbook(false);
    expect(state.viewingTruthInHandbook).toBe(false);
    state.setHandbookPage(8);
    expect(state.handbookPage).toBe(8);
    state.dispose();
  });

});
