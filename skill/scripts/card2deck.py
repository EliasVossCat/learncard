#!/usr/bin/env python3
"""把「命题卡」Markdown 转成 .learn.json，让学习复利系统的产物能直接进 viewer。

用法:
    python card2deck.py cards.md -o deck.learn.json
    python card2deck.py cards/ -o deck.learn.json      # 目录下所有 .md

它认的是 learning-compound-system 的命题卡模板：
    1. 锚点  2. 命题  3. 论证  4. 边界  5. 连接  6. 用途
    ## 自测问题（机制型 / 辨析型 / 迁移型）

不是这个格式的笔记也能转，只是要点的质量会差一些——转换器只做搬运，
要点的「可判定性」仍然取决于原卡写得好不好。
"""
import argparse
import json
import re
import sys
from pathlib import Path

if sys.platform == "win32":
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass


def strip_frontmatter(text):
    if text.startswith("---"):
        end = text.find("\n---", 3)
        if end > 0:
            body = text[end + 4:]
            return body.lstrip("\n")
    return text


def section(body, keyword):
    """抓 '## 1. 锚点' 这类小节的内容，直到下一个 ## 。"""
    m = re.search(r"^#{2,3}\s*[^\n]*" + keyword + r"[^\n]*\n(.*?)(?=^#{2,3}\s|\Z)",
                  body, re.S | re.M)
    return m.group(1).strip() if m else ""


def bullets(text):
    """把 '- 来源：xxx' / '1. xxx' 拆成 (label, value) 列表。"""
    out = []
    for line in text.split("\n"):
        line = line.strip()
        m = re.match(r"^(?:[-*]|\d+\.)\s*(.+)$", line)
        if not m:
            continue
        item = m.group(1).strip()
        if "：" in item:
            k, v = item.split("：", 1)
            out.append((k.strip(), v.strip()))
        elif ":" in item:
            k, v = item.split(":", 1)
            out.append((k.strip(), v.strip()))
        elif item:
            out.append(("", item))
    return [(k, v) for k, v in out if v and v not in ("暂无", "-", "—")]


def pick(pairs, *keys):
    for k, v in pairs:
        for want in keys:
            if want in k:
                return v
    return ""


def parse_card(text, fallback_title):
    body = strip_frontmatter(text)
    # 卡片标题：第一个一级标题，或第一行非空
    m = re.search(r"^#\s+(.+)$", body, re.M)
    title = m.group(1).strip() if m else fallback_title
    if m:
        head, sep, tail = body.partition(m.group(0))
        body = sep + tail

    anchor_pairs = bullets(section(body, "锚点"))
    claim_text = section(body, "命题")
    claim = claim_text.split("\n")[0].strip() if claim_text else title

    arg_pairs = bullets(section(body, "论证"))
    boundary_pairs = bullets(section(body, "边界"))
    selftest = section(body, "自测问题")

    # 题目：优先用自测问题里的机制型，其次第一个编号问题
    q = ""
    for line in selftest.split("\n"):
        line = line.strip()
        if not line:
            continue
        mm = re.match(r"^(?:\d+\.|[-*])\s*(?:机制型|机制)?[:：]?\s*(.*)$", line)
        if mm and mm.group(1).strip():
            q = mm.group(1).strip()
            break
    if not q:
        q = "请用自己的话解释：" + claim

    # 要点：只收「可判断的陈述」，丢掉元数据和行动建议。
    # 判分时模型是对照「这句话覆盖了没」，所以保留标签会误导读题。
    DROP = ("证据等级", "来源", "位置", "触发条件", "原文", "连接", "支持", "反驳", "应用")
    KEEP = ("作者主张", "我的推论", "前提", "反例", "失效", "容易被误认为", "边界")
    points = []
    for src in (arg_pairs, boundary_pairs):
        for k, v in src:
            if any(d in k for d in DROP):
                continue
            if k and not any(w in k for w in KEEP):
                continue
            t = v.strip(" ：:")
            # 「容易被误认为」的内容本身是错的，不能当正确答案的标准
            if "误认为" in k:
                continue
            if len(t) >= 6 and t not in points:
                points.append(t)

    if len(points) < 2:
        points = [claim] + points

    original = pick(anchor_pairs, "原文", "原句", "摘录", "引用")
    ref = original or pick(anchor_pairs, "来源")

    return {
        "q": q,
        "hint": "从机制和边界两个角度想。",
        "ref": ref,
        "scope": "world",
        "points": points[:4],
    }


def split_cards(text):
    """按一级标题切卡；没有一级标题就当一张。"""
    parts = re.split(r"(?m)^(?=#\s)", text)
    return [p for p in parts if p.strip()]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("source", help="命题卡 .md 或包含 .md 的目录")
    ap.add_argument("-o", "--out", default="cards.learn.json")
    ap.add_argument("--id", dest="deck_id", help="卡组 id，默认取文件名")
    ap.add_argument("--title", help="卡组标题")
    args = ap.parse_args()

    src = Path(args.source)
    if not src.exists():
        sys.exit(f"找不到 {src}")
    files = sorted(src.glob("*.md")) if src.is_dir() else [src]
    if not files:
        sys.exit("没有找到 .md")

    questions = []
    for f in files:
        text = f.read_text(encoding="utf-8")
        for chunk in split_cards(text):
            if len(chunk.strip()) < 40:
                continue
            q = parse_card(chunk, f.stem)
            if len(q["points"]) >= 2:
                questions.append(q)

    if not questions:
        sys.exit("没解析出任何一张能用的卡（要点少于 2 条）。检查一下是不是命题卡格式。")

    deck = {
        "id": args.deck_id or re.sub(r"[^a-z0-9-]+", "-", src.stem.lower()).strip("-") or "deck",
        "title": args.title or (src.stem if src.is_file() else "命题卡组"),
        "sub": f"{len(questions)} 张卡 · 用自己的话说",
        "source": {"from": "learning-compound-system 命题卡", "files": [f.name for f in files]},
        "questions": questions,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(deck, ensure_ascii=False, indent=2), encoding="utf-8")
    pts = sum(len(q["points"]) for q in questions)
    print(f"  ok {out}  ({len(questions)} 张卡 / {pts} 个要点)")


if __name__ == "__main__":
    main()
