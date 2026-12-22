import { BOARD_HOME, nextBoardSpot } from '../src/components/boardConstants';
import { PersonalBoardStore } from '../src/data/personalBoardStore';
import { ReaderNotes } from '../src/data/readerNotes';

jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async () => null),
  setPref: jest.fn(async () => {}),
  removePref: jest.fn(async () => {}),
  getAllPrefKeys: jest.fn(async () => []),
}));

test('新贴的东西挨着往右排，一行满了另起一行，不盖住已有的', () => {
  expect(nextBoardSpot([], 200)).toEqual(BOARD_HOME);
  const placed: { x: number; y: number; width: number; height: number }[] = [];
  for (let i = 0; i < 12; i++) placed.push({ ...nextBoardSpot(placed, 200), width: 200, height: i % 2 ? 260 : 80 });
  expect(new Set(placed.map(r => r.y)).size).toBe(3);
  for (const a of placed) for (const b of placed) {
    if (a === b) continue;
    expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
  }
});

test('我的黑板圈起来一起挪：字和笔迹都动，撤销一次全回去，重做再过来', async () => {
  const notes = new ReaderNotes();
  await notes.bind('sess-move', 'role-a', 'dev-1', 1);
  const board = new PersonalBoardStore(notes);
  await board.bind('sess-move', 'role-a', 1);
  const box = board.addTextBox({ text: '甲', page: 1, x: 100, y: 100, width: 200, height: 80 })!;
  const loose = board.commitStroke({ color: '#fff', width: 3, points: [{ x: 500, y: 500 }, { x: 540, y: 520 }] })!;
  const stay = board.commitStroke({ color: '#fff', width: 3, points: [{ x: 900, y: 900 }, { x: 940, y: 920 }] })!;
  const now = () => {
    const entry = notes.entries.find(e => e.id === box.id)!;
    return [entry.boardX, entry.boardY, ...[loose, stay].map(s => board.strokes.find(x => x.id === s.id)!.points[0]!.x)];
  };

  expect(board.moveSelection({ entryIds: [box.id], strokeIds: [loose.id] }, 30, -20)).toBe(true);
  expect(now()).toEqual([130, 80, 530, 900]);
  board.undo();
  expect(now()).toEqual([100, 100, 500, 900]);
  board.redo();
  expect(now()).toEqual([130, 80, 530, 900]);
});
