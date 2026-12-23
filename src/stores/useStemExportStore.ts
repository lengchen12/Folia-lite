import { create } from 'zustand';

import {
    buildWav,
    instrumentalFromChunk,
    normalizeStemVocalPercent,
    STEM_EXPORT_MAX_SAMPLES,
    stemExportFileName,
} from '../services/stemMixer/stemExport';

// src/stores/useStemExportStore.ts
// 「导出伴奏」的状态机。分轨是边播边分的，所以导出也只能边播边攒：
//   idle → recording（从第 0 个采样开始，逐块接在已有内容后面）→ saving → done
// 任何「攒下的不再是连续一段」的事都让这一轮失败（跳转、切歌、关分轨、超过内存上限），
// 让人从头再放一遍——比写出一段接错的伴奏诚实。
//
// 攒下的 PCM 放在模块变量里，不进 React state：一首歌 5 分钟就是 53 MB。

export type StemExportFailure = 'gap' | 'tooLong' | 'save' | 'empty';

export type StemExportState = {
    phase: 'idle' | 'recording' | 'saving' | 'done' | 'failed';
    songId: string | null;
    title: string;
    artist: string;
    /** 导出时保留的人声百分比：0 为纯伴奏，25/50/75 为带对应比例人声。 */
    vocalPercent: number;
    /** 已攒到的采样数（立体声帧）。 */
    coveredSamples: number;
    durationSamples: number;
    filePath: string | null;
    failure: StemExportFailure | null;
    start: (songId: string, title: string, durationSamples: number, artist?: string, vocalPercent?: number) => void;
    append: (from: number, to: number, data: Int16Array[]) => void;
    finish: () => Promise<void>;
    cancel: () => void;
    dismiss: () => void;
};

/** 已收下的块（交错立体声，按时间顺序）。 */
let pieces: Int16Array[] = [];
/** 已经收下的采样数（等于下一块应有的起点）。 */
let covered = 0;

const reset = (): Pick<StemExportState, 'phase' | 'songId' | 'title' | 'artist' | 'vocalPercent' | 'coveredSamples' | 'durationSamples' | 'filePath' | 'failure'> => {
    pieces = [];
    covered = 0;
    return { phase: 'idle', songId: null, title: '', artist: '', vocalPercent: 0, coveredSamples: 0, durationSamples: 0, filePath: null, failure: null };
};

export const useStemExportStore = create<StemExportState>((set, get) => ({
    ...reset(),
    start: (songId, title, durationSamples, artist = '', vocalPercent = 0) => {
        pieces = [];
        covered = 0;
        set({
            phase: 'recording',
            songId,
            title,
            artist,
            vocalPercent: normalizeStemVocalPercent(vocalPercent),
            coveredSamples: 0,
            durationSamples: Math.max(0, durationSamples),
            filePath: null,
            failure: null,
        });
    },
    append: (from, to, data) => {
        const state = get();
        if (state.phase !== 'recording') return;
        // 只接受接在已有内容后面的块：中间缺一段的伴奏不如没有。
        if (from !== covered) {
            pieces = [];
            set({ phase: 'failed', failure: 'gap', coveredSamples: covered });
            return;
        }
        const next = instrumentalFromChunk(data, from, to, state.vocalPercent);
        if (covered + next.length / 2 > STEM_EXPORT_MAX_SAMPLES) {
            pieces = [];
            set({ phase: 'failed', failure: 'tooLong', coveredSamples: covered });
            return;
        }
        pieces.push(next);
        covered += next.length / 2;
        set({ coveredSamples: covered });
    },
    finish: async () => {
        const state = get();
        if (state.phase !== 'recording') return;
        if (covered === 0) {
            set({ phase: 'failed', failure: 'empty' });
            return;
        }
        set({ phase: 'saving' });
        const total = new Int16Array(covered * 2);
        let offset = 0;
        for (const piece of pieces) {
            total.set(piece, offset);
            offset += piece.length;
        }
        pieces = [];
        try {
            const wav = buildWav(total);
            const saved = await window.electron?.saveStemArtifact(
                wav,
                stemExportFileName(state.title, 'instrumental', { artist: state.artist }),
                state.songId ?? undefined,
            );
            if (!saved?.path) throw new Error('no path');
            set({ phase: 'done', filePath: saved.path, failure: null });
        } catch (error) {
            console.warn('[StemExport] could not save the instrumental', error);
            set({ phase: 'failed', failure: 'save' });
        }
    },
    cancel: () => set({ ...reset() }),
    dismiss: () => {
        if (get().phase === 'recording' || get().phase === 'saving') return;
        set({ ...reset() });
    },
}));
