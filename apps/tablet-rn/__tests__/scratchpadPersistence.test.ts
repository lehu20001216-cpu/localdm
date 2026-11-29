import { AppState } from '../src/data/appState';
import { resetMemoryKeyValueStore } from '../src/data/storage';

describe('草稿页本局持久化', () => {
  beforeEach(() => {
    resetMemoryKeyValueStore();
  });

  test('恢复草稿页数、当前页和纸张样式，并隔离新一局', async () => {
    const state = new AppState();
    state.loadFixtures();
    state.myRoleId = 'role-1';
    await state.bindReaderNotes();

    state.addScratchpadPage();
    state.setScratchpadStyle(2, 'grid');

    await new Promise((resolve) => setTimeout(resolve, 0));

    const reopened = new AppState();
    reopened.loadFixtures();
    reopened.myRoleId = 'role-1';
    await reopened.bindReaderNotes();
    expect(reopened.scratchpadPageCount).toBe(2);
    expect(reopened.scratchpadPage).toBe(2);
    expect(reopened.scratchpadStyleFor(2)).toBe('grid');

    const nextGame = new AppState();
    nextGame.loadFixtures();
    nextGame.catalog = { ...nextGame.catalog, sessionId: 'session-next-game' };
    nextGame.myRoleId = 'role-1';
    await nextGame.bindReaderNotes();
    expect(nextGame.scratchpadPageCount).toBe(1);
    expect(nextGame.scratchpadPage).toBe(1);
    expect(nextGame.scratchpadStyleFor(2)).toBe('blank');

    state.dispose();
    reopened.dispose();
    nextGame.dispose();
  });

  test('切换到另一局再回来时保留两局各自的草稿页', async () => {
    const bindGame = async (sessionId: string) => {
      const state = new AppState();
      state.loadFixtures();
      state.catalog = { ...state.catalog, sessionId };
      state.myRoleId = 'role-1';
      await state.bindReaderNotes();
      return state;
    };

    const gameA = await bindGame('session-a');
    gameA.addScratchpadPage();
    gameA.addScratchpadPage();
    gameA.setScratchpadStyle(3, 'lined');

    const gameB = await bindGame('session-b');
    gameB.addScratchpadPage();
    gameB.setScratchpadStyle(2, 'grid');
    await new Promise((resolve) => setTimeout(resolve, 0));

    const backToB = await bindGame('session-b');
    backToB.resetScratchpad();
    await backToB.bindReaderNotes();
    expect(backToB.scratchpadPageCount).toBe(2);
    expect(backToB.scratchpadStyleFor(2)).toBe('grid');

    const backToA = await bindGame('session-a');
    expect(backToA.scratchpadPageCount).toBe(3);
    expect(backToA.scratchpadStyleFor(3)).toBe('lined');

    gameA.dispose();
    gameB.dispose();
    backToB.dispose();
    backToA.dispose();
  });
});
