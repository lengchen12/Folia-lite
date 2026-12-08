// src/types/taste.ts
// 喜爱度（taste affinity）的数据形状。S1/S2 只写不读：分数先攒起来，界面与队列在后面的步骤里接。
// 数值一律 0..100，50 为中性；history 只升不降（长按踩是一次显式的例外）。

export interface SongAffinity {
    /** `local_music.id` */
    songId: string;
    /** 近期分数，按半衰期向 50 回落。 */
    recent: number;
    /** 长期分数，基线 50，只有在 recent 冲到门槛之上时才跟着抬。 */
    history: number;
    /** recent 对应的一天（`dayOf` 的日号）。 */
    recentDay: number;
    /** 当日已加的正分（绝对值，用于日帽）。 */
    recentDayPos: number;
    /** 当日已扣的负分（绝对值，用于日帽）。 */
    recentDayNeg: number;
    /** 本次会话已加的正分（绝对值，用于会话帽）。 */
    recentSessionPos: number;
    /** 本次会话已扣的负分（绝对值，用于会话帽）。 */
    recentSessionNeg: number;
    /** 最近一次留下证据的时刻，ms。 */
    lastEvidenceAt: number;
    /** 懒衰减的基准日：下次进来时从这里往今天算。 */
    updatedDay: number;
    /** 长按踩之后到这一刻为止不再接受任何证据，ms。 */
    mutedUntil?: number;
    /** 点赞配额所在的一天。 */
    manualUpDay: number;
    manualUpCount: number;
    manualDownDay: number;
    manualDownCount: number;
}

export type AffinityEvidenceKind =
    | 'completed'
    | 'listened-through'
    | 'half'
    | 'skip-mid'
    | 'skip-early'
    | 'skip-quick'
    | 'repeat'
    | 'favorite-on'
    | 'favorite-off'
    | 'manual-like'
    | 'manual-dislike'
    | 'exposure-skip'
    | 'long-press-dislike';

export interface AffinityOptions {
    /** 7 | 14 | 30 | 60，默认 14。 */
    halfLifeDays: number;
    /** 长期分数每天回落多少；0 = 不遗忘。 */
    historyDailyDrift: number;
    /** 单日正负各能加多少分。 */
    dailyCap: number;
    /** 单次会话正分上限。 */
    sessionPosCap: number;
    /** 单次会话负分上限。 */
    sessionNegCap: number;
    /** recent 冲到多少才允许抬 history。 */
    promoteFloor: number;
}
