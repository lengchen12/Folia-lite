import { expect, test, type Page } from '@playwright/test';
import { installBaseState, localImportFixture, openApp, svgDataUrl, importLocalFolder } from './helpers/appFixtures';
import { openAllSongsOnWall, openWallTile } from './helpers/wall';

// test/ui/wallHandoff.spec.ts
// 翻牌交接（设计稿 §7「进入队列」：资料库墙 bravais ↔ Lattice）在真实应用里的接缝：
// - 进 / 出 Lattice 时两面墙确有重叠期（各自根节点的 data-wall-handoff = out / in），结束后只剩一面；
// - 右下角只剩一颗「⌘ 命令面板」圆钮（工具面板 2026-11 删掉，dock 一并拆掉），两面墙各画自己那一颗：
//   交接重叠期两颗都在（跟着各自的墙走），所以断言的是「每一帧至少有一颗、结束后每面墙各一颗」，
//   不再要求全程同一个 DOM 节点、也不再量它在翻转中的几何（按钮现在跟着墙一起转）。
// - 降低动态效果时是短淡入淡出交叉（mode = fade），没有合缝 / 翻牌阶段；
// - visualizer 宿主机挂一次就不再卸载（App.tsx 的 visualizerArmed，见 bravaisVisualizerMount.spec.ts），
//   所以这里断言的是「交接全程是同一棵子树、不被重建」，以及实色墙交接结束后仍然报告完全遮挡。
// installBaseState 默认把所有动效面降级（截图基线要静止画面）；要看翻牌的用例把 lattice 与 collectionMorph 两面放开。
// 每一帧的状态由页面里的 rAF 采样器记下来（交接只有一秒多，轮询会漏掉中间的阶段）。

test.use({ screenshot: 'only-on-failure' });

type Look = 'solid' | 'partial';

type Sample = {
    t: number;
    stage: number;
    lattice: number;
    homeRole: string | null;
    homePhase: string | null;
    homeMode: string | null;
    latticeRole: string | null;
    latticePhase: string | null;
    visualizer: boolean;
    toolsRect: { x: number; y: number; width: number; height: number } | null;
    toolsCount: number;
    posters: number;
};

const stage = (page: Page) => page.locator('[data-library-stage="bravais"]');
const latticeRoot = (page: Page) => page.locator('.lattice-queue-root');

const boot = async (page: Page, { look = null, motion }: { look?: Look | null; motion: 'full' | 'reduced' }) => {
    await installBaseState(page);
    await page.addInitScript(([wallLook, fullMotion]) => {
        if (wallLook) localStorage.setItem('library_wall_look', wallLook as string);
        // 信息条始终透明 2026-10-09 起默认开；这里的用例按「实色墙 = 实色缝」写，显式关掉。
        localStorage.setItem('library_wall_seam_clear', 'false');
        if (fullMotion) {
            localStorage.removeItem('reduce_motion_lattice');
            localStorage.removeItem('reduce_motion_collectionMorph');
        }
        // 夹具里的字节不是真音频：媒体元素一起播就失败，播放核会按「文件已损坏」跳到下一首，
        // 队列于是每次少一首（队列浮岛从 24 首变成 0 首）。只替浏览器能力，不替播放逻辑。
        HTMLMediaElement.prototype.play = function play() {
            return Promise.resolve();
        };
    }, [look, motion === 'full'] as const);
    await openApp(page);
};

/** 队列里放 24 首（带封面），第一首在播：Lattice 有海报，进 Lattice 时正在播放那首展开。 */
const seedQueue = (page: Page) => page.evaluate(async (covers) => {
    const dbPath = '/src/services/db.ts';
    const { saveLocalSong } = await import(/* @vite-ignore */ dbPath);
    const path = '/src/stores/usePlaybackStore.ts';
    const { usePlaybackStore } = await import(/* @vite-ignore */ path);
    // 纯本地化后队列只认本地歌：每条都要在曲库里查得到（isLocal + localRef.songId），
    // 否则恢复 / 同步会把它们整批剔掉，队列浮岛就显示 0 首。
    const queue = [];
    for (const [index, coverUrl] of covers.entries()) {
        const songId = `handoff-${index + 1}`;
        await saveLocalSong({
            id: songId,
            fileName: `Handoff Track ${index + 1}.mp3`,
            filePath: `/fixture/${songId}.mp3`,
            duration: 180_000,
            fileSize: 1024,
            mimeType: 'audio/mpeg',
            addedAt: Date.now(),
            title: `Handoff Track ${index + 1}`,
            titleOrigin: 'import',
            importedMetadata: {
                title: `Handoff Track ${index + 1}`,
                titleSource: 'filename',
                artistNames: ['Handoff Artist'],
                albumName: 'Handoff Album',
            },
        });
        queue.push({
            id: 5000 + index,
            name: `Handoff Track ${index + 1}`,
            artists: [{ id: 1, name: 'Handoff Artist' }],
            album: { id: 1, name: 'Handoff Album', coverUrl },
            durationMs: 180_000,
            sourceRef: { kind: 'local' as const, mediaId: songId },
            localRef: { songId },
            isLocal: true,
        });
    }
    usePlaybackStore.setState({ playQueue: queue, currentSong: queue[0] });
}, Array.from({ length: 24 }, (_, index) => svgDataUrl(String(index + 1), `hsl(${(index * 37) % 360} 60% 42%)`)));

const setView = (page: Page, view: 'home' | 'lattice') => page.evaluate(async (next) => {
    const path = '/src/stores/useAppViewStore.ts';
    const { useAppViewStore } = await import(/* @vite-ignore */ path);
    useAppViewStore.getState().setView(next);
}, view);

const bravaisSettled = async (page: Page) => {
    await expect(stage(page)).toHaveAttribute('data-bravais-layer', /^home:/, { timeout: 20_000 });
    await expect(page.locator('.bravais-tile').first()).toBeAttached();
    await expect(stage(page)).not.toHaveAttribute('data-bravais-settling', /.*/, { timeout: 15_000 });
};

/** 开始逐帧采样（每帧量一次工具按钮的位置与尺寸）。 */
const startSampling = (page: Page) => page.evaluate(() => {
    const w = window as unknown as {
        __handoffSamples: unknown[];
        __handoffStop: boolean;
        __handoffRecord?: () => void;
    };
    w.__handoffSamples = [];
    w.__handoffStop = false;
    const t0 = performance.now();
    const record = () => {
        const stageNode = document.querySelector('[data-library-stage="bravais"]');
        const latticeNode = document.querySelector('.lattice-queue-root');
        const tools = document.querySelector('.lattice-tools');
        const rect = tools?.getBoundingClientRect();
        w.__handoffSamples.push({
            t: performance.now() - t0,
            stage: document.querySelectorAll('[data-library-stage="bravais"]').length,
            lattice: document.querySelectorAll('.lattice-queue-root').length,
            homeRole: stageNode?.getAttribute('data-wall-handoff') ?? null,
            homePhase: stageNode?.getAttribute('data-wall-handoff-phase') ?? null,
            homeMode: stageNode?.getAttribute('data-wall-handoff-mode') ?? null,
            latticeRole: latticeNode?.getAttribute('data-wall-handoff') ?? null,
            latticePhase: latticeNode?.getAttribute('data-wall-handoff-phase') ?? null,
            visualizer: (document.querySelector('[data-testid="player-visual-surface"]')?.childElementCount ?? 0) > 0,
            toolsRect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
            toolsCount: document.querySelectorAll('.lattice-tools').length,
            posters: document.querySelectorAll('.lattice-poster').length,
        });
    };
    w.__handoffRecord = record;
    const tick = () => {
        record();
        if (!w.__handoffStop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
});

/**
 * 停采样时补记一帧：rAF 的最后一帧和「停」之间最多差一帧，交接刚在这一帧里收尾的话，
 * 断言里的「最后一帧」就会看到收尾前的那一刻（stage 已经没有 data-wall-handoff 了，
 * 采样点却还停在 'in'）。补的这一帧量的是「停」那一刻的 DOM，和后面的属性断言对齐。
 */
const stopSampling = (page: Page) => page.evaluate(() => {
    const w = window as unknown as {
        __handoffSamples: Sample[];
        __handoffStop: boolean;
        __handoffRecord?: () => void;
    };
    w.__handoffStop = true;
    w.__handoffRecord?.();
    return w.__handoffSamples;
});

/** 交接全程至少有一颗 ⌘ 按钮：重叠期两面墙各画一颗（按钮跟着各自的墙），任何一帧都不该是 0（按钮不闪）。
 *  工具面板删掉后不再经 dock 共享同一个节点，所以这里数节点个数，不比对几何。 */
const expectToolsAlwaysPresent = (samples: Sample[]) => {
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.every(sample => sample.toolsCount >= 1)).toBe(true);
};

const toolsRect = (page: Page) => page.locator('.lattice-tools').evaluate(node => {
    const rect = node.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
});

const surface = (page: Page) => page.getByTestId('player-visual-surface');
const hostArmed = (page: Page) => surface(page).evaluate(node => node.childElementCount > 0);
const tagSurface = (page: Page) => surface(page).evaluate((node) => {
    (node as HTMLElement & { __mountTag?: string }).__mountTag = 'first';
});
const surfaceTag = (page: Page) => surface(page).evaluate(node => (node as HTMLElement & { __mountTag?: string }).__mountTag ?? null);
const occludesPlayer = (page: Page) => page.evaluate(async () => {
    const path = '/src/stores/useLibraryPlayerOcclusionStore.ts';
    const { selectLibraryOccludesPlayer, useLibraryPlayerOcclusionStore } = await import(/* @vite-ignore */ path);
    return selectLibraryOccludesPlayer(useLibraryPlayerOcclusionStore.getState());
});

test('[bravais] entering and leaving Lattice flips one wall into the other, with a tools button throughout', async ({ page }) => {
    await boot(page, { look: 'solid', motion: 'full' });
    await seedQueue(page);
    await bravaisSettled(page);
    await expect(page.locator('.lattice-tools')).toHaveCount(1);
    const before = await toolsRect(page);

    // 进 Lattice。
    await startSampling(page);
    await setView(page, 'lattice');
    await expect(stage(page)).toHaveCount(0, { timeout: 10_000 });
    await expect(latticeRoot(page)).not.toHaveAttribute('data-wall-handoff', /.*/);
    let samples = await stopSampling(page);
    const overlapIn = samples.filter(sample => sample.homeRole === 'out' && sample.latticeRole === 'in');
    expect(overlapIn.length).toBeGreaterThan(0);
    expect(new Set(samples.map(sample => sample.homePhase))).toEqual(new Set(['closing', 'flipping', null]));
    expect(samples.every(sample => sample.homeMode === null || sample.homeMode === 'flip')).toBe(true);
    // 合缝的那一段 Lattice 已经挂着、海报侧立着等；翻完只剩 Lattice。
    expect(overlapIn.some(sample => sample.homePhase === 'closing' && sample.posters > 0)).toBe(true);
    const last = samples[samples.length - 1];
    expect(last).toMatchObject({ stage: 0, lattice: 1, latticeRole: null });
    expectToolsAlwaysPresent(samples);
    await expect(page.locator('.lattice-tools')).toHaveCount(1);
    await expect(page.locator('.lattice-poster.is-expanded')).toHaveCount(1);

    // 出 Lattice。
    await startSampling(page);
    await setView(page, 'home');
    await expect(latticeRoot(page)).toHaveCount(0, { timeout: 10_000 });
    await expect(stage(page)).not.toHaveAttribute('data-wall-handoff', /.*/, { timeout: 10_000 });
    samples = await stopSampling(page);
    const overlapOut = samples.filter(sample => sample.homeRole === 'in' && sample.latticeRole === 'out');
    expect(overlapOut.length).toBeGreaterThan(0);
    expect(overlapOut.some(sample => sample.homePhase === 'flipping')).toBe(true);
    // Lattice 在翻完时卸载（AnimatePresence 的零时长退场要一两帧），缝张开（opening）的其余时间只剩资料库墙。
    const opening = samples.filter(sample => sample.homePhase === 'opening');
    expect(opening.length).toBeGreaterThan(0);
    expect(opening.filter(sample => sample.lattice > 0).every(sample => sample.t - opening[0].t < 120)).toBe(true);
    expect(opening[opening.length - 1].lattice).toBe(0);
    expect(samples[samples.length - 1]).toMatchObject({ stage: 1, lattice: 0, homeRole: null });
    expectToolsAlwaysPresent(samples);
    await bravaisSettled(page);
    // 回到墙上：工具按钮回到贴底的停靠位。
    expect((await toolsRect(page)).y).toBeCloseTo(before.y, 1);
});

test('[bravais] the wall tools capsule is a single command-palette button', async ({ page }) => {
    await boot(page, { look: 'solid', motion: 'full' });
    await seedQueue(page);
    await bravaisSettled(page);

    // 胶囊从「⌘ + 齿轮」收成一颗圆钮：面板、齿轮、队列浮岛都不再存在。
    const tools = page.locator('.lattice-tools');
    await expect(tools).toHaveCount(1);
    const palette = tools.locator('[data-wall-tools-palette]');
    await expect(palette).toHaveCount(1);
    await expect(palette).toHaveAccessibleName('Wall tools');
    await expect(page.getByRole('menu', { name: 'Wall tools', exact: true })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Play queue', exact: true })).toHaveCount(0);

    // 点它只打开命令面板，没有第二层工具面板。
    await expect(page.getByTestId('command-palette-panel')).toHaveCount(0);
    await palette.click();
    await expect(page.getByTestId('command-palette-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('command-palette-panel')).toHaveCount(0);
    await expect(tools.locator('[data-wall-tools-palette]')).toHaveCount(1);
});

test('[bravais] with reduced motion the walls cross-fade instead of flipping', async ({ page }) => {
    await boot(page, { look: 'solid', motion: 'reduced' });
    await seedQueue(page);
    await bravaisSettled(page);

    await startSampling(page);
    await setView(page, 'lattice');
    await expect(stage(page)).toHaveCount(0, { timeout: 10_000 });
    let samples = await stopSampling(page);
    let overlap = samples.filter(sample => sample.homeRole === 'out' && sample.latticeRole === 'in');
    expect(overlap.length).toBeGreaterThan(0);
    // 没有合缝、没有翻牌：等 Lattice 画出来（closing）之后整层淡入（flipping 这一段就是 0.18s 的交叉）。
    expect(overlap.every(sample => sample.homeMode === 'fade')).toBe(true);
    const crossFade = overlap.filter(sample => sample.homePhase === 'flipping');
    expect(crossFade.length).toBeGreaterThan(0);
    expect(crossFade[crossFade.length - 1].t - crossFade[0].t).toBeLessThan(450);
    expect(await page.locator('.lattice-poster').first().evaluate(node => getComputedStyle(node).transform)).not.toContain('matrix3d');

    await startSampling(page);
    await setView(page, 'home');
    await expect(latticeRoot(page)).toHaveCount(0, { timeout: 10_000 });
    await expect(stage(page)).not.toHaveAttribute('data-wall-handoff', /.*/, { timeout: 10_000 });
    samples = await stopSampling(page);
    overlap = samples.filter(sample => sample.homeRole === 'in' && sample.latticeRole === 'out');
    expect(overlap.length).toBeGreaterThan(0);
    expect(samples.every(sample => sample.homeMode === null || sample.homeMode === 'fade')).toBe(true);
    expect(samples.some(sample => sample.homePhase === 'opening')).toBe(false);
});

test('[bravais] a see-through wall keeps one visualizer host through the handoff', async ({ page }) => {
    await boot(page, { look: 'partial', motion: 'full' });
    await seedQueue(page);
    await bravaisSettled(page);
    await expect.poll(() => hostArmed(page)).toBe(true);
    await tagSurface(page);
    expect(await occludesPlayer(page)).toBe(false);

    await startSampling(page);
    await setView(page, 'lattice');
    await expect(stage(page)).toHaveCount(0, { timeout: 10_000 });
    await page.waitForTimeout(100);
    let samples = await stopSampling(page);
    const closing = samples.filter(sample => sample.homePhase === 'closing');
    expect(closing.length).toBeGreaterThan(0);
    // 宿主挂一次就不再卸载：交接全程同一个容器，序列里不会出现「空掉」的帧。
    expect(closing.every(sample => sample.visualizer)).toBe(true);
    expect(samples[samples.length - 1].visualizer).toBe(true);

    await startSampling(page);
    await setView(page, 'home');
    await expect(stage(page)).not.toHaveAttribute('data-wall-handoff', /.*/, { timeout: 10_000 });
    samples = await stopSampling(page);
    const opening = samples.filter(sample => sample.homePhase === 'opening');
    expect(opening.length).toBeGreaterThan(0);
    expect(opening.every(sample => sample.visualizer)).toBe(true);
    expect(samples.every(sample => sample.visualizer)).toBe(true);
    expect(await surfaceTag(page)).toBe('first');
    expect(await occludesPlayer(page)).toBe(false);
});

test('[bravais] a solid wall covers the player through the handoff without rebuilding the visualizer host', async ({ page }) => {
    await boot(page, { look: 'solid', motion: 'full' });
    await seedQueue(page);
    await bravaisSettled(page);
    await expect.poll(() => hostArmed(page)).toBe(true);
    await tagSurface(page);
    // 实色墙 + 不透明的缝：首页就报完全遮挡。
    await expect.poll(() => occludesPlayer(page)).toBe(true);

    await startSampling(page);
    await setView(page, 'lattice');
    await expect(stage(page)).toHaveCount(0, { timeout: 10_000 });
    await setView(page, 'home');
    await expect(latticeRoot(page)).toHaveCount(0, { timeout: 10_000 });
    await expect(stage(page)).not.toHaveAttribute('data-wall-handoff', /.*/, { timeout: 10_000 });
    await page.waitForTimeout(400);
    const samples = await stopSampling(page);
    expect(samples.some(sample => sample.homeRole !== null)).toBe(true);
    expect(samples.every(sample => sample.visualizer)).toBe(true);
    // 回来还是同一个宿主，墙重新盖住它。
    expect(await surfaceTag(page)).toBe('first');
    await expect.poll(() => occludesPlayer(page)).toBe(true);
});

// 2026-11-16 修好（aacf2bbb4 起的偏差）：align.card 曾经取磁贴当场 getBoundingClientRect()，那一帧墙还倾斜着
// （bbox 比真身大约 6.7%）且缝还开着；现在与同处的 gridPoint 一样按「缝关上之后」的相机投影槽位，尺寸与落定的
// Lattice 海报相同（同为 6×6 档、同一缩放，契约见 src/components/wall/wallHandoff.ts:85-86）。
test('[bravais] entering Lattice from the playing focus card lands Lattice\'s open poster on that card', async ({ page }) => {
    await installBaseState(page, { localImportFixture });
    await page.addInitScript(() => {
        localStorage.setItem('playback_entry_view', 'stay');
        localStorage.setItem('playback_entry_view_chosen', 'true');
        localStorage.removeItem('reduce_motion_lattice');
        localStorage.removeItem('reduce_motion_collectionMorph');
    });
    await openApp(page);
    await importLocalFolder(page);
    await openAllSongsOnWall(page);
    await expect(page.getByText('Midnight Train').first()).toBeVisible();
    await expect(page.locator('.bravais-tile[data-library-entry]').first()).toBeAttached();
    await expect(stage(page)).not.toHaveAttribute('data-bravais-settling', /.*/, { timeout: 15_000 });

    // 屏幕中部的一首：点开聚焦卡、立即播放（留在原处），再把「播放后进入的视图」换成 Lattice。
    await openWallTile(page, 'track');
    const card = page.locator('[data-bravais-expanded]');
    await expect(card).toHaveCount(1);
    await card.locator('[data-bravais-action="play"]').click();
    // 播放是异步的（本地文件）：等它真的开始了再改设置，免得「播放后进入的视图」读到新值、直接跳去 Lattice。
    await expect.poll(() => page.evaluate(async () => {
        const path = '/src/stores/usePlaybackStore.ts';
        const { usePlaybackStore } = await import(/* @vite-ignore */ path);
        return (usePlaybackStore.getState().currentSong?.name ?? null) as string | null;
    })).toBe('Midnight Train');
    await page.waitForTimeout(500);
    await page.evaluate(async () => {
        const path = '/src/stores/usePlaybackEntryViewStore.ts';
        const { usePlaybackEntryViewStore } = await import(/* @vite-ignore */ path);
        usePlaybackEntryViewStore.getState().setPlaybackEntryView('lattice');
    });
    await expect(card.locator('[data-bravais-action="enter"]')).toHaveAccessibleName('Open the queue card wall');
    await expect(stage(page)).not.toHaveAttribute('data-bravais-settling', /.*/, { timeout: 15_000 });
    await page.waitForTimeout(700);

    // 合缝之后（两半墙靠拢，卡片会挪）首页墙报上来的那张卡（会话的 align.card），就是 Lattice 展开的海报要落的位置。
    await page.evaluate(async () => {
        const path = '/src/stores/useWallHandoffStore.ts';
        const { useWallHandoffStore } = await import(/* @vite-ignore */ path);
        const w = window as unknown as { __handoffAlign: unknown };
        w.__handoffAlign = null;
        useWallHandoffStore.subscribe((state: { session: { align: unknown } | null }) => {
            if (state.session?.align) w.__handoffAlign = state.session.align;
        });
    });
    await card.locator('[data-bravais-action="enter"]').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __handoffAlign: unknown }).__handoffAlign !== null)).toBe(true);
    const align = await page.evaluate(() => (window as unknown as {
        __handoffAlign: { card: { x: number; y: number; width: number; height: number } | null };
    }).__handoffAlign);
    expect(align.card).not.toBeNull();
    const homeCard = align.card!;
    await expect(stage(page)).toHaveCount(0, { timeout: 10_000 });
    const poster = page.locator('.lattice-poster.is-expanded');
    await expect(poster).toHaveCount(1);
    // 海报的展开弹簧放完再量（它的 transform 里没有翻牌的透视之后就是落定的样子）。
    await expect.poll(() => poster.evaluate(node => node.style.transform.includes('perspective'))).toBe(false);
    await page.waitForTimeout(400);
    const latticeCard = await poster.evaluate(node => {
        const rect = node.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
    for (const side of ['x', 'y', 'width', 'height'] as const) {
        expect(Math.abs(latticeCard[side] - homeCard[side]), side).toBeLessThan(2);
    }
});
