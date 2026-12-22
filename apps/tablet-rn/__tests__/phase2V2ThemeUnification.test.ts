import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PALETTE } from '../src/features/minigames/shared/palette';
import { DIM, MARK } from '../src/v3/colors';

const SRC_ROOT = path.resolve(__dirname, '..', 'src');

function readSrc(rel: string): string {
  return readFileSync(path.join(SRC_ROOT, rel), 'utf8');
}

describe('Phase 2 V2 视觉母版统一与日夜双主题守卫', () => {
  it('小游戏的底色、字色和荧光笔色都取自第三版配色', () => {
    expect(PALETTE.bg).toBe(DIM.bg);
    expect(PALETTE.surface).toBe(DIM.sf);
    expect(PALETTE.ink).toBe(DIM.fg);
    expect(PALETTE.accent).toBe(MARK);
  });

  it('TimelineScreen 不再包含亮蓝裁切框或写死深灰弹层色值', () => {
    const src = readSrc('screens/TimelineScreen.tsx');
    expect(src).not.toMatch(/#4f9bff/i);
    expect(src).not.toMatch(/rgba\(\s*79\s*,\s*155\s*,\s*255/i);
    expect(src).not.toMatch(/rgba\(\s*44\s*,\s*48\s*,\s*46/i);
    expect(src).not.toMatch(/rgba\(\s*58\s*,\s*58\s*,\s*60/i);
    expect(src).not.toMatch(/#ff6b5e/i);
  });

  it('PersonalBoardPanel、PersonalBoardCanvas 与 SharedBoardCanvas 不再硬编码深色画板与浮层背景', () => {
    const personal = readSrc('components/PersonalBoardPanel.tsx');
    expect(personal).not.toMatch(/#151c19/i);
    expect(personal).not.toMatch(/#5f9e6e/i);
    expect(personal).not.toMatch(/rgba\(\s*18\s*,\s*25\s*,\s*22/i);

    const personalCanvas = readSrc('components/PersonalBoardCanvas.tsx');
    expect(personalCanvas).not.toMatch(/#151c19/i);
    expect(personalCanvas).not.toMatch(/rgba\(\s*28\s*,\s*38\s*,\s*34/i);
    expect(personalCanvas).not.toMatch(/rgba\(\s*20\s*,\s*26\s*,\s*23/i);
    expect(personalCanvas).not.toMatch(/#f3f1ec/i);
    expect(personalCanvas).not.toMatch(/#ebe7dc/i);

    const shared = readSrc('components/SharedBoardCanvas.tsx');
    expect(shared).not.toMatch(/#121816/i);
    expect(shared).not.toMatch(/#141b19/i);
    expect(shared).not.toMatch(/rgba\(\s*18\s*,\s*25\s*,\s*22/i);
    expect(shared).not.toMatch(/#ff8a7a/i);
  });

  it('AdminTakeoverModal 移除 Material 刺红并统一为 V2 语义警示色', () => {
    const src = readSrc('v2-pages/AdminTakeoverModal.tsx');
    expect(src).not.toMatch(/rgba\(\s*147\s*,\s*0\s*,\s*10/i);
    expect(src).not.toMatch(/#ffb4ab/i);
    expect(src).not.toMatch(/#9c2419/i);
  });

  it('MessageBodyMenu / CardRelatedRecordsSheet / FullscreenCardViewer 接入 resolveV2Colors 适配日夜双主题', () => {
    const bodyMenu = readSrc('components/MessageBodyMenu.tsx');
    expect(bodyMenu).toContain('resolveV2Colors');
    expect(bodyMenu).not.toMatch(/rgba\(\s*20\s*,\s*30\s*,\s*26/i);

    const sheet = readSrc('components/CardRelatedRecordsSheet.tsx');
    expect(sheet).toContain('resolveV2Colors');
    expect(sheet).not.toMatch(/rgba\(\s*18\s*,\s*26\s*,\s*22/i);
    // 补稿 12-19：「记下」改为文字按钮，可用时用强调色
    expect(sheet).toMatch(/noteDraft\.trim\(\)\.length\s*>\s*0\s*\?\s*accent\s*:\s*v2\.ink3/);

    const viewer = readSrc('components/FullscreenCardViewer.tsx');
    expect(viewer).toContain('resolveV2Colors');
    expect(viewer).not.toMatch(/rgba\(\s*20\s*,\s*29\s*,\s*25/i);
  });
});
