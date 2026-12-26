// 歌词文本逐字繁转简：仅转换汉字字形，不做词语/地区用词替换，也不碰 XML 标签与属性。
import { t2sConverter } from '../../utils/lyrics/matchScore';
const HAN_CHAR = /\p{Script=Han}/u;
const convertedChars = new Map<string, string>();

export const toSimplifiedChineseByChar = (text: string): string => {
    if (!text) return text;
    let out = '';
    for (const char of text) {
        if (!HAN_CHAR.test(char)) {
            out += char;
            continue;
        }
        let converted = convertedChars.get(char);
        if (converted === undefined) {
            converted = t2sConverter(char);
            convertedChars.set(char, converted);
        }
        out += converted;
    }
    return out;
};

const TTML_TOKEN_RE = /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<[^>]*>|[^<]+/g;

/** 只转换 TTML 文本节点与 CDATA 内容中的汉字，保留标签、属性、时间轴及实体。 */
export const toSimplifiedChineseTtml = (raw: string): string => {
    if (!raw) return raw;
    return raw.replace(TTML_TOKEN_RE, token => {
        if (token.startsWith('<![CDATA[') && token.endsWith(']]>')) {
            return `<![CDATA[${toSimplifiedChineseByChar(token.slice(9, -3))}]]>`;
        }
        return token.startsWith('<') ? token : toSimplifiedChineseByChar(token);
    });
};
