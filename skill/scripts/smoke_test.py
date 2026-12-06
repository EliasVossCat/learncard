"""回想页冒烟测试：把每条交互路径都点一遍，失败即报错。

用法:
    python smoke_test.py <page.html>

需要 playwright（pip install playwright && playwright install chromium）。
每次改 note-shell.html 后跑一遍——上一轮就是改数据结构后漏了两个入口。
"""
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

FAILS = []


def check(name, cond, detail=""):
    mark = "ok  " if cond else "FAIL"
    print(f"  [{mark}] {name}" + (f" — {detail}" if detail and not cond else ""))
    if not cond:
        FAILS.append(name)


def answer(page, text):
    page.fill("#ta", text)
    page.click("#submit")
    page.wait_for_selector("#feedback:not([hidden]), #err:not([hidden])", timeout=90000)
    page.wait_for_timeout(400)


def main(path, deck=None):
    url = Path(path).resolve().as_uri()
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, args=["--no-sandbox"])
        pg = b.new_page(viewport={"width": 1280, "height": 900})
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

        pg.goto(url)
        pg.evaluate("localStorage.clear()")
        pg.reload()
        pg.wait_for_timeout(600)

        if deck:
            # viewer 模式：先把卡组喂进去
            pg.set_input_files("#dz-file", str(Path(deck).resolve()))
            pg.wait_for_timeout(1600)
            check("卡组已载入", not pg.is_visible("#dropzone"))

        print("[1] 首题渲染")
        check("有题目", bool(pg.inner_text("#qtext").strip()))
        check("FSRS 已加载", pg.evaluate("() => !!(window.FSRS && window.FSRS.fsrs)"))

        print("[2] 判分与反馈")
        answer(pg, "因为机柜功率涨到一兆瓦，400 伏下电流太大，铜排装不下，链路损耗也多。")
        check("出现反馈", pg.is_visible("#feedback"))
        check("有分数", pg.inner_text("#fb-score-num").strip().isdigit())
        check("要点逐条渲染", len(pg.query_selector_all("#pts li")) > 0)

        print("[3] 追问：提交")
        if pg.is_visible("#probe"):
            pg.fill("#probe-ta", "具体是标准、监管、用户习惯这三层一旦形成，后来者只能适配，改动成本会指数级上升。")
            pg.click("#probe-submit")
            pg.wait_for_timeout(12000)
            check("追问有反馈", pg.is_visible("#probe-result"))
            check("追问结果有条目", "probe-result" in (pg.get_attribute("#probe-result", "class") or ""))
        else:
            print("  (本题无追问，跳过)")

        print("[4] 追问：跳过")
        pg.click("#next")
        pg.wait_for_timeout(400)
        answer(pg, "重读只是看着眼熟，回想是把东西从脑子里调出来，调出来的过程本身会加强记忆。")
        if pg.is_visible("#probe"):
            pg.click("#probe-skip")
            pg.wait_for_timeout(600)
            check("跳过也有反馈", pg.is_visible("#probe-result"))
        else:
            print("  (本题无追问，跳过)")

        print("[5] 复习排期")
        cards = pg.evaluate("() => { const k = Object.keys(localStorage).find(x => x.startsWith('nr.srs.')); return k ? JSON.parse(localStorage.getItem(k)).cards : null; }")
        check("FSRS 写入了卡片", bool(cards))
        check("到期时间合理", bool(cards) and all("due" in c for c in cards.values()))

        print("[6] 报告")
        guard = 0
        while not pg.is_visible("#result") and guard < 12:
            guard += 1
            if pg.is_visible("#next"):
                pg.click("#next")
                pg.wait_for_timeout(300)
            elif pg.is_visible("#probe") and not pg.is_visible("#probe-result"):
                pg.click("#probe-skip")
                pg.wait_for_timeout(200)
            elif pg.is_visible("#ta") and not pg.is_disabled("#ta"):
                answer(pg, "用我自己的话讲一遍这个机制，看看能不能说清楚。")
            else:
                pg.wait_for_timeout(300)
        pg.wait_for_selector("#rep-body:not([hidden])", timeout=120000)
        pg.wait_for_timeout(800)
        check("报告有分数", pg.inner_text("#rep-score").strip().isdigit())
        check("报告有等级", bool(pg.inner_text("#rep-level").strip()))
        check("有三维度", len(pg.query_selector_all(".dim")) == 3)
        check("有复习安排", len(pg.query_selector_all("#next-rep li")) > 0)

        print("[7] 刷新后回到今日计划")
        pg.reload()
        pg.wait_for_timeout(900)
        check("显示今日已完成或新题", pg.is_visible("#empty-view") or pg.is_visible("#stage"))

        check("无 console 错误", not errors, "; ".join(errors[:3]))
        b.close()

    print()
    if FAILS:
        print(f"FAILED {len(FAILS)}: " + ", ".join(FAILS))
        sys.exit(1)
    print("ALL PASS")


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("page", help="单文件页面，或 viewer.html")
    ap.add_argument("--deck", help="viewer 模式必填：要载入的 .learn.json")
    a = ap.parse_args()
    main(a.page, a.deck)
