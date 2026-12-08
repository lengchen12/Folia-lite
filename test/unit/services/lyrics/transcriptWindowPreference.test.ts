import { afterEach, describe, expect, it } from 'vitest';
import {
    DEFAULT_BATCH_TRANSCRIPT_WINDOW,
    DEFAULT_SINGLE_TRANSCRIPT_WINDOW,
    isTranscriptWindow,
    readBatchTranscriptWindow,
    readSingleTranscriptWindow,
    saveBatchTranscriptWindow,
    saveSingleTranscriptWindow,
} from '@/services/lyrics/transcriptWindowPreference';

// test/unit/services/lyrics/transcriptWindowPreference.test.ts
// 听写窗口偏好：两个键各自独立、默认都是 standard（P0 逐曲复核显示 fine 不是普适更优）、
// 坏值与 localStorage 抛错都必须安静地回到默认，不能挡住生成按钮。

type FakeStorage = {
    getItem: (key: string) => string | null;
    setItem: (key: string, value: string) => void;
};

const entries = new Map<string, string>();

const storage = (): FakeStorage => ({
    getItem: key => (entries.has(key) ? entries.get(key)! : null),
    setItem: (key, value) => {
        entries.set(key, value);
    },
});

const withWindow = (localStorage: FakeStorage | null): void => {
    (globalThis as unknown as { window: unknown }).window = localStorage ? { localStorage } : {};
};

afterEach(() => {
    entries.clear();
    delete (globalThis as unknown as { window?: unknown }).window;
});

describe('transcript window preference', () => {
    it('defaults both single and batch to standard without a browser window', () => {
        expect(readSingleTranscriptWindow()).toBe(DEFAULT_SINGLE_TRANSCRIPT_WINDOW);
        expect(readBatchTranscriptWindow()).toBe(DEFAULT_BATCH_TRANSCRIPT_WINDOW);
        expect(DEFAULT_SINGLE_TRANSCRIPT_WINDOW).toBe('standard');
        expect(DEFAULT_BATCH_TRANSCRIPT_WINDOW).toBe('standard');
    });

    it('stores the single and batch preferences under separate keys', () => {
        withWindow(storage());

        saveSingleTranscriptWindow('fine');
        expect(readSingleTranscriptWindow()).toBe('fine');
        // 单曲选了 fine 不代表一整轮批量也 ×5。
        expect(readBatchTranscriptWindow()).toBe('standard');

        saveBatchTranscriptWindow('fine');
        expect(readBatchTranscriptWindow()).toBe('fine');
        saveSingleTranscriptWindow('standard');
        expect(readSingleTranscriptWindow()).toBe('standard');
        expect(readBatchTranscriptWindow()).toBe('fine');
    });

    it('falls back to standard when the stored value is not a known window', () => {
        withWindow(storage());
        entries.set('lyrics_transcript_window_v1', 'fast');
        entries.set('lyrics_transcript_window_batch_v1', '');

        expect(readSingleTranscriptWindow()).toBe('standard');
        expect(readBatchTranscriptWindow()).toBe('standard');
    });

    it('survives a storage that throws on read and on write', () => {
        withWindow({
            getItem: () => {
                throw new Error('SecurityError');
            },
            setItem: () => {
                throw new Error('QuotaExceededError');
            },
        });

        expect(() => saveSingleTranscriptWindow('fine')).not.toThrow();
        expect(() => saveBatchTranscriptWindow('fine')).not.toThrow();
        expect(readSingleTranscriptWindow()).toBe('standard');
        expect(readBatchTranscriptWindow()).toBe('standard');
    });

    it('only accepts the two known values as a transcript window', () => {
        expect(isTranscriptWindow('standard')).toBe(true);
        expect(isTranscriptWindow('fine')).toBe(true);
        expect(isTranscriptWindow('Fine')).toBe(false);
        expect(isTranscriptWindow(null)).toBe(false);
        expect(isTranscriptWindow(25)).toBe(false);
    });
});
