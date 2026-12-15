import { AppState } from '../src/data/appState';
import { TabletApi } from '../src/data/api';
import { parseRoleBook } from '../src/data/models';
import { readerPaging } from '../src/data/readerPaging';
import { ReaderNotes } from '../src/data/readerNotes';

function stateAt(opened: number, page: number, flag: unknown = 1) {
  const app = new AppState();
  app.book = parseRoleBook({ coverPageOffset: flag, sourcePageCount: 6 });
  app.rolePageCount = 6;
  app.page = page;
  app.openedPages = opened;
  return app;
}

describe('R6 封面不占正文位置，旧档及笔迹仍引用原件', () => {
  test.each([0, 1])('原件已开 %i：下一页只请求一次正文 1，不允许跳过', async (oldOpened) => {
    const app = stateAt(oldOpened, 1);
    const sent: string[] = [];
    app.api = new TabletApi('http://pc/', 'device', async url => {
      const path = new URL(url).pathname;
      if (path.includes('/open/')) sent.push(path);
      const text = JSON.stringify(path.includes('/open/') ? { opened: true, openedPages: 2 } :
        { coverPageOffset: 1, sourcePageCount: 6, openedPages: 2 });
      return { status: 200, text: async () => text, headers: { get: () => 'application/json' },
        arrayBuffer: async () => new TextEncoder().encode(text).buffer };
    });
    try {
      expect(readerPaging(app)).toMatchObject({ count: 5, opened: 0, current: 1 });
      expect(app.openPage(2)).toBe(false);
      await new Promise<void>((resolve, reject) => {
        expect(app.openPage(1, resolve, () => reject(new Error('拆封失败')))).toBe(true);
      });
      expect(sent).toEqual(['/tablet/role/open/2']);
      expect(app.openedPages).toBe(2);
      expect(readerPaging(app).opened).toBe(1);
      expect(app.openPage(1)).toBe(false);
      expect(app.openPage(3)).toBe(false);
    } finally { app.dispose(); }
  });

  test('多次恢复保持同一纸页，封面旧笔迹不挪到首张正文；手册与真相不偏移', () => {
    const app = stateAt(5, 4);
    const notes = new ReaderNotes();
    notes.setShowcaseInMemory(true);
    notes.selectTool('pen');
    for (const n of [1, 4]) {
      notes.beginStroke(n, n, 2, 20, 20);
      notes.extendStroke(n + 2, 3, 20, 20);
      notes.endStroke();
    }
    const before = JSON.stringify([notes.strokesFor(1), notes.strokesFor(4)]);
    expect(notes.strokesFor(4)).toHaveLength(1);
    for (let reload = 0; reload < 3; reload++) {
      const { count, opened, current, sourcePage } = readerPaging(app);
      expect([count, opened, current]).toEqual([5, 4, 3]);
      expect(sourcePage(current)).toBe(4);
      expect(notes.strokesFor(sourcePage(1))).toHaveLength(0);
      expect(JSON.stringify([notes.strokesFor(1), notes.strokesFor(sourcePage(current))])).toBe(before);
      expect(readerPaging(app, 'handbook').sourcePage(1)).toBe(1);
      expect(readerPaging(app, 'truth').sourcePage(1)).toBe(1);
    }
    expect(app.page).toBe(4);
    expect(app.openedPages).toBe(5);
    notes.dispose();
    app.dispose();
  });

  test.each([0, -1, 2, '1', true, null])('没有有效偏移时不凭封面图标猜测：%p', (flag) => {
    const app = stateAt(3, 2, flag);
    expect(readerPaging(app)).toMatchObject({ count: 6, opened: 3, current: 2 });
    expect(readerPaging(app).sourcePage(1)).toBe(1);
    app.dispose();
  });
});
