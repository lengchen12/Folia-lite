import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repo = path.resolve(__dirname, '..', '..', '..');

describe('release layout gate', () => {
    it('passes on this tree', () => {
        const result = execFileSync(
            process.execPath,
            [path.join(repo, 'tools', 'check-release-layout.mjs')],
            { cwd: repo, encoding: 'utf8' },
        );
        expect(result).toContain('通过');
    });
});
