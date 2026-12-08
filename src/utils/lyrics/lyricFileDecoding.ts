// src/utils/lyrics/lyricFileDecoding.ts
// Turns the raw bytes of a lyric file into text. Reading with `File.text()` assumes UTF-8, which
// garbles two common kinds of file in the wild:
// - Kugou `.krc` downloads, which are XOR-encrypted and zlib-compressed behind a "krc1" header.
// - LRC saved by older Chinese tools, which is GBK rather than UTF-8.
//
// Text decoding order: a BOM wins; otherwise strict UTF-8; when that fails, GB18030 (a superset
// of GBK). Big5 or Shift_JIS files still come out wrong, same as before, but no longer as U+FFFD.
//
// Line endings are normalised to "\n" as well. The same tools write "\r\r\n" or a bare "\r", and
// the LRC parser splits on "\n" only, so the leftover "\r" made every line fail to match.

// KRC 解密原先放在 services/onlineMusic/kugou 下（酷狗平台目录）。它不联网——只是「跳过 krc1 头、
// 与固定密钥异或、再解 zlib」——所以平台目录删掉后把它整体搬到这里，行为逐字不变。
const KRC_MAGIC = [0x6b, 0x72, 0x63, 0x31]; // "krc1"
const KRC_KEY = new Uint8Array([64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105]);

const decompressDeflate = async (bytes: Uint8Array): Promise<string> => {
    const stream = new DecompressionStream('deflate');
    const writer = stream.writable.getWriter();
    writer.write(new Uint8Array(bytes)).catch(() => {});
    writer.close().catch(() => {});

    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (value) chunks.push(value);
            if (done) break;
        }
    } finally {
        reader.releaseLock();
    }

    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const joined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        joined.set(chunk, offset);
        offset += chunk.length;
    }
    return new TextDecoder('utf-8').decode(joined);
};

/** 解密酷狗 KRC：跳过 4 字节 `krc1` 头，与固定密钥异或，再解压。 */
const krcDecrypt = async (encrypted: Uint8Array): Promise<string> => {
    if (encrypted.length <= 4) throw new Error('Invalid KRC data: too short');
    const data = encrypted.subarray(4);
    const decrypted = new Uint8Array(data.length);
    for (let index = 0; index < data.length; index += 1) {
        decrypted[index] = data[index] ^ KRC_KEY[index % KRC_KEY.length];
    }
    return decompressDeflate(decrypted);
};

const startsWith = (bytes: Uint8Array, prefix: readonly number[]): boolean => (
    bytes.length >= prefix.length && prefix.every((value, index) => bytes[index] === value)
);

export const isEncryptedKrc = (bytes: Uint8Array): boolean => startsWith(bytes, KRC_MAGIC);

export const decodeLyricText = (bytes: Uint8Array): string => {
    if (startsWith(bytes, [0xef, 0xbb, 0xbf])) return new TextDecoder('utf-8').decode(bytes);
    if (startsWith(bytes, [0xff, 0xfe])) return new TextDecoder('utf-16le').decode(bytes);
    if (startsWith(bytes, [0xfe, 0xff])) return new TextDecoder('utf-16be').decode(bytes);

    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        try {
            return new TextDecoder('gb18030').decode(bytes);
        } catch {
            return new TextDecoder('utf-8').decode(bytes);
        }
    }
};

const normalizeLineEndings = (text: string): string => text.replace(/\r\n?/g, '\n');

export const decodeLyricFileBytes = async (bytes: Uint8Array): Promise<string> => normalizeLineEndings(
    isEncryptedKrc(bytes) ? await krcDecrypt(bytes) : decodeLyricText(bytes)
);

export const readLyricFile = async (file: Blob): Promise<string> => (
    decodeLyricFileBytes(new Uint8Array(await file.arrayBuffer()))
);
