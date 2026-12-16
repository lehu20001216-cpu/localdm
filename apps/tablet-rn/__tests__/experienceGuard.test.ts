import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function source(path: string) {
  return readFileSync(join(__dirname, '../src/components', path + '.tsx'), 'utf8');
}

it('preserves outside dismissal, system back and the modal role for both surfaces', () => {
  const modal = source('GlassModal');
  expect(modal).toMatch(/<Pressable\b[^>]*style=\{StyleSheet\.absoluteFill\}[^>]*onPress=\{onClose\}/);
  expect(modal).toMatch(/useAndroidBack\([^)]{1,100}\(\) => \{ onClose\(\)/);
  expect(modal.match(/surfaceRole="modal"/g)).toHaveLength(2);
  // V4：实色遮底由 glassSurfaceAndModal 的渲染矩阵验证，不再要求某个局部 JSX 变量出现两次。
});
