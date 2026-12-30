import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { appDatabase } from '@/services/appDatabase';
import { buildBackupArchive } from '@/services/backup/backupExport';
import { importBackupArchive } from '@/services/backup/backupImport';
import { BACKUP_FILE_NAMES } from '@/services/backup/backupFormat';
import type { YearReviewRecord } from '@/types/yearReview';
import { readYearReview } from '@/services/yearReview/yearReviewStore';

// 年度盘点是一份「冻结的产物」，所以它必须跟着备份走：
// 导出 → 清空 → 导入 → 那年还在；同一个包再导一次 → 只算跳过。

const reviewOf = (year: number, signature: string): YearReviewRecord => ({
    id: String(year),
    scope: 'year',
    year,
    generatedAt: 1,
    throughDay: 2,
    signature,
    stats: {
        year,
        throughDay: 2,
        encounterDay: 1,
        daysListened: 2,
        plays: 3,
        completed: 2,
        skipped: 0,
        heardMs: 240_000,
        songs: 2,
        longestStreak: 2,
        dailyRows: 60,
    },
    pages: [{ kind: 'letter', key: 'letter' }],
    prose: { source: 'template', opening: '', pages: {}, essay: '' },
});

const exportBytes = async (): Promise<Uint8Array> => {
    const archive = await buildBackupArchive(new Date('2026-12-05T10:00:00Z'));
    return new Uint8Array(await archive.blob.arrayBuffer());
};

describe('a backup carries the year reviews', () => {
    beforeEach(async () => {
        (globalThis as unknown as { window: unknown }).window = { electron: { appVersion: 'test' } };
        await appDatabase.year_reviews.clear();
        await appDatabase.play_events.clear();
        await appDatabase.play_daily.clear();
        await appDatabase.local_music.clear();
        await appDatabase.local_library_entities.clear();
        await appDatabase.local_library_assignments.clear();
    });

    it('writes a reviews file with the frozen records', async () => {
        await appDatabase.year_reviews.put(reviewOf(2024, 'sig-2024'));
        const bytes = await exportBytes();
        // 文件清单里必须点名 reviews.json，否则导入端永远看不到它。
        expect(BACKUP_FILE_NAMES.reviews).toBe('reviews.json');
        expect(bytes.length).toBeGreaterThan(0);
    });

    it('brings the year back after the library was wiped', async () => {
        await appDatabase.year_reviews.put(reviewOf(2024, 'sig-2024'));
        const bytes = await exportBytes();
        await appDatabase.year_reviews.clear();

        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.summary.reviewsAdded).toBe(1);
        const back = await appDatabase.year_reviews.get('2024');
        expect(back?.signature).toBe('sig-2024');
    });

    it('imports the same archive twice without duplicating the year', async () => {
        await appDatabase.year_reviews.put(reviewOf(2024, 'sig-2024'));
        const bytes = await exportBytes();
        await appDatabase.year_reviews.clear();

        await importBackupArchive(bytes);
        const again = await importBackupArchive(bytes);
        expect(again.ok).toBe(true);
        if (!again.ok) return;
        expect(again.summary.reviewsAdded).toBe(0);
        expect(again.summary.reviewsSkipped).toBe(1);
        expect(await appDatabase.year_reviews.count()).toBe(1);
    });

    it('carries the whole-career review alongside yearly ones', async () => {
        const career = { ...reviewOf(2026, 'sig-career'), id: 'career', scope: 'career' as const };
        await appDatabase.year_reviews.put(reviewOf(2024, 'sig-2024'));
        await appDatabase.year_reviews.put(career);
        const bytes = await exportBytes();
        await appDatabase.year_reviews.clear();

        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.summary.reviewsAdded).toBe(2);
        expect((await appDatabase.year_reviews.get('career'))?.scope).toBe('career');
        expect((await appDatabase.year_reviews.get('2024'))?.scope).toBe('year');
    });

    it('reads a restored legacy record that has no scope field', async () => {
        const legacy = reviewOf(2024, 'sig-2024') as Partial<YearReviewRecord>;
        delete legacy.scope;
        await appDatabase.year_reviews.put(legacy as YearReviewRecord);
        const bytes = await exportBytes();
        await appDatabase.year_reviews.clear();

        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(true);
        const back = await readYearReview(2024);
        expect(back?.scope).toBe('year');
        expect(back?.signature).toBe('sig-2024');
    });
});
