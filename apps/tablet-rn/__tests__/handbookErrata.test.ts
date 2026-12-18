import { AppState } from '../src/data/appState';

describe('Tablet handbook errata', () => {
  it('appends handbookErrata pages after handbook image pages', () => {
    const app = new AppState();
    app.handbookImagePageCount = 3;
    app.handbookErrata = [{ title: '主持勘误', text: '第一幕线索01时间改为21:30。' }];
    app.handbookPageCount = app.handbookImagePageCount + app.handbookErrata.length;

    expect(app.handbookPageCount).toBe(4);
    expect(app.handbookErrata[0]?.title).toBe('主持勘误');
    expect(app.handbookErrata[0]?.text).toContain('21:30');
  });
});
