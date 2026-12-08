import { describe, expect, it } from 'vitest';
import { buildLocalSourceRevision } from '@/services/playbackRecovery/sourceRevision';

// 来源修订用来让过期的缓存失效：本地歌按 id、大小与修改时间算。

describe('playback recovery source revisions', () => {
    it('uses local identity, size and modification time', () => {
        expect(buildLocalSourceRevision({ id: 'one', fileSize: 10, fileLastModified: 20 })).toBe('one:10:20');
    });
});
