#!/usr/bin/env python3
"""把一篇材料变成回想页的题库（问题 + 要点），并生成一份给人看的审查清单。

用法:
    python author_questions.py notes.md --key sk-... -o sources/note-xxx.json
    python author_questions.py notes.md --key sk-... --base https://api.deepseek.com/v1 \
        --model deepseek-chat --count 6

产出两个文件：
    xxx.json       题库（可直接喂给 build_note.py）
    xxx.review.md  审查清单（问题 + 要点 + 模型自证的「为什么不能靠抄原文答对」）

要点是评分的标尺，生成完必须人过一遍。这个脚本负责把 30-60 分钟压到 10 分钟，
不负责替你做判断。
"""
import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

if sys.platform == "win32":
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass

MAX_CHARS = 12000


def call_model(base, key, model, messages, timeout=120):
    url = base.rstrip("/") + "/chat/completions"
    body = {
        "model": model,
        "messages": messages,
        "temperature": 0.4,
        "response_format": {"type": "json_object"},
    }
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("Authorization", "Bearer " + key)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:300]
        if e.code == 400 and "response_format" in detail:
            body.pop("response_format", None)
            req = urllib.request.Request(
                url, data=json.dumps(body, ensure_ascii=False).encode("utf-8"), method="POST")
            req.add_header("Content-Type", "application/json")
            req.add_header("Authorization", "Bearer " + key)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
        else:
            raise SystemExit(f"HTTP {e.code}: {detail}")
    content = payload["choices"][0]["message"]["content"]
    return content, payload.get("model", model)


def extract_json(text):
    s = text.strip()
    s = re.sub(r"^```(?:json)?\s*", "", s)
    s = re.sub(r"```\s*$", "", s)
    try:
        return json.loads(s)
    except json.JSONDecodeError:
        pass
    a, b = s.find("{"), s.rfind("}")
    if a >= 0 and b > a:
        return json.loads(s[a:b + 1])
    raise ValueError("模型没有返回合法 JSON：" + s[:160])


def build_prompt(material, count, title_hint, lang="zh"):
    sys_prompt = (
        "你是教学设计专家。给你一篇材料，请设计问题，用来检验读者是否真正理解了材料的机制。\n\n"
        "硬性要求：\n"
        "1) 每个问题必须是「解释机制」的题，不能是「复述事实」的题。\n"
        "   好：为什么 A 导致 B？这个方案省在哪？为什么现在还没普及？\n"
        "   坏：A 是什么时候发生的？文章提到了哪几家公司？\n"
        "   自检：如果把材料里某句话抄过来就能答对，这个题不合格。\n"
        "2) 每个问题配 3-4 条要点，每条必须：\n"
        "   - 是一句可以被判断「覆盖了/没覆盖」的话，不是笼统的方向\n"
        "   - 讲机制，不罗列数字和专有名词\n"
        "   - 用平实的话写，别堆术语——学生是用自己的话答的，要点写得太学术会误判\n"
        "   - 不超过 40 个字\n"
        "   - 不同题的要点不要重复同一个意思\n"
        f"3) 一共出 {count} 个问题，题型要有变化，至少覆盖这三类：\n"
        "   - 机制题：为什么 A 会导致 B\n"
        "   - 推演题：如果条件变了会怎样／这个做法在什么情况下会失效\n"
        "   - 辨析题：A 和 B 的差别在哪，为什么不能混为一谈\n"
        "   不要五个问题全是「为什么 X」。\n"
        "4) hint 是一句提示，指个思考方向，不要透露答案。\n"
        "5) ref 摘材料里最相关的一段原文，不超过 150 字，用来说明答题时可以参考哪里。\n"
        "6) 出完之后自己检查一遍：如果两个问题的要点有两条以上重复，说明它们其实在问同一件事，\n"
        "   换一个侧面重出一个。\n"
        "7) check 用一句话说明两件事：「为什么这道题不能靠抄原文答对」和「它和其他题的区别在哪」。\n\n"
        "只输出 JSON，不要额外文字，格式：\n"
        '{"title":"给这份材料起个短标题","questions":[{"q":"","hint":"","ref":"","points":["",""],"check":""}]}'
    )
    if lang == "zh":
        sys_prompt += (
            "\n语言要求：问题、提示、要点一律用简体中文写；ref 保留材料原文（原文是英文就保留英文）。"
            "专有名词可以保留英文并在括号里给中文。\n"
        )
    user = f"【材料标题线索】{title_hint}\n\n【材料正文】\n{material}"
    return [{"role": "system", "content": sys_prompt}, {"role": "user", "content": user}]


def validate(d, count):
    errs, warns = [], []
    qs = d.get("questions")
    if not isinstance(qs, list) or not qs:
        return ["模型没有产出 questions"], warns
    if len(qs) < max(2, count - 1):
        warns.append(f"只生成了 {len(qs)} 个问题（要求 {count} 个）")
    seen = set()
    for i, q in enumerate(qs):
        tag = f"Q{i + 1}"
        if not isinstance(q, dict) or not q.get("q"):
            errs.append(f"{tag} 缺少问题文本")
            continue
        if q["q"] in seen:
            errs.append(f"{tag} 与前面重复")
        seen.add(q["q"])
        pts = q.get("points")
        if not isinstance(pts, list) or len(pts) < 2:
            errs.append(f"{tag} 要点少于 2 条")
        else:
            if len(pts) > 6:
                warns.append(f"{tag} 有 {len(pts)} 条要点，偏多")
            for j, p in enumerate(pts):
                if len(p) > 60:
                    warns.append(f"{tag} 要点 {j + 1} 超过 60 字，评分时容易只抓半条")
                if len(p) < 8:
                    warns.append(f"{tag} 要点 {j + 1} 太短，不好判断覆盖")
    return errs, warns


def make_review(data, src):
    lines = [f"# 审查清单 · {data.get('title', '')}", ""]
    lines.append(f"来源：`{src}`")
    lines.append("")
    lines.append("逐条过一遍要点。要问自己的只有一个问题：**这句话，模型能明确判出「覆盖了/没覆盖」吗？**")
    lines.append("")
    for i, q in enumerate(data["questions"]):
        lines.append(f"## Q{i + 1}　{q['q']}")
        lines.append("")
        if q.get("hint"):
            lines.append(f"- 提示：{q['hint']}")
        if q.get("check"):
            lines.append(f"- 自证：{q['check']}")
        lines.append("")
        for p in q.get("points", []):
            lines.append(f"- [ ] {p}")
        lines.append("")
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("source", help="材料文件（md / txt）")
    ap.add_argument("-o", "--out", help="输出 JSON 路径")
    ap.add_argument("--base", default="https://api.deepseek.com/v1")
    ap.add_argument("--model", default="deepseek-chat")
    ap.add_argument("--key", required=True)
    ap.add_argument("--count", type=int, default=5)
    ap.add_argument("--id", dest="doc_id", help="题库 id，默认取文件名")
    ap.add_argument("--dry", action="store_true", help="只打印，不写文件")
    ap.add_argument("--lang", default="zh", choices=["zh", "en"], help="出题语言，默认中文")
    args = ap.parse_args()

    src = Path(args.source)
    if not src.exists():
        sys.exit(f"找不到 {src}")
    material = src.read_text(encoding="utf-8")
    truncated = False
    if len(material) > MAX_CHARS:
        material = material[:MAX_CHARS]
        truncated = True

    print(f"[{src.name}] {len(material)} 字" + ("（已截断）" if truncated else ""))
    t0 = time.time()
    content, used_model = call_model(
        args.base, args.key, args.model,
        build_prompt(material, args.count, src.stem, args.lang))
    print(f"  模型 {used_model} · {time.time() - t0:.1f}s")

    try:
        data = extract_json(content)
    except Exception as e:
        sys.exit(f"  x {e}")

    errs, warns = validate(data, args.count)
    for w in warns:
        print("  ! " + w, file=sys.stderr)
    if errs:
        for e in errs:
            print("  x " + e, file=sys.stderr)
        sys.exit(1)

    out = {
        "id": args.doc_id or re.sub(r"[^a-z0-9-]+", "-", src.stem.lower()).strip("-") or "note",
        "title": data.get("title") or src.stem,
        "sub": f"{len(data['questions'])} 个问题 · 用自己的话说",
        "source": {"file": src.name, "generated": True},
        "questions": [
            {
                "q": q["q"],
                "hint": q.get("hint", ""),
                "ref": q.get("ref", ""),
                "points": q["points"],
            }
            for q in data["questions"]
        ],
    }

    if args.dry:
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return

    out_path = Path(args.out) if args.out else src.with_suffix(".json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    review_path = out_path.with_suffix(".review.md")
    review_path.write_text(make_review(data, src), encoding="utf-8")

    total_pts = sum(len(q["points"]) for q in out["questions"])
    print(f"  ok {out_path}  ({len(out['questions'])} 题 / {total_pts} 个要点)")
    print(f"  ok {review_path}  ← 先过这一份，再 build")


if __name__ == "__main__":
    main()
