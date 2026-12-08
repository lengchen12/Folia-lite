import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CREDENTIAL_WRITERS } from '../../../dev/dedicatus/credentialWriters.mjs';
import plugin from '../../../dev/dedicatus/eslint/plugin.mjs';
import { codeForMessage, toFindings } from '../../../dev/dedicatus/eslint/run.mjs';

// test/unit/dedicatus/eslintRules.test.ts
// Dedicatus 的 ESLint 部分：规则 id 和消息换成代码（不依赖 ESLint，单测任务里照常跑）；
// 项目约定规则（D412 图标库、D413 日志前缀、D414 只交 message、D604 凭据写入点）用 ESLint 的 RuleTester 跑，
// 需要隔离的 lint 环境（npm run lint:install），没装时跳过——CI 的 Lint 任务装了它，在那里跑。

const RUNTIME = path.resolve(__dirname, '../../../dev/dedicatus/lint/package.json');
type RuleTesterClass = {
    new (config: object): { run: (name: string, rule: unknown, tests: object) => void };
    describe: unknown;
    it: unknown;
    itOnly: unknown;
};

const hasRuntime = existsSync(path.resolve(__dirname, '../../../dev/dedicatus/lint/node_modules/eslint'));
/**
 * 装了 ESLint 隔离环境才注册这一组。不能用 describe.skipIf：vitest 跳过一组时仍会执行它的回调（为了收集里面的测试），
 * 回调开头解析 eslint 就会抛错。单测任务没装这个环境，这些用例在 CI 的 Lint 任务里跑。
 */
const describeWithLintRuntime = (name: string, body: () => Promise<void>) => {
    if (hasRuntime) describe(name, body);
    else describe.skip(name, () => { it.skip('需要先 npm run lint:install', () => undefined); });
};

describe('dedicatus eslint code mapping', () => {
    it('maps rule ids, code-prefixed messages and directive problems to codes', () => {
        expect(codeForMessage({ ruleId: '@typescript-eslint/no-floating-promises', message: 'x' })).toBe('D401');
        expect(codeForMessage({ ruleId: 'no-restricted-syntax', message: 'D410：不用系统 <select>' })).toBe('D410');
        expect(codeForMessage({ ruleId: '@typescript-eslint/no-unnecessary-boolean-literal-compare', message: 'x' })).toBe('D490');
        // 多余的条件判断单独编号，是 warning（2026-11-08）
        expect(codeForMessage({ ruleId: '@typescript-eslint/no-unnecessary-condition', message: 'x' })).toBe('D491');
        expect(codeForMessage({ ruleId: null, message: "Unused eslint-disable directive (no problems were reported from 'x')." })).toBe('D420');
        expect(codeForMessage({ ruleId: 'foo/bar', message: "Definition for rule 'foo/bar' was not found." })).toBe('D420');
        expect(codeForMessage({ ruleId: null, fatal: true, message: 'Parsing error' })).toBe('D004');
    });

    it('turns ESLint results into findings with repo-relative paths and stripped code prefixes', () => {
        const root = path.resolve('/repo');
        const findings = toFindings(root, [{
            filePath: path.join(root, 'src', 'a.tsx'),
            messages: [{ ruleId: 'no-restricted-syntax', message: 'D410：不用系统 <select>', line: 3, column: 5 }],
        }]);
        expect(findings).toEqual([{
            code: 'D410', file: 'src/a.tsx', line: 3, column: 5, rule: 'no-restricted-syntax',
            message: '不用系统 <select>', key: 'D410:src/a.tsx:3:5:no-restricted-syntax',
        }]);
    });
});

describe('dedicatus credential writers registry', () => {
    it('names only functions that still exist in the registered files', () => {
        const root = path.resolve(__dirname, '../../..');
        for (const [file, functions] of Object.entries(CREDENTIAL_WRITERS)) {
            const text = readFileSync(path.join(root, file), 'utf8');
            for (const name of Object.keys(functions)) {
                const defined = new RegExp(`(?:function\\s+|(?:const|let|var)\\s+)${name}\\b|^\\s*(?:async\\s+)?${name}\\s*\\(`, 'm');
                expect(defined.test(text), `${file} 里找不到登记的 ${name}`).toBe(true);
            }
        }
    });
});

// D604（凭据写入点）的用例随在线平台一起删掉了：那条规则服务的是「登录态写进会话对象」的场景，
// 这个 fork 没有登录、也没有平台目录，等于没有可测的写入点。规则本身仍在 plugin 里，将来加回带凭据的
// 通道时，照着 1c16a3f0 之前的历史把这一组用例拿回来即可。

describeWithLintRuntime('dedicatus eslint rules', async () => {
    const eslintEntry = createRequire(RUNTIME).resolve('eslint');
    // eslint 只装在隔离环境里，根目录的 tsc 解析不到它的类型：这里只描述用到的那一点。
    const { RuleTester } = await import(pathToFileURL(eslintEntry).href) as { RuleTester: RuleTesterClass };
    RuleTester.describe = describe;
    RuleTester.it = it;
    RuleTester.itOnly = it.only;
    const tester = new RuleTester({ languageOptions: { ecmaVersion: 'latest', sourceType: 'module' } });

    tester.run('dedicatus/no-icon-libraries', plugin.rules['no-icon-libraries'], {
        valid: ["import { Play } from 'lucide-react';", "import x from 'react';"],
        invalid: [
            { code: "import { FaPlay } from 'react-icons/fa';", errors: [{ messageId: 'forbidden' }] },
            { code: "import { IconPlayerPlay } from '@tabler/icons-react';", errors: [{ messageId: 'forbidden' }] },
            { code: "const icons = await import('@heroicons/react/24/solid');", errors: [{ messageId: 'forbidden' }] },
        ],
    });

    tester.run('dedicatus/log-module-prefix', plugin.rules['log-module-prefix'], {
        valid: [
            "console.warn('[Playback] 切歌失败', error);",
            'console.info(`[Omni] ${count} 首`);',
            'console.log(value);',
            'console.table(rows);',
            'console.log(`::error title=D102::${message}`);',
        ],
        invalid: [
            { code: "console.warn('切歌失败', error);", errors: [{ messageId: 'missing' }] },
            { code: 'console.error(`failed: ${x}`);', errors: [{ messageId: 'missing' }] },
            { code: "console.log('[ ] not a module');", errors: [{ messageId: 'missing' }] },
        ],
    });

    tester.run('dedicatus/log-error-object', plugin.rules['log-error-object'], {
        valid: [
            "try { run(); } catch (error) { console.warn('[A] failed', error); }",
            'try { run(); } catch (error) { const message = error.message; show(message); }',
            "console.warn('[A]', result.message);",
        ],
        invalid: [
            { code: "try { run(); } catch (error) { console.warn('[A] failed', error.message); }", errors: [{ messageId: 'messageOnly' }] },
            { code: 'try { run(); } catch (e) { console.error(`[A] failed: ${e.message}`); }', errors: [{ messageId: 'messageOnly' }] },
        ],
    });

});
