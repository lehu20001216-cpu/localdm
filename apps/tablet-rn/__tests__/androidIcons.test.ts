import { AppIcon, ANDROID_SF_SYMBOLS, type IconName } from '../src/components/AppIcon';

const names: IconName[] = ["pen","hl","eraser","undo","redo","trash","note","set","full","hide","mic","hand","send","stop","flip","zoom","check","pdf","off","seal","book","cards","chat","manual","draft","play","next","back","pause","reveal","restart","swap","vote","x","skip","all","chevLeft","chevRight","plus","search","grid","carousel","more"];

test('每个语义图标及安卓 SF Symbol 对照均有 SVG 图形', () => {
  expect(names).toHaveLength(43);
  for (const name of names) expect(AppIcon({ name }).props.children).not.toBeNull();
  for (const name of Object.values(ANDROID_SF_SYMBOLS)) {
    expect(names).toContain(name);
    expect(AppIcon({ name, preferNativeSymbol: false }).props.children).not.toBeNull();
  }
});
