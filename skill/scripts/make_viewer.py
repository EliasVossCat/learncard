#!/usr/bin/env python3
"""产出一个不带数据的通用查看器：viewer.html

用法:
    python make_viewer.py -o viewer.html

它做的只有一件事：把 note-shell.html 里的数据插槽清空、把 FSRS 塞进去。
产出的 viewer.html 能打开任何符合 schema 的 .learn.json（拖进去或点选）。

分发时只发这一个文件；每份材料是几 KB 的 .learn.json，不是几百 KB 的 HTML。
"""
import argparse
import sys
from pathlib import Path

if sys.platform == "win32":
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass

ROOT = Path(__file__).resolve().parent.parent
SHELL = ROOT / "assets" / "note-shell.html"
FSRS = ROOT / "assets" / "ts-fsrs.umd.js"
DATA_SLOT = "<!--__DATA__-->"
FSRS_SLOT = "<!--__FSRS__-->"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("-o", "--out", default="viewer.html")
    ap.add_argument("--no-fsrs", action="store_true", help="不内联调度器（体积更小，但没有复习排期）")
    args = ap.parse_args()

    shell = SHELL.read_text(encoding="utf-8")
    if DATA_SLOT not in shell or FSRS_SLOT not in shell:
        sys.exit("  x note-shell.html 缺少插槽")

    fsrs_src = "" if args.no_fsrs else FSRS.read_text(encoding="utf-8")
    html = shell.replace(FSRS_SLOT, fsrs_src, 1).replace(DATA_SLOT, "", 1)

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding="utf-8")
    kb = out.stat().st_size / 1024
    print(f"  ok {out}  ({kb:.0f} KB，不含数据)")


if __name__ == "__main__":
    main()
