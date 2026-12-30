// src/utils/lyrics/lyricsLanguage.ts
// 「这段歌词已经是中文了吗」——工作台的翻译动作和批量处理都要用它。
//
// 为什么需要：翻译的方向固定是「翻译为中文」。对一首中文歌再翻一遍，模型只会把好好的中文改坏，
// 所以第一步是判断而不是盲翻。判据故意粗：汉字占字母类字符的一半以上就算中文；
// 中英混排的歌（副歌有英文）仍然算中文，因为它的主体是中文，翻英文那几句没有收益。

// 假名与韩文是「不是中文」的决定性反证：日文歌词里汉字常常过半，只看汉字占比会把
// `水面に散った 琥珀の枯れ叶を` 这样的行当成中文而跳过翻译（用户 2026-12-30）。
const KANA_OR_HANGUL = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** True when `text` is Chinese rather than Japanese/Korean mixed with Han characters. */
export const looksChinese = (text: string): boolean => {
    if (KANA_OR_HANGUL.test(text)) return false;
    const han = text.match(/[\u3400-\u4dbf\u4e00-\u9fff]/g)?.length ?? 0;
    const letters = text.match(/\p{L}/gu)?.length ?? 0;
    return letters > 0 && han / letters >= 0.5;
};

/** True when most of the lines read as Chinese; used to skip a whole song's translation pass. */
export const isMostlyChinese = (lines: ReadonlyArray<string>): boolean => {
    const texts = lines.map(line => line.trim()).filter(line => line.length > 0);
    if (texts.length === 0) return false;
    const chinese = texts.filter(line => looksChinese(line)).length;
    return chinese * 2 >= texts.length;
};
