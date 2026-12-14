import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function source(path: string) {
  return readFileSync(join(__dirname, '../src/components', path + '.tsx'), 'utf8');
}
const sheet = source('ReadingSheet');

it('preserves inset clearance and actual touch bounds on both tablet presets', () => {
  expect(sheet).toMatch(/paddingBottom:\s*\d+\s*\+\s*insets\.bottom/);
  const close = sheet.match(/sclose:\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)/);
  const slop = sheet.match(/hitSlop=\{(\d+)\}\s+testID="rset-close-btn"/);
  expect(Math.min(Number(close?.[1]), Number(close?.[2])) + 2 * Number(slop?.[1])).toBeGreaterThanOrEqual(48);
  const size = sheet.match(/testID=\{'experience-' \+ format\}\s+style=\{\{ minHeight: (\d+), minWidth: (\d+)/);
  expect(Math.min(Number(size?.[1]), Number(size?.[2]))).toBeGreaterThanOrEqual(48);
  expect(sheet).toContain('accessibilityLabel={title}');
});

it('preserves outside dismissal, system back and a solid floor behind modal text', () => {
  const modal = source('GlassModal');
  expect(modal).toMatch(/<Pressable\b[^>]*style=\{StyleSheet\.absoluteFill\}[^>]*onPress=\{onClose\}/);
  expect(modal).toMatch(/useAndroidBack\([^)]{1,100}\(\) => \{ onClose\(\)/);
  expect(modal.match(/surfaceRole="modal"/g)).toHaveLength(2);
  const glass = source('GlassSurface');
  expect(glass).toContain("surfaceRole === 'modal' ? { backgroundColor: palette.panel }");
  expect(glass.match(/\{modalFloor\}/g)).toHaveLength(2);
});

it('preserves outside click and keyboard dismissal with focus return in the PC directory', () => {
  const pc = source('../../../pc-ui/src/ProductionShell');
  const begin = pc.indexOf('const onPointerDown');
  const directory = pc.slice(begin, pc.indexOf('window.removeEventListener', begin));
  expect(directory).toContain("window.addEventListener('pointerdown'");
  expect(directory).toContain("window.addEventListener('keydown'");
  expect(directory).toContain("'Escape'");
  expect(directory).toContain('indexTrigger.current?.focus()');
  expect(directory).toContain('lastJumpTriggerRef.current?.focus()');
});
