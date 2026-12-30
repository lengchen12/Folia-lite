// src/types/yearReview.ts
//
// 年度总结（Year in Review）的冻结模型。
//
// 一条记录 = 一张冲好的照片：生成那一刻把该年能算出来的数字与「渲染需要的一切」
// （歌名、艺人、时长、封面 assetId、行时间）都抄进来，之后库怎么变都不影响这张照片。
// 所以这里只有值结构，没有任何 `songId` 之类的「回头再查库」字段——要跳转时用快照里
// 已经抄好的 id，查不到就当作没有。
//
// P1 只有两页（相遇、这一年有多长）；后面几页在 P2 追加，页面是判别联合，加新 kind
// 不影响已存的记录（渲染端对未知 kind 有兜底）。

/** 每页的稳定键：写进 `prose.pages` 当索引，和排队顺序无关。 */
export type YearReviewPageKey =
    | 'opening'
    | 'encounter'
    | 'span'
    | 'rhythm'
    | 'anthem'
    | 'top-songs'
    | 'credits'
    | 'ratings'
    | 'unheard'
    | 'letter';

/** 年度记录或跨整个生涯的汇总记录。 */
export type YearReviewScope = 'year' | 'career';

/** 第一页：你和 folia-lite 的相遇。 */
export interface YearReviewEncounterPage {
    kind: 'encounter';
    key: 'encounter';
    /** 第一次收听的那一天（听众日序号）。 */
    firstDay: number;
    /** 从那天到今天过了多少天。 */
    daysSinceFirstDay: number;
    /** 这一年里有多少天按下了播放。 */
    daysListened: number;
}

/** 第二页：这一年有多长。 */
export interface YearReviewSpanPage {
    kind: 'span';
    key: 'span';
    year: number;
    plays: number;
    completed: number;
    /** 这一年出现过的不同歌曲数。 */
    songs: number;
    heardMs: number;
    daysListened: number;
    /** 这一年里最长的连续收听天数。 */
    longestStreak: number;
    /** 单次听最久的一次（毫秒）；明细缺失是 null。 */
    longestSessionMs: number | null;
    /** 十二个月各一格（从 1 月到 12 月，缺的月份也是 0）。 */
    months: ReadonlyArray<{ month: string; plays: number; heardMs: number }>;
    /** 生涯汇总用：首播年到当前年，每年一格（含空年）；年度记录没有这个字段。 */
    yearBuckets?: ReadonlyArray<{ year: number; plays: number; heardMs: number }>;
}

/** 冻在页面里的歌：只抄渲染要用的字段，之后库里删了也不影响这一年。 */
export interface YearReviewSongSnapshot {
    id: string;
    title: string;
    artist: string;
    album: string;
    coverAssetId: string | null;
    durationMs: number;
    /** 发行年；标签缺失是 null（年代页要把它算进「年份不详」）。 */
    year: number | null;
    /** 这一年听了多少次、合计多久。 */
    plays: number;
    heardMs: number;
}

/** 第三页：作息。只有三年内的年份才有明细，所以这一页可能缺席。 */
export interface YearReviewRhythmPage {
    kind: 'rhythm';
    key: 'rhythm';
    /** 24 个小时各有多少次播放。 */
    hours: number[];
    /** 周一 … 周日。 */
    weekdays: number[];
    /** 0–5 点开始的播放次数。 */
    lateNightPlays: number;
    /** 次数最多的小时/星期几；全空是 null。 */
    peakHour: number | null;
    peakWeekday: number | null;
}

/** 第四页：年度之歌。 */
export interface YearReviewAnthemPage {
    kind: 'anthem';
    key: 'anthem';
    song: YearReviewSongSnapshot;
    /** 这一年第一次/最后一次听它的时间戳；明细缺失时退回 null。 */
    firstPlayedAt: number | null;
    lastPlayedAt: number | null;
    /** 生涯汇总用：来自 play_daily 的最早/最晚播放日（听众日序号）。 */
    firstPlayedDay?: number | null;
    lastPlayedDay?: number | null;
}

/** 第五页：Top 10。 */
export interface YearReviewTopSongsPage {
    kind: 'top-songs';
    key: 'top-songs';
    songs: YearReviewSongSnapshot[];
}

export interface YearReviewCreditEntry {
    name: string;
    plays: number;
}

/** 年代的固定档位；文案在 i18n 里按 key 取。 */
export type YearReviewDecadeKey = 'pre-1980' | '1980s' | '1990s' | '2000s' | '2010s' | '2020s' | 'unknown';

/** 第六页：艺人 / 专辑 / 年代。 */
export interface YearReviewCreditsPage {
    kind: 'credits';
    key: 'credits';
    artists: YearReviewCreditEntry[];
    albums: Array<YearReviewCreditEntry & { artist: string }>;
    /** 按播放次数加权的年代分布，七档永远齐全。 */
    decades: Array<{ key: YearReviewDecadeKey; plays: number }>;
}

/** 第七页：收藏与评级。 */
export interface YearReviewRatingsPage {
    kind: 'ratings';
    key: 'ratings';
    /** 5..1 心各有多少首歌。 */
    counts: Array<{ rating: 1 | 2 | 3 | 4 | 5; songs: number }>;
    /** 这一年新建的歌单数（不含内置）。 */
    newPlaylists: number;
}

/** 第八页：遗珠。 */
export interface YearReviewUnheardGroup {
    /** 今年听得多的歌手。 */
    artist: string;
    /** 这一年听了这位歌手多少次。 */
    plays: number;
    /** 这位歌手名下今年没播过的歌（每组几首，够填版面）。 */
    songs: YearReviewSongSnapshot[];
}

export interface YearReviewUnheardPage {
    kind: 'unheard';
    key: 'unheard';
    /** 推荐覆盖的熟悉歌手数（最多 5 位）。2026-12-08 之前的快照没有这两个字段。 */
    familiarArtists?: number;
    /** 这些歌手名下今年一次没播过的歌总数。旧快照同样可能缺。 */
    unheardTotal?: number;
    /**
     * 按歌手分组推荐。
     *
     * 可选是因为 2026-12-08 之前的快照是另一副形状（`addedThisYear` / `playedThisYear` /
     * `unheard` 平铺），那些记录已经存在库里，读的时候要能退回平铺，不能崩。
     */
    groups?: YearReviewUnheardGroup[];
    /** 旧形状：这一年入库的曲数（只为读旧快照保留）。 */
    addedThisYear?: number;
    /** 旧形状：这一年播过的曲数。 */
    playedThisYear?: number;
    /** 旧形状：平铺的遗珠（没有按歌手分组）。 */
    unheard?: YearReviewSongSnapshot[];
}

/**
 * 第九页：写给你的一封信。
 *
 * 正文不在这里：模板层（i18n）与将来的 AI 层都读 `record.stats` 自己成文，
 * 这一页只负责「到这里该说人话了」这件事。
 */
export interface YearReviewLetterPage {
    kind: 'letter';
    key: 'letter';
}

export type YearReviewPage =
    | YearReviewEncounterPage
    | YearReviewSpanPage
    | YearReviewRhythmPage
    | YearReviewAnthemPage
    | YearReviewTopSongsPage
    | YearReviewCreditsPage
    | YearReviewRatingsPage
    | YearReviewUnheardPage
    | YearReviewLetterPage;

/** 生成这件东西的全部依据。文案层只允许引用这里有的数字。 */
export interface YearReviewStats {
    year: number;
    /** 这道照片覆盖到的最后一天（未结束的年份 = 今天）。 */
    throughDay: number;
    /** 有史以来第一次收听的那一天；一次都没听过是 null。 */
    encounterDay: number | null;
    daysListened: number;
    plays: number;
    completed: number;
    skipped: number;
    heardMs: number;
    songs: number;
    /** 这一年里最长的连续收听天数。 */
    longestStreak: number;
    /** 这一年里存进去的日行数（「够不够生成」的门槛看它）。 */
    dailyRows: number;
}

export interface YearReviewProse {
    /** 'template' = 纯模板；'ai' = 至少有一段来自模型。 */
    source: 'template' | 'ai';
    /** 开场页那一句（可以只是一句模板）。 */
    opening: string;
    /** 每页一句装饰评语，按页面 key。 */
    pages: Record<string, string>;
    /** 尾声之前那篇小作文；P1 为空串。 */
    essay: string;
}

export interface YearReviewRecord {
    /** 主键，就是年份的字符串形式。 */
    id: string;
    /** 记录的作用域；旧记录缺这个字段时读取归一化为 'year'。 */
    scope: YearReviewScope;
    year: number;
    generatedAt: number;
    /** 覆盖到的最后一天，与签名一起用来判断「值不值得更新」。 */
    throughDay: number;
    /** 生成时的口径版本 + 规模，重算前先比它。 */
    signature: string;
    pages: YearReviewPage[];
    stats: YearReviewStats;
    prose: YearReviewProse;
}
