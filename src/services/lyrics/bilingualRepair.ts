import { censusText, type ScriptId } from './lyricsLanguage';

// src/services/lyrics/bilingualRepair.ts
// 双语歌词的「修复」：很多老中文字幕是一行英文 + 一行中文并排存下来的，中文行被当成独立歌词，
// 播放时两行都亮、译者栏也是空的。这里只做一件事——把那两行合并成「英文行 + 中文译文」，
// 再删掉多出来的中文行；同一行里用 / （） 拼着的也拆开。
//
// 判定完全基于本次任务的脚本清点（与 lyricsLanguage 共用 censusText），不猜意思：
// 目标语言覆盖的脚本占比 ≥ 60% 的行算「目标语言行」，< 60% 且主导脚本不在目标集合里的算「外语行」。
// 拿不准的情况一律不动：连续多行外语只配最后一行，其余记 ambiguous 供 UI 提示。
export type BilingualTarget = 'zh' | 'ja' | 'ko' | 'en' | 'id' | 'ru' | 'other';

export type BilingualRepairLine = {
    index: number;
    text: string;
    translation?: string;
};

export type BilingualPair = {
    foreignIndex: number;
    localIndex: number;
    foreignText: string;
    localText: string;
};

export type BilingualInline = {
    index: number;
    foreignText: string;
    localText: string;
};

export type BilingualRepairPlan = {
    pairs: BilingualPair[];
    inline: BilingualInline[];
    /** 连续的外语行里没被配对、也没有对应目标语言行的条数。 */
    ambiguous: number;
    /** 已经带有译文、因此跳过的行数。 */
    skipped: number;
};

const TARGET_SCRIPTS: Record<BilingualTarget, ReadonlySet<ScriptId>> = {
    zh: new Set(['han']),
    ja: new Set(['hiragana', 'katakana', 'han']),
    ko: new Set(['hangul', 'han']),
    en: new Set(['latin']),
    id: new Set(['latin']),
    ru: new Set(['cyrillic']),
    other: new Set(),
};

const DOMINANT_SHARE = 0.6;

const scriptShare = (text: string): { dominant: ScriptId | null; share: number } => {
    // 空行（字幕里的空行、只剩时间戳的行）在 census 里没有条目：没有字就没有主导文字。
    const censusLines = censusText(text);
    if (censusLines.length === 0) return { dominant: null, share: 0 };
    const line = censusLines[0];
    let total = 0;
    let top: ScriptId | null = null;
    let topCount = 0;
    for (const [script, count] of Object.entries(line.census) as [ScriptId, number][]) {
        total += count;
        if (count > topCount) {
            top = script;
            topCount = count;
        }
    }
    return { dominant: total > 0 ? top : null, share: total > 0 ? topCount / total : 0 };
};

/** 「英文 / 中文」「英文（中文）」「英文 | 中文」这类同一行双语。 */
const INLINE_SEPARATORS = [/\s+\/\s+/, /\s*[（(]\s*/, /\s+\|\s+/, /\s+—\s+/];

/** 目标语言那半边的字符集；要按「哪一段是目标语言」切行，得先知道目标语言长什么样。 */
const LOCAL_SCRIPT_PATTERN: Record<BilingualTarget, RegExp | null> = {
    zh: /[\p{Script=Han}]/u,
    ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
    ko: /[\p{Script=Hangul}\p{Script=Han}]/u,
    en: /[\p{Script=Latin}]/u,
    id: /[\p{Script=Latin}]/u,
    ru: /[\p{Script=Cyrillic}]/u,
    other: null,
};

/** 字母（任意文字）：只有字母算「外文那半边的料」，数字、标点、空白不算。 */
const LETTER = /\p{L}/u;

/**
 * 假名与韩文。目标语言是中文时它们是**决定性**的反证：日文歌词里汉字与假名自然混排，
 * 只看「有没有汉字」会把一行日文从中途切开，把后半句当成中文译文
 * （2026-12-11 用户截图：整首日文歌被逐行对折，`負けないこと投げ出さないこと` 被拆成
 * `さないこと` + `負けないこと投げ出`）。日文行、韩文行在中文任务里一律不算「中文那半边」。
 */
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HANGUL = /[\p{Script=Hangul}]/u;

const hasKana = (text: string): boolean => KANA.test(text);

/** 切点两侧残留的标点与空白：拆完要擦掉，否则译文会带着一个孤零零的逗号。 */
const EDGE_DECORATION = /^[\s，、,;；:：.。!！?？~～\-—…·'"“”‘’/|]+|[\s，、,;；:：.。!！?？~～\-—…·'"“”‘’/|]+$/gu;

const trimDecoration = (text: string): string => text.replace(EDGE_DECORATION, '').trim();

/**
 * 署名/版权行的字段名。这类行即使中英混排也不是「一句原文 + 一句译文」：
 * 拆开只会让原文行只剩「Lyrics by」、人名被当成译文（用户 2026-12-11 第 3 条）。
 */
const CREDIT_LABEL = /(?:\b(?:lyrics|composed|written|music|produced|producer|arranged|mixed|mastered|recorded|vocals|guitars?|keyboards?|drums?|executive|album|artist)\b)|^(?:作词|作曲|编曲|制作|出品|监制|录音|混音|母带|和声|合声|吉他|键盘|鼓手|演唱|原唱|伴唱|词|曲)/iu;

/** 目标文字的字符数：`你好` 是 2，`Myx Moscato` 是 0。判断「哪半边是译文」用它，不用占比。 */
const localCharCount = (text: string, target: BilingualTarget): number => {
    const pattern = LOCAL_SCRIPT_PATTERN[target];
    if (!pattern) return 0;
    return Array.from(text).filter(char => pattern.test(char)).length;
};

/**
 * 一行里「外文在前、目标语言在后」但**没有任何分隔符**的那种：
 * `Every night in my dreams每一个夜晚`、`Расцветали яблони и груши苹果树梨树花开`。
 * 这类行在真实字幕里非常多，`/` 和 `（）` 那套分隔符一条都命中不了。
 *
 * 切点在**脚本边界**上，不在空格上：中间有没有空格、有没有逗号都一样切得开，
 * 因为判据是「这一段是汉字、那一段不是」，不是「这里有没有空白」。
 *
 * 也有两道保险，都是为了「拿不准就不拆——拆错比不拆更糟，译文会串行」：
 * ① 外文那半边必须**没有**目标语言的字符（`第1天 On my way 回家` 就整行不动，
 *    它不是双语对，是混排）。
 * ② 长度门槛挡掉 `MP3播放器`、`AK47步枪` 这类把型号当外语的假阳性：外文那半边不足 4 个字母时
 *    必须自带空格，也就是必须是一个词组，而不是粘在汉字上的两个字母。
 *
 * 译文那半边**允许夹外文**：真实字幕里「英文 + 中文（中间夹一个歌名/人名）」极多，
 * `It's Myx Moscato如同Myx Moscato`、`B to the a to the n to the g to the heyB到A再到N再到G` 都是这种。
 * 以前要求译文半边纯中文，这些行一条都认不出来（用户 2026-12-11 反馈「还有非常多这样的案例」）。
 */
const scriptBoundaryParts = (text: string, target: BilingualTarget): [string, string] | null => {
    const local = LOCAL_SCRIPT_PATTERN[target];
    if (!local) return null;
    const chars = Array.from(text);
    const isLocal = chars.map(char => local.test(char));

    /** 外文那半边不许有目标语言字符、且要够长；译文那半边至少要有一个目标语言字符。 */
    const accept = (head: string, tail: string, foreignSide: 'head' | 'tail'): [string, string] | null => {
        const foreignSpan = Array.from(foreignSide === 'head' ? head : tail);
        const localSpan = Array.from(foreignSide === 'head' ? tail : head);
        if (foreignSpan.some(char => local.test(char))) return null;
        const foreignLetters = foreignSpan.filter(char => LETTER.test(char)).length;
        const localLetters = localSpan.filter(char => local.test(char)).length;
        if (foreignLetters < 2 || localLetters < 1) return null;
        if (foreignLetters < 4 && !/\s/.test(foreignSpan.join(''))) return null;
        // ④ 目标语言是中文时，两边都不许出现假名/韩文：日文行里「汉字 + 假名」混排，
        //    只按「第一个汉字」切会把一句日文腰斩（见 KANA 的注释）。日文歌不拆比拆错好——
        //    拆错的译文会串行，还会在第 3 步被当成中文译文写进曲库。
        if (target === 'zh' && localSpan.some(char => KANA.test(char) || HANGUL.test(char))) return null;
        if (target === 'zh' && foreignSpan.some(char => KANA.test(char))) return null;
        // ③ 「标签 + 人名」不拆：`Lyrics by 苏朵`、`制作人 Produced by 刘涛`。
        //    冒号那一侧是短标签，不是歌词正文；拆开会让第 3 步的原文行只剩一个孤零零的
        //    `Lyrics by`、人名跑到译文行去（用户 2026-12-11 第 3 条：那两个人名不该消失）。
        if (/[:：]\s*$/.test(foreignSpan.join(''))) return null;
        if (CREDIT_LABEL.test(foreignSpan.join(''))) return null;
        return [head, tail];
    };

    const build = (cut: number, foreignSide: 'head' | 'tail'): [string, string] | null => {
        const head = trimDecoration(chars.slice(0, cut).join(''));
        const tail = trimDecoration(chars.slice(cut).join(''));
        if (!head || !tail) return null;
        return accept(head, tail, foreignSide);
    };

    // ① 外文在前：第一个目标语言字符就是切点（`Every night in my dreams每一个夜晚`）。
    const firstLocal = isLocal.indexOf(true);
    if (firstLocal > 0) {
        const parts = build(firstLocal, 'head');
        if (parts) return parts;
    }

    // ② 目标语言在前：「每一个夜晚Every night in my dreams」这种反过来的写法。
    let lastLocal = -1;
    for (let index = chars.length - 1; index >= 0; index -= 1) {
        if (isLocal[index]) {
            lastLocal = index;
            break;
        }
    }
    if (lastLocal >= 0 && lastLocal < chars.length - 1) {
        const parts = build(lastLocal + 1, 'tail');
        if (parts) return parts;
    }

    return null;
};

const inlineParts = (text: string, target?: BilingualTarget): [string, string] | null => {
    for (const separator of INLINE_SEPARATORS) {
        const flags = separator.flags.includes('g') ? separator.flags : `${separator.flags}g`;
        for (const match of text.matchAll(new RegExp(separator.source, flags))) {
            const index = match.index;
            const head = text.slice(0, index).trim();
            let tail = text.slice(index + match[0].length).trim();
            // 括号形式：去掉右括号。
            tail = tail.replace(/[）)]\s*$/, '').trim();
            // 署名行不拆：`Lyrics by：苏朵`、`制作人：刘涛`。冒号前是人员/版权的字段名，
            // 不是歌词的一半；拆开只会让原文行只剩标签、人名被当成译文（用户 2026-12-11 第 3 条）。
            if (!head || !tail || CREDIT_LABEL.test(head)) continue;
            // 分隔符也可能落在译文内部（中文译文里的括号、斜杠）。真正能用的切分必须一边有目标
            // 语言文字、另一边完全没有；否则继续找下一个分隔符，最后退到脚本边界
            // （用户 2026-12-30：`Do you believe it... 你相信吗？你可以接受（上帝是女孩）吗？`）。
            if (target) {
                const headLocal = localCharCount(head, target);
                const tailLocal = localCharCount(tail, target);
                if (!((headLocal === 0 && tailLocal > 0) || (headLocal > 0 && tailLocal === 0))) continue;
            }
            return [head, tail];
        }
    }
    return target ? scriptBoundaryParts(text, target) : null;
};

const classify = (text: string, target: BilingualTarget): 'local' | 'foreign' | 'mixed' => {
    const scripts = TARGET_SCRIPTS[target];
    if (scripts.size === 0) return 'mixed';
    const { dominant, share } = scriptShare(text);
    if (!dominant || share < DOMINANT_SHARE) return 'mixed';
    if (!scripts.has(dominant)) return 'foreign';
    // 中文任务里带假名/韩文的行不是中文：日文歌词的汉字占比常常过 60%
    // （`それが一番大事` 就是 4 汉字 3 假名），按占比会把它当成「中文译文行」去配前一行外文。
    // 注意这一条只在「主导脚本本来就是目标语言」时才生效：全日文行仍然算 foreign，
    // 这样「日文行 + 中文译文行」还能按跨行配对认出来。
    if (target === 'zh' && (hasKana(text) || HANGUL.test(text))) return 'mixed';
    return 'local';
};

export const detectBilingualRepair = (
    lines: readonly BilingualRepairLine[],
    target: BilingualTarget,
    restored: readonly string[] = [],
): BilingualRepairPlan => {
    const plan: BilingualRepairPlan = { pairs: [], inline: [], ambiguous: 0, skipped: 0 };
    const ordered = [...lines].sort((left, right) => left.index - right.index);
    // 人手工还原过的行：正文原样留在那里，既不拆、也不参与跨行配对。存正文不存行号，
    // 因为识别本身会删行/改行，行号在下一次运行时已经不是同一行。
    const kept = new Set(restored.map(text => text.trim()).filter(Boolean));
    const isKept = (text: string): boolean => kept.has(text.trim());


    // 第一遍：只看「同一行里外文 + 目标语言」的写法。必须先跑完这一遍，再谈跨行配对——
    // 两件事挤在一个循环里时，「连续外语行凑一对」的跳转会**跨过**中间那些行内双语行，
    // 它们永远等不到自己的切分（真实歌词文件里 74 行有 71 行被跳掉，只剩 2 行拆开）。
    const inlineAt = new Map<number, BilingualInline>();
    for (const line of ordered) {
        if (line.translation?.trim()) {
            plan.skipped += 1;
            continue;
        }
        if (isKept(line.text)) continue;
        const parts = inlineParts(line.text, target);
        if (!parts) continue;
        const [head, tail] = parts;
        // 哪半边是译文看「有没有目标语言的字符」，不看 60% 占比：`It's Myx Moscato如同Myx Moscato`
        // 的译文半边外文字母比汉字多得多，按占比会被判成外语行，整行就认不出来。
        const headLocal = localCharCount(head, target);
        const tailLocal = localCharCount(tail, target);
        if (headLocal === 0 && tailLocal > 0) {
            inlineAt.set(line.index, { index: line.index, foreignText: head, localText: tail });
        } else if (headLocal > 0 && tailLocal === 0) {
            inlineAt.set(line.index, { index: line.index, foreignText: tail, localText: head });
        }
    }
    plan.inline = [...inlineAt.values()].sort((left, right) => left.index - right.index);

    // 第二遍：一行外文 + 紧跟一行目标语言。行内双语行与已有译文的行都是「已经处理过」的边界，
    // 配对不得跨过它们。
    const isSettled = (line: BilingualRepairLine): boolean => Boolean(line.translation?.trim())
        || inlineAt.has(line.index)
        || isKept(line.text);
    let i = 0;
    while (i < ordered.length) {
        const line = ordered[i];
        if (isSettled(line) || classify(line.text, target) !== 'foreign') {
            i += 1;
            continue;
        }
        const run: BilingualRepairLine[] = [line];
        let next = i + 1;
        while (next < ordered.length && !isSettled(ordered[next]) && classify(ordered[next].text, target) === 'foreign') {
            run.push(ordered[next]);
            next += 1;
        }
        const follower = next < ordered.length ? ordered[next] : null;
        const canPair = follower !== null
            && !follower.translation?.trim()
            && !inlineAt.has(follower.index)
            && classify(follower.text, target) === 'local';
        if (canPair) {
            const foreign = run[run.length - 1];
            plan.pairs.push({
                foreignIndex: foreign.index,
                localIndex: follower.index,
                foreignText: foreign.text,
                localText: follower.text,
            });
            plan.ambiguous += run.length - 1;
            i = next + 1;
        } else {
            plan.ambiguous += run.length;
            i = next;
        }
    }
    return plan;
};

export const hasBilingualRepair = (plan: BilingualRepairPlan): boolean =>
    plan.pairs.length > 0 || plan.inline.length > 0;

/** 把计划翻成草稿编辑：先写译文（不改变行数），再删行，顺序不能反。 */
export const planDraftEdits = (plan: BilingualRepairPlan): {
    texts: Map<number, string>;
    translations: Map<number, string>;
    deleted: Set<number>;
} => {
    const texts = new Map<number, string>();
    const translations = new Map<number, string>();
    const deleted = new Set<number>();
    for (const pair of plan.pairs) {
        texts.set(pair.foreignIndex, pair.foreignText);
        translations.set(pair.foreignIndex, pair.localText);
        deleted.add(pair.localIndex);
    }
    for (const inline of plan.inline) {
        texts.set(inline.index, inline.foreignText);
        translations.set(inline.index, inline.localText);
    }
    return { texts, translations, deleted };
};

/**
 * 被拆开的那一行在来源正文里的原样。
 *
 * 同一行里外文与中文混排的写法不止「外文在前、中文在后」一种：`作词：Andy Love`、
 * `(副歌) 我爱你 I love you` 都算。识别只负责把这行切成两半（正文 / 译文），还原时要是
 * 只把两半首尾相接，顺序和分隔符就都没了——`作词：Andy Love` 会被拼成 `Andy Love作词：`。
 * 所以还原优先回来源正文里找那一行：两半都在、且多出来的字符只有标点空格，就原样还回去。
 */
const LOOKUP_NOISE = /[\s:：,，、.;；/|·\-—–_"'“”‘’()（）[\]【】]/g;
const normalizeForLookup = (value: string): string => value.toLowerCase().replace(LOOKUP_NOISE, '');

export const originalLineFor = (
    texts: readonly string[],
    text: string,
    translation: string,
): string | null => {
    const head = normalizeForLookup(text);
    const tail = normalizeForLookup(translation);
    if (!head || !tail) return null;
    const whole = `${head}${tail}`;
    const reverse = `${tail}${head}`;
    let loose: string | null = null;
    for (const candidate of texts) {
        const line = normalizeForLookup(candidate);
        if (!line) continue;
        if (line === whole || line === reverse) return candidate.trim();
        // 多出来的字符只能是标点/空格（归一化时已经去掉），否则副歌里包含这两个片段的另一句
        // 长行会先把这一行抢走。
        if (!loose && line.includes(head) && line.includes(tail) && line.length <= whole.length + 2) {
            loose = candidate.trim();
        }
    }
    return loose;
};

/** 第 4 步「校对与保存」直接渲染用的内容：一行原文 + 一行译文。 */
export type BilingualPairRow = {
    index: number;
    text: string;
    /** 空串表示这行还没有译文。 */
    translation: string;
    startMs: number;

};

/**
 * 把草稿/曲库里的歌词整理成「一对一行」的展示序列：已有译文的照搬，行内双语的拆开，
 * 外语行与其后的中文行配对（配对的中文行不再单独出现）。第 4 步与「写入曲库」共用这一份，
 * 保证屏幕上看到的和写进曲库的是同一件事。
 */
export const buildBilingualPairs = (
    lines: readonly (BilingualRepairLine & { startMs?: number })[],
    target: BilingualTarget,
    restored: readonly string[] = [],
): BilingualPairRow[] => {
    // 空行先剔掉：字幕里常拿空行分行，配对必须看「文字行」的相邻关系，空行不占位、也不该画成一对空行。
    const ordered = [...lines]
        .filter(line => line.text.trim())
        .sort((left, right) => left.index - right.index);
    const plan = detectBilingualRepair(ordered, target, restored);
    const pairsByIndex = new Map(plan.pairs.map(pair => [pair.foreignIndex, pair]));
    const inlineByIndex = new Map(plan.inline.map(inline => [inline.index, inline]));
    const pairedLocal = new Set(plan.pairs.map(pair => pair.localIndex));
    const rows: BilingualPairRow[] = [];
    for (const line of ordered) {
        // 空行不参与配对，也不占一行：字幕里的空行没有正文，画出来是一对空行。
        if (!line.text.trim()) continue;
        if (pairedLocal.has(line.index)) continue;
        const startMs = line.startMs ?? 0;
        const existing = line.translation?.trim();
        if (existing) {
            rows.push({ index: line.index, text: line.text.trim(), translation: existing, startMs });
            continue;
        }
        const pair = pairsByIndex.get(line.index);
        if (pair) {
            rows.push({ index: line.index, text: pair.foreignText, translation: pair.localText, startMs });
            continue;
        }
        const inline = inlineByIndex.get(line.index);
        if (inline) {
            rows.push({ index: line.index, text: inline.foreignText, translation: inline.localText, startMs });
            continue;
        }
        rows.push({ index: line.index, text: line.text.trim(), translation: '', startMs });
    }
    return rows;
};
