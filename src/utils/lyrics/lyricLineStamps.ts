// src/utils/lyrics/lyricLineStamps.ts
// 行首时间戳的唯一格式化入口：左栏「现有来源」、右栏「候选稿」、导入回填都用同一套，
// 免得一边显示 `[00:06.78]`、另一边只剩纯文本（曾经就是这样，用户以为时间戳丢了）。

/** `mm:ss.xx`；负数按 0，超过一小时分钟位继续累计（与 LRC 的行首写法一致）。 */
export const formatLyricTimestamp = (seconds: number): string => {
    const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    const minutes = Math.floor(safe / 60);
    const rest = safe - minutes * 60;
    return `${String(minutes).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}`;
};

export interface StampableLyricLine {
    startTime: number;
    text: string;
}

/**
 * 一行在文本框里的样子：带时间轴的来源在行首补 `[mm:ss.xx]`；无时间轴 / 首行时间未知
 * （startTime 为 0 或负数）就保持纯文本，别写一个假时间戳。
 */
export const stampedLyricLineText = (line: StampableLyricLine, timed: boolean): string => (
    timed && line.startTime > 0 ? `[${formatLyricTimestamp(line.startTime)}] ${line.text}` : line.text
);

/** 把整段歌词按行拼成文本框内容；`timed` 为 false 时退化成纯文本。 */
export const joinStampedLyricLines = (lines: readonly StampableLyricLine[], timed: boolean): string => (
    lines.map(line => stampedLyricLineText(line, timed)).join('\n')
);

export interface StampableWord {
    text: string;
    startTime: number;
}

export interface StampableWordLine extends StampableLyricLine {
    words?: readonly StampableWord[];
}

/**
 * 一行的原始样子，逐字时间就地写进字与字之间：`[00:25.38]These<00:25.60> scars`。
 * 第一颗字的章就是行首章，不再重复；字序按 `line.text` 里出现的先后插，插不进去的字放弃
 * （宁可少一个数字，也不把时间戳塞进错的字缝里）。
 */
export const stampedWordLineText = (line: StampableWordLine, timed: boolean): string => {
    const head = timed && line.startTime > 0 ? `[${formatLyricTimestamp(line.startTime)}] ` : '';
    const words = line.words ?? [];
    if (words.length < 2) return `${head}${line.text}`;
    let cursor = 0;
    let out = '';
    for (let index = 0; index < words.length; index += 1) {
        const word = words[index];
        const text = word.text.trim();
        if (!text) continue;
        const at = line.text.indexOf(text, cursor);
        if (at < 0) continue;
        out += line.text.slice(cursor, at);
        if (index > 0 && word.startTime > 0) out += `<${formatLyricTimestamp(word.startTime)}>`;
        out += line.text.slice(at, at + text.length);
        cursor = at + text.length;
    }
    return `${head}${out}${line.text.slice(cursor)}`;
};

/** 整段按 `stampedWordLineText` 拼；没有逐字的那一行自然只有行首章。 */
export const joinStampedWordLines = (lines: readonly StampableWordLine[], timed: boolean): string => (
    lines.map(line => stampedWordLineText(line, timed)).join('\n')
);
