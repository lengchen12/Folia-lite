"""可视化核的外部依赖闭包测量（契约 C-5 的量化工具）。

用法：
    python tools/import-closure.py                      # 默认量 ../folia-major/src
    python tools/import-closure.py --src <src目录> --start components/visualizer

输出两个数字：全量闭包（含 import type）与运行期闭包（类型导入被擦除）。
后者才是"要搬多少代码"的真实答案。
"""
from __future__ import annotations

import argparse
import os
import re
import sys
from collections import deque

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

STMT_RE = re.compile(
    r"""(?:^|[\n;])\s*(import|export)\s+([^;]*?)\bfrom\s*['"]([^'"]+)['"]""", re.S)
DYN_RE = re.compile(r"""import\s*\(\s*['"]([^'"]+)['"]\s*\)""")

EXTS = ["", ".ts", ".tsx", ".d.ts", ".js", ".jsx", ".json",
        "/index.ts", "/index.tsx", "/index.js"]


def resolve(spec: str, from_file: str, src: str) -> str | None:
    if spec.startswith("@/"):
        base = os.path.join(src, spec[2:])
    elif spec.startswith("."):
        base = os.path.normpath(os.path.join(os.path.dirname(from_file), spec))
    else:
        return None
    for e in EXTS:
        p = base + e
        if os.path.isfile(p):
            return os.path.normpath(p)
    return None


def is_type_only(clause: str) -> bool:
    c = clause.strip()
    return c.startswith("type ") or c.startswith("type{")


def count_lines(paths) -> int:
    total = 0
    for p in paths:
        try:
            with open(p, encoding="utf-8", errors="ignore") as fh:
                total += sum(1 for _ in fh)
        except OSError:
            pass
    return total


def closure(start: str, src: str, skip_types: bool):
    base = set()
    for root, _dirs, files in os.walk(start):
        for f in files:
            if f.endswith((".ts", ".tsx")):
                base.add(os.path.normpath(os.path.join(root, f)))

    seen, q = set(base), deque(base)
    ext, pkgs = {}, {}

    while q:
        cur = q.popleft()
        try:
            with open(cur, encoding="utf-8", errors="ignore") as fh:
                text = fh.read()
        except OSError:
            continue

        specs = []
        for m in STMT_RE.finditer(text):
            if skip_types and is_type_only(m.group(2)):
                continue
            specs.append(m.group(3))
        specs += [m.group(1) for m in DYN_RE.finditer(text)]

        for spec in specs:
            r = resolve(spec, cur, src)
            if r is None:
                if not (spec.startswith(".") or spec.startswith("@/")):
                    pkg = "/".join(spec.split("/")[:2]) if spec.startswith("@") else spec.split("/")[0]
                    pkgs[pkg] = pkgs.get(pkg, 0) + 1
                continue
            if r not in seen:
                seen.add(r)
                q.append(r)
            if r not in base:
                ext[r] = ext.get(r, 0) + 1

    return base, ext, pkgs


def report(label: str, start: str, src: str, skip_types: bool) -> tuple[int, int]:
    base, ext, pkgs = closure(start, src, skip_types)
    bl, el = count_lines(base), count_lines(ext)
    print(f"===== {label} =====")
    print(f"核本体：{len(base)} 文件 / {bl} 行")
    print(f"外部闭包：{len(ext)} 文件 / {el} 行")
    print(f"合计：{len(base) + len(ext)} 文件 / {bl + el} 行")
    areas: dict[str, int] = {}
    for p in ext:
        rel = os.path.relpath(p, src)
        parts = rel.split(os.sep)
        area = parts[0] if parts[0] != "components" or len(parts) == 1 else "components/" + parts[1]
        areas[area] = areas.get(area, 0) + 1
    print("  分布：" + "，".join(f"{a}={n}" for a, n in sorted(areas.items(), key=lambda kv: -kv[1])[:10]))
    print("  外部包：" + "，".join(f"{k}={v}" for k, v in sorted(pkgs.items(), key=lambda kv: -kv[1])[:12]))
    print()
    return len(ext), el


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=os.path.join(REPO, "..", "folia-major", "src"))
    ap.add_argument("--start", default="components/visualizer")
    args = ap.parse_args()

    src = os.path.abspath(args.src)
    start = os.path.join(src, args.start)
    if not os.path.isdir(start):
        raise SystemExit(f"核目录不存在：{start}")

    report("全量闭包（含 import type）", start, src, skip_types=False)
    report("运行期闭包（类型导入已擦除）", start, src, skip_types=True)


if __name__ == "__main__":
    main()
