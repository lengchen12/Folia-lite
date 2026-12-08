import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalSong } from '@/types'
import type { SongAffinity } from '@/types/taste'
import type * as affinityModelModule from '@/services/taste/affinityModel'

const mocked = vi.hoisted(() => ({
    rows: new Map<string, SongAffinity>(),
    counts: new Map<string, { name: string; artist: string; plays: number; lastPlayedAt: number }>(),
}))

vi.mock('@/services/taste/affinityStore', () => ({
    readAffinityMap: async () => mocked.rows,
}))
vi.mock('@/services/history/historyStats', () => ({
    loadPlayCounts: async () => mocked.counts,
}))

// 抓到这次抽队实际用的探索比例：接线（设置 → 抽样器）就是靠这几个断言钉住的，不然只测纯函数
// 会漏掉「滑杆没接上」这种 bug。
const captured = vi.hoisted(() => ({ exploration: -1 }))
vi.mock('@/services/taste/affinityModel', async (importOriginal) => {
    const actual = await importOriginal<typeof affinityModelModule>()
    return {
        ...actual,
        sampleQueue: (
            candidates: Parameters<typeof actual.sampleQueue>[0],
            options: Parameters<typeof actual.sampleQueue>[1],
        ) => {
            captured.exploration = options.exploration
            return actual.sampleQueue(candidates, options)
        },
    }
})

const { AFFINITY_EXPLORATION_FLOOR, drawAffinityQueue, explorationFor } = await import('@/services/taste/affinityQueue')
const { useAffinitySettingsStore } = await import('@/stores/useAffinitySettingsStore')
const { NEUTRAL_SCORE, neutralAffinity } = await import('@/services/taste/affinityModel')

const song = (index: number, artist = `artist-${index % 4}`): LocalSong => ({
    id: `song-${index}`,
    title: `Song ${index}`,
    fileName: `song-${index}.flac`,
    filePath: `library/song-${index}.flac`,
    fileSize: 1_000,
    mimeType: 'audio/flac',
    duration: 200_000,
    addedAt: 1_700_000_000_000 + index,
    importedMetadata: { title: `Song ${index}`, titleSource: 'embedded', artistNames: [artist] },
} as unknown as LocalSong)

const today = Math.floor(Date.now() / 86_400_000)
const row = (id: string, recent: number, history: number): SongAffinity => ({
    ...neutralAffinity(id, today),
    // 分数要按「今天」写的：写入日越旧，读出来时衰减得越狠（14 天半衰期）。
    updatedDay: today,
    recent,
    history,
})

const library = Array.from({ length: 30 }, (_, index) => song(index))

const setSwitch = (queueEnabled: boolean, enabled = true) => {
    useAffinitySettingsStore.setState({ enabled, queueEnabled })
}

beforeEach(() => {
    mocked.rows = new Map()
    mocked.counts = new Map()
    for (const entry of library) {
        mocked.counts.set(entry.id, {
            name: entry.title,
            artist: 'artist',
            plays: 0,
            lastPlayedAt: 0,
        })
    }
    setSwitch(true)
    useAffinitySettingsStore.setState({ exploration: 0.15 })
})

describe('drawAffinityQueue', () => {
    it('stays out of the way when the switch is off', async () => {
        setSwitch(false)
        await expect(drawAffinityQueue({ mode: 'familiar', library, size: 10 })).resolves.toBeNull()
    })

    it('stays out of the way when the master switch is off', async () => {
        setSwitch(true, false)
        await expect(drawAffinityQueue({ mode: 'familiar', library, size: 10 })).resolves.toBeNull()
    })

    it('leaves shuffle alone: it means uniform, not affinity', async () => {
        setSwitch(true)
        await expect(drawAffinityQueue({ mode: 'shuffle', library, size: 10 })).resolves.toBeNull()
    })

    it('draws unique songs from the library in the requested size', async () => {
        const picked = await drawAffinityQueue({ mode: 'familiar', library, size: 10, seed: 7 })
        expect(picked).not.toBeNull()
        expect(picked!.length).toBeLessThanOrEqual(10)
        expect(new Set(picked!.map(entry => entry.id)).size).toBe(picked!.length)
        for (const entry of picked!) {
            expect(library.some(candidate => candidate.id === entry.id)).toBe(true)
        }
    })

    it('draws only from the pool it is handed, not the whole library', async () => {
        // The familiar pool is what keeps strangers out; if the taste path ignored it, turning on
        // 「按喜爱度抽取队列」would quietly hand out songs the pool had already excluded.
        const pool = library.slice(0, 6);
        const picked = await drawAffinityQueue({ mode: 'familiar', library, pool, size: 10, seed: 5 });
        expect(picked).not.toBeNull();
        const allowed = new Set(pool.map(entry => entry.id));
        for (const entry of picked!) expect(allowed.has(entry.id)).toBe(true);
    });

    it('familiar leans on the songs the listener keeps finishing', async () => {
        // 权重不是压倒性的：喜爱 95 对 3 的抽样比约 3.4:1，单次抽 10 首里「被喜爱」的数量本身在 4～6 之间跳。
        // 所以这里不比单次数字，而是和「所有歌权重一样」的对照组比十次的平均——这才是「喜爱度接上了」的证据，
        // 也是原来断言「>=8」会偶发红的根因（产品没坏，是阈值定在了模型给不出的分辨力上）。
        const now = Date.now()
        const lovedCount = async (weights: (index: number) => [number, number]): Promise<number> => {
            mocked.rows = new Map()
            library.forEach((entry, index) => {
                const [recent, history] = weights(index)
                mocked.rows.set(entry.id, row(entry.id, recent, history))
                // 最近播过 → 不进探索池，这样对比只反映权重。
                mocked.counts.set(entry.id, { name: entry.title, artist: 'artist', plays: 12, lastPlayedAt: now - 86_400_000 })
            })
            let total = 0
            for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
                const picked = await drawAffinityQueue({ mode: 'familiar', library, size: 10, seed })
                total += picked!.filter(entry => Number(entry.id.slice(5)) < 10).length
            }
            return total / 10
        }
        const weighted = await lovedCount(index => (index < 10 ? [95, 95] : [3, 3]))
        const neutral = await lovedCount(() => [50, 50])
        expect(weighted).toBeGreaterThan(neutral + 1.5)
        expect(weighted).toBeGreaterThan(4)
    })

    it('stranger leans on the songs that were never played', async () => {
        const now = Date.now()
        library.forEach((entry, index) => {
            if (index >= 20) return
            mocked.rows.set(entry.id, row(entry.id, 92, 92))
            mocked.counts.set(entry.id, { name: entry.title, artist: 'artist', plays: 9, lastPlayedAt: now - 86_400_000 })
        })
        const picked = await drawAffinityQueue({ mode: 'stranger', library, size: 10, seed: 11 })
        const unheard = picked!.filter(entry => Number(entry.id.slice(5)) >= 20)
        // 探索配额 60% 全部来自「从没播过」的池子；剩下的位置还要过同艺人连击限制，
        // 所以这里只钉配额本身，不钉 8 首那么紧。
        expect(unheard.length).toBeGreaterThanOrEqual(6)
    })

    it('falls back to the middle of the scale for songs with no row yet', async () => {
        const picked = await drawAffinityQueue({ mode: 'familiar', library, size: 5, seed: 3 })
        expect(picked).not.toBeNull()
        const unknown = picked!.find(entry => !mocked.rows.has(entry.id))
        expect(unknown).toBeDefined()
        expect(mocked.rows.size).toBe(0)
        expect(NEUTRAL_SCORE).toBe(50)
    })
})

describe('explorationFor', () => {
    it('takes the setting as-is for a familiar queue, clamping garbage', () => {
        expect(explorationFor('familiar', 0.05)).toBeCloseTo(0.05, 5)
        expect(explorationFor('familiar', 0.3)).toBeCloseTo(0.3, 5)
        expect(explorationFor('familiar', 2)).toBe(1)
        expect(explorationFor('familiar', -1)).toBe(0)
        expect(explorationFor('familiar', Number.NaN)).toBe(0)
    })

    it('never lets a stranger queue drop below its floor', () => {
        expect(AFFINITY_EXPLORATION_FLOOR.stranger).toBeCloseTo(0.6, 5)
        expect(explorationFor('stranger', 0.05)).toBeCloseTo(0.6, 5)
        expect(explorationFor('stranger', 0.75)).toBeCloseTo(0.75, 5)
    })
})

describe('the exploration setting', () => {
    it('reaches the sampler for the familiar queue', async () => {
        useAffinitySettingsStore.setState({ exploration: 0.3 })
        await drawAffinityQueue({ mode: 'familiar', library, size: 10, seed: 7 })
        expect(captured.exploration).toBeCloseTo(0.3, 5)
    })

    it('does not talk a stranger queue out of exploring', async () => {
        useAffinitySettingsStore.setState({ exploration: 0.05 })
        await drawAffinityQueue({ mode: 'stranger', library, size: 10, seed: 7 })
        expect(captured.exploration).toBeCloseTo(0.6, 5)
    })
})
