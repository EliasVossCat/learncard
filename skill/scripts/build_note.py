#!/usr/bin/env python3
"""把一篇材料的「问题 + 要点清单」注入 note-shell.html，产出单文件回想页。

用法:
    python build_note.py sources/note-<slug>.json -o out/note-<slug>.html

校验：每道题必须有 q 和至少 2 条 points；分数靠要点，要点含糊 = 分数没用。
"""
import argparse
import json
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
SLOT = "<!--__DATA__-->"
FSRS_SLOT = "<!--__FSRS__-->"


def validate(d):
    errs, warns = [], []
    if not isinstance(d, dict):
        return ["顶层必须是对象"], warns
    for k in ("id", "title"):
        if not d.get(k):
            errs.append(f"缺少 {k}")
    qs = d.get("questions")
    if not isinstance(qs, list) or not qs:
        return errs + ["questions 必须是非空数组"], warns
    for i, q in enumerate(qs):
        tag = f"questions[{i}]"
        if not isinstance(q, dict):
            errs.append(f"{tag} 不是对象")
            continue
        if not q.get("q"):
            errs.append(f"{tag} 缺少 q")
        pts = q.get("points")
        if not isinstance(pts, list) or len(pts) < 2:
            errs.append(f"{tag}.points 至少 2 条（只有 1 条时分数没有意义）")
        else:
            if len(pts) > 6:
                warns.append(f"{tag} 有 {len(pts)} 个要点，超过 6 条模型容易漏判")
            for j, p in enumerate(pts):
                if not isinstance(p, str) or len(p.strip()) < 6:
                    warns.append(f"{tag}.points[{j}] 太短，不好判定「是否覆盖」")
                if len(p) > 60:
                    warns.append(f"{tag}.points[{j}] 偏长（>{60} 字），评分时容易只抓到半条")
        if q.get("demo") and not isinstance(q["demo"], dict):
            errs.append(f"{tag}.demo 必须是对象")
    return errs, warns


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("source")
    ap.add_argument("-o", "--out")
    ap.add_argument("--base", help="内置 Base URL（写进页面）")
    ap.add_argument("--model", help="内置模型名")
    ap.add_argument("--key", help="内置 API Key（明文写进页面，慎用）")
    ap.add_argument("--no-fsrs", action="store_true", help="不内联间隔重复调度器（纯离线小体积）")
    args = ap.parse_args()

    src = Path(args.source)
    if not src.exists():
        sys.exit(f"找不到 {src}")
    try:
        d = json.loads(src.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        sys.exit(f"JSON 解析失败: {e}")

    errs, warns = validate(d)
    print(f"[{src.name}]")
    for w in warns:
        print("  ! " + w, file=sys.stderr)
    if errs:
        for e in errs:
            print("  x " + e, file=sys.stderr)
        sys.exit(1)

    if args.key:
        d["defaultCfg"] = {
            "base": args.base or "",
            "model": args.model or "gpt-4o-mini",
            "key": args.key,
        }
        print("  ! 已把 Key 明文写入页面，别把这份 HTML 发给别人", file=sys.stderr)

    payload = json.dumps(d, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    shell = SHELL.read_text(encoding="utf-8")
    if SLOT not in shell:
        sys.exit("  x note-shell.html 里找不到数据插槽")

    # 间隔重复调度器（FSRS）：默认内联，--no-fsrs 可裁掉
    if args.no_fsrs:
        fsrs_src = ""
    else:
        if not FSRS.exists():
            sys.exit(f"  x 找不到 {FSRS}（间隔重复调度器）")
        fsrs_src = FSRS.read_text(encoding="utf-8")
        if FSRS_SLOT not in shell:
            sys.exit("  x note-shell.html 里找不到 FSRS 插槽")
    shell = shell.replace(FSRS_SLOT, fsrs_src, 1)

    out = Path(args.out) if args.out else ROOT / "out" / (src.stem + ".html")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(shell.replace(SLOT, payload, 1), encoding="utf-8")

    total = sum(len(q["points"]) for q in d["questions"])
    kb = out.stat().st_size / 1024
    print(f"  ok {out}  ({len(d['questions'])} 题 / {total} 个要点 / {kb:.0f} KB)")


if __name__ == "__main__":
    main()
