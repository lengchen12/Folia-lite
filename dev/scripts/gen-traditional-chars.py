"""生成「繁体专用字」表：src/services/metadata/traditionalChars.ts

口径：一个汉字，若 Windows 的 `LCMapStringEx(LCMAP_SIMPLIFIED_CHINESE)` 把它折成**另一个字**，
那它就是繁体写法（`後`→`后`、`這`→`这`、`發`/`髮`→`发`）；折回自己的（`中`、`国`、`后`、`里`）
简繁同形，不进表。

为什么用系统 API 而不是手写表：Windows 自带 `locale.nls` 的简繁映射，两三千条、含异体，
手抄既抄不全也抄不对。这张表由本脚本一次生成、随仓库提交，运行期零依赖、零出网。

用法（在仓库根目录，Windows）：
    python dev/scripts/gen-traditional-chars.py

重跑只在系统语言表大改时才需要（换一台机器生成的结果也应当一致，脚本会打印字表指纹）。
"""

from __future__ import annotations

import ctypes
import ctypes.wintypes as w
import io
import os

LCMAP_SIMPLIFIED_CHINESE = 0x02000000

BLOCKS = (
    (0x3400, 0x4DBF),  # 扩展 A
    (0x4E00, 0x9FFF),  # 基本区
    (0xF900, 0xFAFF),  # 兼容表意文字
)

OUTPUT = os.path.join('src', 'services', 'metadata', 'traditionalChars.ts')

# 系统会把这些字也折成另一个字，但它们在简体文本里同样常用（著名的著、瞭望的瞭、神祇的祇），
# 收进来会把简体歌单误判成繁体，所以排除。
EXCLUDE = set('著瞭祇')

HEADER = '''/**
 * 繁体专用字表。**不要手改**：由 `dev/scripts/gen-traditional-chars.py` 从 Windows 的
 * `LCMapStringEx(LCMAP_SIMPLIFIED_CHINESE)` 生成——凡是能被折成另一个字的汉字，就是繁体写法。
 *
 * 简繁同形的字（中、国、后、里、面…）不在表里，所以简体文本的命中率接近 0；
 * 异体字（裡/裏、髮/發）都在，因为两者都会被折成同一个简体字。
 *
 * 共 {count} 字，指纹 {fingerprint}。换机器重跑应当得到同一份表。
 */
export const TRADITIONAL_ONLY_CHARS = (
{chars}
);
'''


def load_kernel32():
    k32 = ctypes.WinDLL('kernel32', use_last_error=True)
    k32.LCMapStringEx.argtypes = [
        w.LPCWSTR, w.DWORD, w.LPCWSTR, ctypes.c_int,
        w.LPWSTR, ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ssize_t,
    ]
    k32.LCMapStringEx.restype = ctypes.c_int
    return k32


def simplified_of(k32, ch: str) -> str:
    buf = ctypes.create_unicode_buffer(8)
    n = k32.LCMapStringEx('', LCMAP_SIMPLIFIED_CHINESE, ch, 1, buf, 8, None, None, 0)
    if n <= 0:
        return ch
    return buf.value


def build(k32) -> list[str]:
    chars: list[str] = []
    for start, end in BLOCKS:
        for code in range(start, end + 1):
            ch = chr(code)
            folded = simplified_of(k32, ch)
            if folded != ch and ch not in EXCLUDE:
                chars.append(ch)
    return chars


def fingerprint(chars: list[str]) -> str:
    # FNV-1a 32 位，只用来表明「这张表是哪一次生成的」。
    value = 0x811C9DC5
    for ch in ''.join(chars):
        for byte in ch.encode('utf-8'):
            value = ((value ^ byte) * 0x01000193) & 0xFFFFFFFF
    return f'{value:08x}'


def main() -> None:
    chars = build(load_kernel32())
    unique = ''.join(dict.fromkeys(chars))
    digest = fingerprint(list(unique))
    rows = [unique[i:i + 60] for i in range(0, len(unique), 60)]
    body = '\n'.join(f"    '{row}' +" for row in rows[:-1])
    body += f"\n    '{rows[-1]}'"
    io.open(OUTPUT, 'w', encoding='utf-8', newline='\n').write(
        HEADER.format(count=len(unique), fingerprint=digest, chars=body),
    )
    print(f'wrote {OUTPUT}: {len(unique)} chars, fingerprint {digest}')


if __name__ == '__main__':
    main()
