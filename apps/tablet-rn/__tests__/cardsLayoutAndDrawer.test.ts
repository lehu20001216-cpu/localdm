import type { ClueCard } from '../src/data/models';
import {
  computeWallCardX,
  computeWallLayout,
  layoutJustifiedGridRows,
  WALL_CARD_GAP,
  WALL_SIDE_SCALE,
} from '../src/utils/cardsLayout';
import { shouldDismissDrawerSwipe } from '../src/data/drawerTab';

function makeCard(cardId: string, frontWidth: number, frontHeight: number): ClueCard {
  return {
    cardId,
    groupName: '现场',
    sourceOrder: 1,
    displayName: cardId,
    isAvailable: true,
    hasBack: true,
    frontWidth,
    frontHeight,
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

describe('抽屉右滑关闭判定 shouldDismissDrawerSwipe', () => {
  test('向右滑动超过宽度 30% 或速度大于 500 时关闭，其余情况不关闭', () => {
    expect(shouldDismissDrawerSwipe(220, 100, 400)).toBe(true);
    expect(shouldDismissDrawerSwipe(180, 400, 400)).toBe(true);
    expect(shouldDismissDrawerSwipe(40, 550, 400)).toBe(true);
    expect(shouldDismissDrawerSwipe(100, 400, 400)).toBe(false);
    expect(shouldDismissDrawerSwipe(-120, -1200, 400)).toBe(false);
    expect(shouldDismissDrawerSwipe(0, 1200, 400)).toBe(false);
  });

  test('SideDrawer 右滑关闭手势仅配置右向 activeOffsetX(18)，右滑超过 18px 激活、左滑不激活', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const src = fs.readFileSync(
      path.resolve(__dirname, '../src/components/SideDrawer.tsx'),
      'utf8',
    ) as string;
    const closePanMatch = src.match(/const closePan\s*=\s*Gesture\.Pan\(\)([\s\S]*?)\.failOffsetY/);
    expect(closePanMatch).not.toBeNull();
    expect(closePanMatch![1]).toContain('.activeOffsetX(18)');
    expect(closePanMatch![1]).not.toContain('activeOffsetX([18');
  });
});
