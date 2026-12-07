// scripts/extract-design-css.mjs 的类型声明（抽取脚本本身是纯 ESM，不参与 app 构建）。
declare module '*extract-design-css.mjs' {
  export type CssRule = { selector: string; body: string; raw: string }
  export function repoRoot(): string
  export function designSourcePath(): string
  export function readDesignCss(): { text: string; firstLine: number; file: string }
  export function parseRules(css: string): CssRule[]
  export function renameSurface(selector: string): string
  export function generate(): { css: string; pcNames: Set<string>; keyframes: string[]; scope: Record<string, string> }
}
