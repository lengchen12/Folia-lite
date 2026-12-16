import { whenIdle } from '../utils/whenIdle';
import { usePlaybackStore } from '../stores/usePlaybackStore';
import { PlayerState } from '../types';

// src/services/startupIdleQueue.ts
// 启动时要做、但不该和首屏抢主线程的维护活（老封面迁移、孤儿清理、喜爱度播种、内置歌单）在这里排队：
// 启动 90 s 之后才开始（C3：等首屏、封面、首轮库读和窗口动画都过去），一件一件串行跑，每件开跑前都等页面空闲。
//
// 注意这是「推迟」不是「节流」：每件都会跑到完，探索模式的推荐、AI 小作文这类功能依赖的数据
// 照样会被补齐，只是不在首屏那几十秒里抢帧。运行期的变更（watcher）不经过这里，仍然立即处理。

export type StartupIdleTask = {
    /** 只用于日志，说明这条活是什么。 */
    name: string;
    /** 可以是异步的：`await` 对同步返回值同样成立。 */
    run: () => unknown;
};

/** 启动后先等这么久再开始排水：库加载、首屏、封面的解码都在这之前做完。 */
const STARTUP_IDLE_START_MS = 90_000;
/** 每条任务开始前等页面空闲的上限；一直不空闲也照样开始，不然会被一直往后推。 */
const IDLE_TIMEOUT_MS = 5_000;
/** 两条任务之间留一点缝，给用户输入和下一帧。 */
const BETWEEN_TASKS_MS = 200;
/** 播放中等待的检查间隔。 */
const PLAYBACK_RECHECK_MS = 2_000;
/** 单条超过这个时长才记一行日志：启动路径保持安静，慢的留证据。 */
const SLOW_TASK_LOG_MS = 250;

const tasks: StartupIdleTask[] = [];
let started = false;
let draining = false;

/** 把一条启动维护任务排进队列；必须在 `startStartupIdleQueue()` 之前调用。 */
export const enqueueStartupIdleTask = (name: string, run: StartupIdleTask['run']): void => {
    tasks.push({ name, run });
};

/** 只排一次（bootstrap.tsx 里调一次）。 */
export const startStartupIdleQueue = (): void => {
    if (started) return;
    started = true;
    window.setTimeout(() => {
        void drain();
    }, STARTUP_IDLE_START_MS);
};

/** 页面空闲、且没在播放时才算安静：播放中跑整库重活会让声音和帧都抖。 */
const isQuiet = (): boolean => usePlaybackStore.getState().playerState !== PlayerState.PLAYING;

const waitForIdle = (): Promise<void> => new Promise<void>((resolve) => {
    whenIdle(() => resolve(), IDLE_TIMEOUT_MS);
});

const waitForQuiet = async (): Promise<void> => {
    // 一直播着就一直等：暂停的那一刻是下一个检查点。宁可这次会话不跑，也不打断播放。
    for (;;) {
        if (isQuiet()) {
            await waitForIdle();
            if (isQuiet()) return;
        }
        await wait(PLAYBACK_RECHECK_MS);
    }
};

const wait = (ms: number): Promise<void> => new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
});

const drain = async (): Promise<void> => {
    if (draining) return;
    draining = true;

    try {
        while (tasks.length > 0) {
            const task = tasks.shift();
            if (!task) break;

            await waitForQuiet();
            const startedAt = performance.now();
            try {
                await task.run();
            } catch (error) {
                console.warn(`[StartupIdle] "${task.name}" failed`, error);
            }
            const elapsed = performance.now() - startedAt;
            if (elapsed >= SLOW_TASK_LOG_MS) {
                console.log(`[StartupIdle] "${task.name}" took ${Math.round(elapsed)} ms`);
            }
            await wait(BETWEEN_TASKS_MS);
        }
    } finally {
        draining = false;
    }
};
