import {
  computeAutoRowHeight,
  computeCellGeometry,
  PersonalTimelineStore,
  TIMELINE_AUTO_GROW_PAD,
  TIMELINE_DEFAULT_COL_W,
  TIMELINE_MIN_ROW_H,
  timelineCellKey,
} from '../src/data/personalTimelineStore';
import { getPref, setPref } from '../src/data/storage';

const mockStorage = new Map<string, string>();

jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
  setPref: jest.fn(async (key: string, val: string) => {
    mockStorage.set(key, val);
  }),
  removePref: jest.fn(async (key: string) => {
    mockStorage.delete(key);
  }),
  getAllPrefKeys: jest.fn(async () => Array.from(mockStorage.keys())),
}));

describe('时间线手写格 · 单格锚定（OneCellAnchor）与自动撑高', () => {
  beforeEach(() => {
    mockStorage.clear();
  });

  it('单格锚定完整闭环：拉长 → 拖宽第 1 列 → 第 2 列笔迹左缘随列边界平移 → 缩回逐笔等于拉长前 → 撤销回合并 → 重排回原格', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-anchor', 'role-a', 1);

    const t1 = store.insertTick({ label: '19:52' });
    const t2 = store.insertTick({ label: '20:05' });

    const s1 = store.addCellStroke('lane-me', t1.id, {
      color: '#f4f1e6',
      width: 2.6,
      points: [
        { x: 20, y: 40 },
        { x: 90, y: 48 },
      ],
    })!;
    const s2 = store.addCellStroke('lane-me', t2.id, {
      color: '#f5d76e',
      width: 2.6,
      points: [
        { x: 30, y: 60 },
        { x: 100, y: 72 },
      ],
    })!;

    const beforeS1 = JSON.parse(JSON.stringify(store.getCellStrokes('lane-me', t1.id)));
    const beforeS2 = JSON.parse(JSON.stringify(store.getCellStrokes('lane-me', t2.id)));

    // 1. 拉长到下一格（合并 t1 与 t2，只去中间竖线）
    expect(store.extendCellSpan('lane-me', t1.id)).toBe(true);
    expect(store.getCellSpan('lane-me', t1.id)).toBe(2);
    expect(store.getCellStrokes('lane-me', t2.id)).toHaveLength(0);
    const mergedStrokes = store.getCellStrokes('lane-me', t1.id);
    expect(mergedStrokes).toHaveLength(2);
    expect(mergedStrokes.find((s) => s.id === s1.id)?.anchorTickId).toBe(t1.id);
    expect(mergedStrokes.find((s) => s.id === s2.id)?.anchorTickId).toBe(t2.id);

    const geoBeforeResize = computeCellGeometry({
      ticks: store.getTicks(),
      startTickIndex: 0,
      span: 2,
      colWidths: store.getAllColWidths(),
      strokes: mergedStrokes,
    });
    const col2Before = geoBeforeResize.cols[1]!;
    const s2LeftBefore = col2Before.left + s2.points[0]!.x * col2Before.scale;
    expect(col2Before.left).toBe(TIMELINE_DEFAULT_COL_W);
    expect(col2Before.scale).toBe(1);
    expect(s2LeftBefore).toBe(TIMELINE_DEFAULT_COL_W + 30);

    // 2. 拖宽第 1 列（+100px）→ 第 2 列笔迹左缘精确平移 +100px，字不放大
    const newCol1W = TIMELINE_DEFAULT_COL_W + 100;
    expect(store.setColWidth(t1.id, newCol1W)).toBe(true);
    const geoAfterResize = computeCellGeometry({
      ticks: store.getTicks(),
      startTickIndex: 0,
      span: 2,
      colWidths: store.getAllColWidths(),
      strokes: store.getCellStrokes('lane-me', t1.id),
    });
    const col2After = geoAfterResize.cols[1]!;
    const s2LeftAfter = col2After.left + s2.points[0]!.x * col2After.scale;
    expect(col2After.left).toBe(newCol1W);
    expect(col2After.scale).toBe(1);
    expect(s2LeftAfter - s2LeftBefore).toBe(100);

    // 3. 缩回一格 → 逐笔等于拉长前
    expect(store.shrinkCellSpan('lane-me', t1.id)).toBe(true);
    expect(store.getCellSpan('lane-me', t1.id)).toBe(1);
    expect(store.getCellStrokes('lane-me', t1.id)).toEqual(beforeS1);
    expect(store.getCellStrokes('lane-me', t2.id)).toEqual(beforeS2);

    // 4. 撤销 → 回到合并状态
    expect(store.undo()).toBe(true);
    expect(store.getCellSpan('lane-me', t1.id)).toBe(2);
    expect(store.getCellStrokes('lane-me', t1.id)).toHaveLength(2);
    expect(store.getCellStrokes('lane-me', t2.id)).toHaveLength(0);

    // 5. 重排时间点 → 合并格自动拆回，笔迹回到各自原格
    expect(store.reorderTick(t2.id, 0)).toBe(true);
    expect(store.getTicks().map((t) => t.id)).toEqual([t2.id, t1.id]);
    expect(store.getCellSpan('lane-me', t1.id)).toBe(1);
    expect(store.getCellStrokes('lane-me', t1.id)).toEqual(beforeS1);
    expect(store.getCellStrokes('lane-me', t2.id)).toEqual(beforeS2);
  });

  it('列变窄时只缩小显示比例，原始笔画坐标不被修改', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-scale', 'role-a', 1);
    const t1 = store.insertTick({ label: '20:08' });
    store.addCellStroke('lane-me', t1.id, {
      color: '#f4f1e6',
      width: 2.6,
      points: [
        { x: 10, y: 30 },
        { x: 220, y: 30 },
      ],
    });

    store.setColWidth(t1.id, 130);
    const strokes = store.getCellStrokes('lane-me', t1.id);
    const geo = computeCellGeometry({
      ticks: store.getTicks(),
      startTickIndex: 0,
      span: 1,
      colWidths: store.getAllColWidths(),
      strokes,
    });
    expect(geo.cols[0]!.scale).toBeLessThan(1);
    expect(strokes[0]!.points[1]!.x).toBe(220);
  });

  it('写到底自动撑高：行高 = max(手动高度, 本行笔迹最低点 + 留白)', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-grow', 'role-a', 1);
    const t1 = store.insertTick({ label: '21:10' });
    store.addCellStroke('lane-me', t1.id, {
      color: '#f4f1e6',
      width: 4,
      points: [
        { x: 20, y: 30 },
        { x: 20, y: 260 },
      ],
    });

    const autoH = computeAutoRowHeight({
      laneId: 'lane-me',
      ticks: store.getTicks(),
      colWidths: store.getAllColWidths(),
      rowHeights: store.getAllRowHeights(),
      cellStrokes: store.getAllCellStrokes(),
      cellSpans: store.getAllCellSpans(),
    });
    expect(autoH).toBe(Math.ceil(264 + TIMELINE_AUTO_GROW_PAD));
    expect(autoH).toBeGreaterThan(TIMELINE_MIN_ROW_H);

    // 手动拖更高时，取手动高度
    store.setRowHeight('lane-me', 420);
    const manualWins = computeAutoRowHeight({
      laneId: 'lane-me',
      ticks: store.getTicks(),
      colWidths: store.getAllColWidths(),
      rowHeights: store.getAllRowHeights(),
      cellStrokes: store.getAllCellStrokes(),
      cellSpans: store.getAllCellSpans(),
    });
    expect(manualWins).toBe(420);
  });

  it('新增时间点无数量上限（>4 个可继续加，且与隔离键绑定持久化）', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-many', 'role-a', 1);
    for (let i = 1; i <= 12; i++) {
      store.insertTick({ label: `时间 ${i}` });
    }
    expect(store.getTicks()).toHaveLength(12);
    store.addCellStroke('lane-me', store.getTicks()[11]!.id, {
      color: '#7fb4ff',
      width: 2.6,
      points: [{ x: 18, y: 40 }, { x: 80, y: 40 }],
    });
    store.setColWidth(store.getTicks()[11]!.id, 300);

    // 换角色隔离：看不到上一角色的笔迹和尺寸
    await store.bind('sess-many', 'role-b', 1);
    expect(store.getTicks()).toHaveLength(0);
    expect(Object.keys(store.getAllCellStrokes())).toHaveLength(0);
    expect(Object.keys(store.getAllColWidths())).toHaveLength(0);

    // 切回原角色：完整恢复
    await store.bind('sess-many', 'role-a', 1);
    expect(store.getTicks()).toHaveLength(12);
    expect(store.getColWidth(store.getTicks()[11]!.id)).toBe(300);
    expect(store.getCellStrokes('lane-me', store.getTicks()[11]!.id)).toHaveLength(1);
  });

  it('旧存档兼容：无笔迹/尺寸字段的 v1 存档原样读出打字事件，不迁移成笔迹、不丢失', async () => {
    const legacyKey = 'localdm:personal-timeline:v1:sess-legacy::g1::role-a';
    const legacyPayload = {
      version: 1,
      ticks: [{ id: 't-old', label: '5/18 下午' }],
      lanes: [{ id: 'lane-me', roleId: 'role-a', name: '我', isSelf: true, isCustom: false, hidden: false }],
      events: [
        {
          id: 'ev-old',
          kind: 'event',
          laneIds: ['lane-me'],
          startTickId: 't-old',
          endTickId: 't-old',
          place: '学校',
          text: '旧的打字事件',
          sourceLabel: '角色本 12',
          sourcePage: 12,
          sourceRoleId: 'role-a',
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    };
    await setPref(legacyKey, JSON.stringify(legacyPayload));
    expect(await getPref(legacyKey)).not.toBeNull();

    const store = new PersonalTimelineStore();
    await store.bind('sess-legacy', 'role-a', 1);
    expect(store.getTicks()).toEqual(legacyPayload.ticks);
    expect(store.getEvents()).toEqual(legacyPayload.events);
    expect(store.getCellStrokes('lane-me', 't-old')).toHaveLength(0);
    expect(Object.keys(store.getAllCellStrokes())).toHaveLength(0);
    expect(timelineCellKey('lane-me', 't-old')).toBe('lane-me|t-old');
  });

  it('表头笔迹与自定义人名笔迹也进 undo/redo 命令栈', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-head', 'role-a', 1);
    const t1 = store.insertTick({ label: '' });
    const customLane = store.addCustomLane('教授')!;

    store.addTickStroke(t1.id, {
      color: '#f4f1e6',
      width: 2.6,
      points: [{ x: 12, y: 30 }, { x: 60, y: 30 }],
    });
    store.addLaneNameStroke(customLane.id, {
      color: '#edd19a',
      width: 2.6,
      points: [{ x: 16, y: 40 }, { x: 80, y: 40 }],
    });

    expect(store.getTickStrokes(t1.id)).toHaveLength(1);
    expect(store.getLaneNameStrokes(customLane.id)).toHaveLength(1);

    expect(store.undo()).toBe(true);
    expect(store.getLaneNameStrokes(customLane.id)).toHaveLength(0);
    expect(store.undo()).toBe(true);
    expect(store.getTickStrokes(t1.id)).toHaveLength(0);
    expect(store.redo()).toBe(true);
    expect(store.getTickStrokes(t1.id)).toHaveLength(1);
  });
});
