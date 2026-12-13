import type { ClueCard } from '../src/data/models';
import {
  computeGroupedGridCardOffsets,
  computeLandscapeRoleCardSize,
  computeWallCardX,
  computeWallLayout,
  layoutGroupedGridSections,
  layoutJustifiedGridRows,
  WALL_CARD_GAP,
  WALL_SIDE_SCALE,
} from '../src/utils/cardsLayout';

function makeCard(
  cardId: string,
  frontWidth: number,
  frontHeight: number,
  overrides: Partial<ClueCard> = {},
): ClueCard {
  return {
    cardId,
    groupName: '现场',
    sourceOrder: 1,
    displayName: cardId,
    isAvailable: true,
    hasBack: true,
    frontWidth,
    frontHeight,
    ...overrides,
  } as ClueCard;
}

describe('线索墙布局纯函数 computeWallLayout / computeWallCardX', () => {
  test('任意横竖混排与超宽卡组合下相邻卡永不重叠', () => {
    const cards = [
      makeCard('land-1', 1500, 1000), // 3:2 横卡
      makeCard('port-1', 800, 1200),  // 2:3 竖卡
      makeCard('sq-1', 1000, 1000),   // 1:1 方卡
      makeCard('wide-1', 3000, 1000), // 3:1 超宽卡
      makeCard('port-2', 700, 1400),  // 1:2 竖卡
      makeCard('land-2', 1600, 900),  // 16:9 横卡
    ];
    const cardH = 330;
    const stageW = 900;
    const layout = computeWallLayout(cards, cardH, stageW, WALL_SIDE_SCALE, WALL_CARD_GAP);

    // 超宽卡宽度按舞台宽度封顶，高度等比缩小
    expect(layout.w[3]!).toBeLessThanOrEqual(stageW * 0.72 + 0.01);
    expect(layout.h[3]!).toBeLessThan(cardH);

    // 在各个整数中心位与中间滑动位 p 下检查所有相邻卡不重叠
    const samplePositions = [0, 0.35, 1, 1.5, 2, 2.75, 3, 3.2, 4, 4.8, 5];
    for (const p of samplePositions) {
      for (let j = 0; j < cards.length - 1; j++) {
        const xA = computeWallCardX(p, j, layout.w, layout.P, WALL_SIDE_SCALE, WALL_CARD_GAP);
        const xB = computeWallCardX(p, j + 1, layout.w, layout.P, WALL_SIDE_SCALE, WALL_CARD_GAP);
        const scaleA = Math.max(WALL_SIDE_SCALE, 1 - Math.min(1, Math.abs(j - p)) * (1 - WALL_SIDE_SCALE));
        const scaleB = Math.max(WALL_SIDE_SCALE, 1 - Math.min(1, Math.abs(j + 1 - p)) * (1 - WALL_SIDE_SCALE));
        const rightEdgeA = xA + (layout.w[j]! * scaleA) / 2;
        const leftEdgeB = xB - (layout.w[j + 1]! * scaleB) / 2;
        expect(leftEdgeB - rightEdgeA).toBeGreaterThanOrEqual(WALL_CARD_GAP - 0.5);
      }
    }
  });
});

describe('等高行排版纯函数 layoutJustifiedGridRows', () => {
  test('同排等高、真实比例占宽、非末行撑满且末行不强行拉伸', () => {
    const cards = [
      makeCard('c1', 1500, 1000), // 1.5
      makeCard('c2', 800, 1200),  // 0.667
      makeCard('c3', 1000, 1000), // 1.0
      makeCard('c4', 1500, 1000), // 1.5
      makeCard('c5', 800, 1200),  // 0.667
    ];
    const containerW = 800;
    const targetH = 200;
    const gap = 20;
    const rows = layoutJustifiedGridRows(cards, containerW, targetH, gap);

    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx]!;
      const totalWidth =
        row.items.reduce((sum, item) => sum + item.width, 0) + gap * Math.max(0, row.items.length - 1);
      for (const item of row.items) {
        expect(item.height).toBeCloseTo(row.height, 4);
        expect(item.width / item.height).toBeCloseTo(item.aspectRatio, 4);
      }
      if (rIdx < rows.length - 1) {
        // 非最后一行撑满容器宽
        expect(totalWidth).toBeCloseTo(containerW, 1);
      } else {
        // 最后一行保持目标行高，不强行拉满
        expect(row.height).toBeLessThanOrEqual(targetH + 0.01);
      }
    }
  });
});

describe('分组网格排版纯函数 layoutGroupedGridSections / computeGroupedGridCardOffsets', () => {
  test('按真实分组顺序独立排版，不跨组混排，不泄露不可用卡片', () => {
    const cards = [
      makeCard('b-1', 1500, 1000, { groupName: '第二轮环境线索', isAvailable: true }),
      makeCard('a-1', 1500, 1000, { groupName: '第一轮尸体线索', isAvailable: true }),
      makeCard('a-hidden', 1500, 1000, { groupName: '第一轮尸体线索', isAvailable: false }),
      makeCard('c-hidden', 1500, 1000, { groupName: '未解锁分组', isAvailable: false }),
      makeCard('b-2', 800, 1200, { groupName: '第二轮环境线索', isAvailable: true }),
      makeCard('a-2', 1000, 1000, { groupName: '第一轮尸体线索', isAvailable: true }),
    ];

    const sections = layoutGroupedGridSections(
      cards,
      ['第一轮尸体线索', '未解锁分组', '第二轮环境线索'],
      800,
      200,
      20,
    );

    expect(sections.map((s) => s.groupName)).toEqual(['第一轮尸体线索', '第二轮环境线索']);
    expect(sections[0]!.visibleCount).toBe(2);
    expect(sections[1]!.visibleCount).toBe(2);

    const renderedIds = sections.flatMap((s) => s.rows.flatMap((r) => r.items.map((i) => i.card.cardId)));
    expect(renderedIds).not.toContain('a-hidden');
    expect(renderedIds).not.toContain('c-hidden');

    for (const section of sections) {
      for (const row of section.rows) {
        expect(row.items.every((item) => item.card.groupName === section.groupName)).toBe(true);
      }
    }
  });

  test('各组首尾行独立封口：第一组短末行保持目标行高且不与第二组首行拼接', () => {
    const cards = [
      makeCard('g1-1', 1500, 1000, { groupName: '分组一' }),
      makeCard('g2-1', 1500, 1000, { groupName: '分组二' }),
      makeCard('g2-2', 1500, 1000, { groupName: '分组二' }),
    ];

    const sections = layoutGroupedGridSections(cards, ['分组一', '分组二'], 900, 200, 20);
    expect(sections).toHaveLength(2);
    expect(sections[0]!.rows).toHaveLength(1);
    expect(sections[0]!.rows[0]!.items.map((i) => i.card.cardId)).toEqual(['g1-1']);
    expect(sections[0]!.rows[0]!.height).toBeCloseTo(200, 4);
    expect(sections[1]!.rows[0]!.items.map((i) => i.card.cardId)).toEqual(['g2-1', 'g2-2']);
  });

  test('分组滚动定位 offsets 准确计入前置组高度、标题高度、行间距与组间距', () => {
    const cards = [
      makeCard('g1-1', 1500, 1000, { groupName: '分组一' }),
      makeCard('g1-2', 1500, 1000, { groupName: '分组一' }),
      makeCard('g1-3', 1500, 1000, { groupName: '分组一' }),
      makeCard('g2-1', 1500, 1000, { groupName: '分组二' }),
      makeCard('g2-2', 1500, 1000, { groupName: '分组二' }),
      makeCard('g2-3', 1500, 1000, { groupName: '分组二' }),
    ];
    // containerW = 620, targetH = 200, gap = 20 => natural w per 3:2 card = 300;
    // 2 cards fit per row (300+20+300=620), so each group has 2 rows (height 200 each).
    const sections = layoutGroupedGridSections(cards, ['分组一', '分组二'], 620, 200, 20);
    expect(sections[0]!.rows).toHaveLength(2);
    expect(sections[1]!.rows).toHaveLength(2);

    const offsets = computeGroupedGridCardOffsets(sections, {
      topPadding: 12,
      headerHeight: 32,
      headerMarginBottom: 14,
      rowGap: 20,
      sectionGap: 30,
    });

    // 分组一首行定位到分组一顶部 topPadding = 12，次行在 12 + (32+14) + 200 + 20 = 278
    expect(offsets.get('g1-1')).toBe(12);
    expect(offsets.get('g1-3')).toBe(278);

    // 分组一末行结束在 278 + 200 = 478；加组间距 30 => 分组二顶部 = 508
    expect(offsets.get('g2-1')).toBe(508);
    // 分组二次行 = 508 + (32+14) + 200 + 20 = 774
    expect(offsets.get('g2-3')).toBe(774);
  });

  test('选角页横屏角色卡尺寸按可用宽度与底部认领条安全距计算', () => {
    // 5 人 1194x834：可用宽度足够，封顶 196
    expect(computeLandscapeRoleCardSize(1194, 834, 5)).toEqual({ cardWidth: 196, cardHeight: 291 });
    // 6 人 1194x834：(1194 - 48 - 5*22) / 6 = 172.66 -> 172
    expect(computeLandscapeRoleCardSize(1194, 834, 6)).toEqual({ cardWidth: 172, cardHeight: 256 });
    // 5 人 1133x744：宽度算得 196，高度 291 仍小于 744 - 136 - 220 - 40 = 348
    expect(computeLandscapeRoleCardSize(1133, 744, 5)).toEqual({ cardWidth: 196, cardHeight: 291 });
  });
});
