#!/usr/bin/env python3
"""把一份 quiz JSON 注入 shell.html，产出单文件可离线打开的交互页。

用法:
    python build.py sources/cet-words.json -o out/cet-words.html
    python build.py sources/            # 目录批量构建 -> out/<同名>.html

退出码非 0 表示数据没通过校验，页面不会写出。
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
SHELL = ROOT / "assets" / "shell.html"
SLOT = "<!--__DATA__-->"


def warn(msg):
    print("  ! " + msg, file=sys.stderr)


def validate(data, name):
    """返回错误列表；空列表表示可用。"""
    errs = []
    if not isinstance(data, dict):
        return ["顶层必须是 JSON 对象"]
    if not data.get("title"):
        errs.append("缺少 title")
    if not data.get("id"):
        errs.append("缺少 id（localStorage 的隔离键，改 id 等于清空旧进度）")
    if not isinstance(data.get("groups"), list) or not data.get("groups"):
        errs.append("groups 必须是非空数组")
        return errs

    seen_fronts = {}
    total = 0
    for gi, g in enumerate(data["groups"]):
        if not isinstance(g, dict):
            errs.append(f"groups[{gi}] 不是对象")
            continue
        items = g.get("items")
        if not isinstance(items, list) or not items:
            errs.append(f"groups[{gi}] 缺少 items")
            continue
        if len(items) < 4:
            warn(f"groups[{gi}] 只有 {len(items)} 条，不足 4 条时选项会重复")
        for ii, it in enumerate(items):
            total += 1
            tag = f"groups[{gi}].items[{ii}]"
            if not isinstance(it, dict):
                errs.append(f"{tag} 不是对象")
                continue
            if not it.get("front"):
                errs.append(f"{tag} 缺少 front")
            if not it.get("back"):
                errs.append(f"{tag} 缺少 back")
            f = it.get("front")
            if f in seen_fronts:
                errs.append(f"{tag} 的 front 与 {seen_fronts[f]} 重复：{f!r}")
            else:
                seen_fronts[f] = tag
            d = it.get("distractors")
            if d is None:
                warn(f"{tag} 没有 distractors，将全靠同组随机抽取，干扰项可能语义相近")
            elif not isinstance(d, list):
                errs.append(f"{tag}.distractors 必须是数组")
            elif it.get("back") in d:
                errs.append(f"{tag}.distractors 里出现了正确答案 {it.get('back')!r}")
            elif len(d) < 3:
                warn(f"{tag}.distractors 只有 {len(d)} 个，建议 3 个")
    if total < 4:
        errs.append("总条目少于 4 条，凑不出选项")
    return errs


def build_one(src: Path, out: Path):
    print(f"[{src.name}]")
    try:
        data = json.loads(src.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        print(f"  x JSON 解析失败: {e}", file=sys.stderr)
        return False

    errs = validate(data, src.name)
    if errs:
        for e in errs:
            print("  x " + e, file=sys.stderr)
        return False

    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    payload = payload.replace("</", "<\\/")   # 防止提前闭合 script

    shell = SHELL.read_text(encoding="utf-8")
    if SLOT not in shell:
        print("  x shell.html 里找不到数据插槽", file=sys.stderr)
        return False

    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(shell.replace(SLOT, payload, 1), encoding="utf-8")

    items = sum(len(g.get("items", [])) for g in data["groups"])
    kb = out.stat().st_size / 1024
    print(f"  ok {out}  ({items} 条 / {len(data['groups'])} 组 / {kb:.0f} KB)")
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("source", help="JSON 文件或包含 *.json 的目录")
    ap.add_argument("-o", "--out", help="输出文件；批量模式下忽略")
    args = ap.parse_args()

    src = Path(args.source)
    if not src.exists():
        sys.exit(f"找不到 {src}")

    if src.is_dir():
        files = sorted(p for p in src.glob("*.json") if not p.name.startswith("_"))
        if not files:
            sys.exit(f"{src} 里没有 json")
        ok = all(build_one(f, ROOT / "out" / (f.stem + ".html")) for f in files)
    else:
        out = Path(args.out) if args.out else ROOT / "out" / (src.stem + ".html")
        ok = build_one(src, out)

    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
