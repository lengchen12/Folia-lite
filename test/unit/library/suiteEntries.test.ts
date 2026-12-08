import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// test/unit/library/suiteEntries.test.ts
// suite 的 entry.ts 按源码文本检查（registry 用 eager glob 发现它们，谁碰 registry 谁就加载全部 entry）：
// - entry 不能静态 import 任何组件，组件一律 React.lazy(() => import('./…'))——entry 是被无条件加载的，
//   静态 import 组件等于把整套库界面拉进首页外壳；
// - stage（常驻舞台）同样必须是 React.lazy；
// - 不许有 barrel（index.ts）把整套 suite 侧面拉进来。

const ROOT = path.resolve(__dirname, '../../..');
const SUITES_DIR = 'src/library/suites';
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

const suiteIds = readdirSync(path.join(ROOT, SUITES_DIR), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name);
const entryOf = (suiteId: string) => `${SUITES_DIR}/${suiteId}/entry.ts`;

/** 静态的值导入（`import type` 不算，它在运行时不存在）。 */
const staticValueImports = (source: string) => [...source.matchAll(/^import\s[^;]*?from\s+'([^']+)';/gms)]
    .filter(match => !/^import\s+type\s/.test(match[0]))
    .map(match => match[1]);
const lazyImports = (source: string) => [...source.matchAll(/React\.lazy\(\s*\(\)\s*=>\s*import\(\s*'([^']+)'\s*\)/g)].map(match => match[1]);
const LAZY_IMPORT = /React\.lazy\(\s*\(\)\s*=>\s*import\(/;

/** manifest 里 stage 属性的值表达式（简写 `stage` 视为标识符 stage）。先去掉注释，免得把注释里的字样当成属性。 */
const stageValues = (source: string) => {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    return [...code.matchAll(/(?:^|[{,])\s*stage\s*(?::\s*([^,}\n]+))?\s*(?=[,}\n])/gm)]
        .map(match => (match[1] ?? 'stage').trim());
};

/** stage 的值是 React.lazy：内联的 lazy，或一个声明里带 lazy 动态 import 的 const。 */
const isLazyStageValue = (source: string, value: string) => {
    if (value.startsWith('React.lazy(')) return LAZY_IMPORT.test(value);
    if (!/^[A-Za-z_$][\w$]*$/.test(value)) return false;
    const declaration = source.split('\n').find(line => line.startsWith(`const ${value} `) || line.startsWith(`const ${value}:`));
    return Boolean(declaration && LAZY_IMPORT.test(declaration));
};

describe('library suite entries', () => {
    it('every suite folder has an entry, and bravais is the only one', () => {
        expect(suiteIds).toEqual(['bravais']);
        for (const suiteId of suiteIds) expect(existsSync(path.join(ROOT, entryOf(suiteId)))).toBe(true);
    });

    it('entries load their components lazily only', () => {
        for (const suiteId of suiteIds) {
            const source = read(entryOf(suiteId));
            // 只允许 react 本身；组件、转场、store 一律不静态 import。
            expect(staticValueImports(source), suiteId).toEqual(staticValueImports(source).filter(source => source === 'react'));
            expect(lazyImports(source).length, suiteId).toBeGreaterThan(0);
        }
    });

    it('stages are React.lazy', () => {
        for (const suiteId of suiteIds) {
            const source = read(entryOf(suiteId));
            for (const value of stageValues(source)) {
                expect(isLazyStageValue(source, value), `${suiteId}: stage ${value}`).toBe(true);
            }
        }
    });

    it('the stage check tells lazy stages from eager ones', () => {
        const lines = (...parts: string[]) => parts.join('\n');
        const lazy = [
            lines("const S = React.lazy(() => import('./Stage'));", "export default { id: 'x', stage: S, surfaces: {} };"),
            lines("const S = ON ? React.lazy(() => import('./Stage')) : undefined;", 'const m = {', '    stage: S,', '};'),
            lines('const m = {', "    stage: React.lazy(() => import('./Stage')),", '};'),
            lines("const stage = React.lazy(() => import('./Stage'));", 'const m = {', '    stage,', '};'),
        ];
        const eager = [
            lines('const S = () => null;', 'const m = {', '    stage: S,', '};'),
            lines('const S = React.memo(() => null);', 'const m = {', '    stage: S,', '};'),
            lines('const m = {', '    stage: () => null,', '};'),
            lines('const m = {', '    stage: ON ? S : undefined,', '};'),
            lines('const m = {', '    stage: Missing', '};'),
        ];
        for (const source of [...lazy, ...eager]) expect(stageValues(source), source).toHaveLength(1);
        for (const source of lazy) expect(isLazyStageValue(source, stageValues(source)[0]), source).toBe(true);
        for (const source of eager) expect(isLazyStageValue(source, stageValues(source)[0]), source).toBe(false);
        // 注释里的字样与别的属性不算 stage。
        expect(stageValues(lines('// stage: Eager,', '/* stage: Eager */', 'const m = { backstage: 1, stageName: 2 };'))).toEqual([]);
    });

    it('has no barrel files that would pull a suite in sideways', () => {
        const barrels = readdirSync(path.join(ROOT, 'src/library'), { recursive: true, withFileTypes: true })
            .filter(entry => entry.isFile() && /^index\.tsx?$/.test(entry.name));
        expect(barrels).toEqual([]);
    });
});
