/*
 * LearnCard for Obsidian — v0.2.0
 *
 * 侧边栏面板。纯 JS，无需编译。
 *
 *   左侧 ribbon 图标 / 命令面板 → 打开侧栏
 *   面板里：卡组列表 → 答题 → 结果，都在同一块面板内切换（不再弹窗）
 *
 * 数据布局与网页版一致：
 *   .learn/decks/<id>.learn.json     卡组（可分享）
 *   .learn/state/<id>.state.json     学习状态（跟人走）
 */

const { Plugin, ItemView, Notice, PluginSettingTab, Setting, TFile, WorkspaceLeaf, setIcon } = require("obsidian");

const VIEW_TYPE = "learncard-view";
const DEFAULTS = { baseUrl: "https://api.deepseek.com/v1", model: "deepseek-flash", apiKey: "", questionCount: 5, theme: "auto", dataDir: ".learn" };
const LADDER = [1, 3, 7, 21, 60, 180]; // 插件版用固定阶梯；网页版用 FSRS

/* ---------------- 工具 ---------------- */

function hashKey(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return "c" + (h >>> 0).toString(36);
}
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
function safeId(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "deck";
}
function parseJsonLoose(text) {
  let s = String(text || "").trim();
  s = s.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try { return JSON.parse(s); } catch (e) {}
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch (e) {} }
  throw new Error("模型没有返回合法 JSON");
}
function scoreToGrade(score) {
  if (score < 40) return 1;
  if (score < 60) return 2;
  if (score < 85) return 3;
  return 4;
}
function daysUntil(iso) {
  return Math.round((Date.parse(iso) - Date.now()) / 86400000);
}

/* ---------------- 侧栏视图 ---------------- */

class LearnCardView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.mode = "list";
    this.deck = null;
    this.state = null;
    this.i = 0;
    this.answers = [];
    this.busy = false;
    this.loading = false;
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "LearnCard"; }
  getIcon() { return "graduation-cap"; }

  root() {
    // contentEl 是 Obsidian 官方推荐的容器；containerEl.children[1] 作为兜底
    const el = this.contentEl || this.containerEl.children[1];
    el.addClass("lcd-root");
    const t = (this.plugin.settings && this.plugin.settings.theme) || "auto";
    el.setAttribute("data-lcd-theme", t);
    return el;
  }

  applyTheme() {
    const el = this.contentEl || this.containerEl.children[1];
    if (!el) return;
    el.setAttribute("data-lcd-theme", (this.plugin.settings && this.plugin.settings.theme) || "auto");
  }

  async onOpen() {
    try {
      await this.renderList();
    } catch (e) {
      const el = this.contentEl || this.containerEl.children[1];
      if (el) {
        el.empty();
        el.addClass("lcd-root");
        const box = el.createDiv({ cls: "lcd-error-box" });
        box.createEl("p", { text: "LearnCard 面板出错了", cls: "lcd-error" });
        box.createEl("pre", { text: String((e && e.stack) || e).slice(0, 600), cls: "lcd-error-stack" });
      }
      console.error("[LearnCard] onOpen failed", e);
    }
  }
  async onClose() { /* 保留 DOM，下次打开直接复用 */ }

  /* ---------- 列表 ---------- */

  async renderList() {
    this.mode = "list";
    const c = this.root();
    this.applyTheme();
    c.empty();

    const hd = c.createDiv({ cls: "lcd-hd" });
    hd.createEl("h1", { text: "LearnCard", cls: "lcd-title" });
    const btnTheme = hd.createEl("button", { cls: "lcd-icon-btn" });
    const THEME_ICON = { auto: "monitor", light: "sun", dark: "moon" };
    const THEME_LABEL = { auto: "跟随 Obsidian", light: "浅色", dark: "深色" };
    const curTheme = this.plugin.settings.theme || "auto";
    setIcon(btnTheme, THEME_ICON[curTheme] || "monitor");
    btnTheme.setAttribute("aria-label", "面板主题：" + (THEME_LABEL[curTheme] || "跟随"));
    btnTheme.addEventListener("click", async () => {
      const order = ["auto", "light", "dark"];
      const cur = this.plugin.settings.theme || "auto";
      const next = order[(order.indexOf(cur) + 1) % order.length];
      this.plugin.settings.theme = next;
      await this.plugin.saveSettings();
      this.applyTheme();
      new Notice("面板主题：" + (THEME_LABEL[next] || next));
      this.renderList();
    });

    const btnRefresh = hd.createEl("button", { cls: "lcd-icon-btn" });
    setIcon(btnRefresh, "refresh-cw");
    btnRefresh.setAttribute("aria-label", "刷新");
    btnRefresh.addEventListener("click", () => this.renderList());

    const decks = await this.plugin.listDecks();
    if (!decks.length) {
      const empty = c.createDiv({ cls: "lcd-empty" });
      const ico = empty.createDiv({ cls: "lcd-empty-icon" });
      setIcon(ico, "layers");
      empty.createEl("p", { text: "还没有卡组", cls: "lcd-empty-title" });
      empty.createEl("p", {
        text: "打开一篇笔记，点下面的「从此笔记生成卡组」。",
        cls: "lcd-empty-sub",
      });
      this.renderFoot(c);
      return;
    }

    // 逐个算到期
    const rows = [];
    for (const { path, deck } of decks) {
      const st = await this.plugin.loadState(deck.id);
      let due = 0, last = null;
      for (const q of deck.questions) {
        const card = st && st.cards && st.cards[hashKey(q.q)];
        if (!card || !card.due || Date.parse(card.due) <= Date.now()) due += 1;
        if (card && typeof card.lastScore === "number") {
          last = last === null ? card.lastScore : Math.min(last, card.lastScore);
        }
      }
      rows.push({ path, deck, due, state: st, last });
    }
    const dueRows = rows.filter((r) => r.due > 0).sort((a, b) => b.due - a.due);
    const restRows = rows.filter((r) => r.due === 0);

    if (dueRows.length) {
      const sec = c.createDiv({ cls: "lcd-sec" });
      sec.createEl("h2", { text: "待复习 (" + dueRows.length + ")", cls: "lcd-sec-title" });
      const ul = sec.createEl("div", { cls: "lcd-cards" });
      dueRows.forEach((r) => this.renderDeckCard(ul, r, true));
    }

    if (restRows.length) {
      const sec = c.createDiv({ cls: "lcd-sec" });
      sec.createEl("h2", { text: "全部卡组 (" + restRows.length + ")", cls: "lcd-sec-title" });
      const ul = sec.createEl("div", { cls: "lcd-cards" });
      restRows.forEach((r) => this.renderDeckCard(ul, r, false));
    }

    this.renderFoot(c);
  }

  renderDeckCard(parent, r, isDue) {
    const card = parent.createDiv({ cls: "lcd-card" + (isDue ? " is-due" : "") });
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-label", "开始练习：" + (r.deck.title || r.deck.id));
    card.addEventListener("click", () => this.startDeck(r.deck, r.state));
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        this.startDeck(r.deck, r.state);
      }
    });

    const top = card.createDiv({ cls: "lcd-card-top" });
    top.createSpan({ text: r.deck.title || r.deck.id, cls: "lcd-card-name" });
    if (r.due > 0) top.createSpan({ text: String(r.due), cls: "lcd-badge" });

    const meta = [];
    meta.push(r.deck.questions.length + " 题");
    if (r.state) meta.push("练过 " + Object.keys(r.state.cards || {}).length + " 题");
    if (r.last !== null) meta.push("最低 " + r.last + " 分");
    card.createDiv({ text: meta.join(" · "), cls: "lcd-card-sub" });
  }

  renderFoot(c) {
    const foot = c.createDiv({ cls: "lcd-foot" });
    const gen = foot.createEl("button", { text: "从此笔记生成卡组", cls: "lcd-btn lcd-btn-primary lcd-wide" });
    gen.addEventListener("click", () => this.generateHere());
    const dirLine = foot.createEl("p", { cls: "lcd-dim lcd-tiny lcd-dir-line" });
    dirLine.createSpan({ text: this.plugin.absPath(this.plugin.dataRoot()) });
    dirLine.style.cursor = "pointer";
    dirLine.setAttribute("title", "点击在文件管理器中打开");
    dirLine.setAttribute("role", "button");
    dirLine.setAttribute("tabindex", "0");
    dirLine.addEventListener("click", () => this.plugin.openDataFolder());
    dirLine.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        this.plugin.openDataFolder();
      }
    });
  }

  async generateHere() {
    if (this.loading) return;
    const file = this.app.workspace.getActiveFile();
    if (!file || !(file instanceof TFile)) { new Notice("先打开一篇笔记"); return; }
    this.loading = true;
    const not = new Notice("LearnCard：正在生成卡组…（20–60 秒）", 0);
    try {
      const res = await this.plugin.generateForFile(file);
      not.hide();
      if (res) {
        new Notice("已生成 " + res.count + " 题：" + res.path, 6000);
        await this.renderList();
      }
    } catch (e) {
      not.hide();
      new Notice("生成失败：" + (e.message || e), 8000);
    } finally {
      this.loading = false;
    }
  }

  /* ---------- 答题 ---------- */

  startDeck(deck, state) {
    this.deck = deck;
    this.state = state || {
      v: 1, kind: "learn-state", id: deck.id, title: deck.title,
      updatedAt: new Date().toISOString(), cards: {}, history: [],
    };
    this.i = 0;
    this.answers = [];
    this.mode = "study";
    this.renderQuestion();
  }

  async renderQuestion() {
    if (!this.deck) return this.renderList();
    if (this.i >= this.deck.questions.length) return this.renderReport();

    const q = this.deck.questions[this.i];
    const c = this.root();
    c.empty();

    const head = c.createDiv({ cls: "lcd-hd" });
    const back = head.createEl("button", { cls: "lcd-icon-btn" });
    setIcon(back, "arrow-left");
    back.addEventListener("click", () => this.renderList());
    head.createSpan({ text: "Q" + (this.i + 1) + " / " + this.deck.questions.length, cls: "lcd-dim lcd-tiny" });
    head.createSpan({ text: this.deck.title || "", cls: "lcd-hd-deck" });

    const bar = c.createDiv({ cls: "lcd-progress" });
    const fill = bar.createDiv({ cls: "lcd-progress-fill" });
    fill.style.width = Math.round((this.i / this.deck.questions.length) * 100) + "%";

    const body = c.createDiv({ cls: "lcd-body" });
    if (q.scope === "text") body.createSpan({ text: "考论证", cls: "lcd-scope" });
    body.createEl("div", { text: q.q, cls: "lcd-q-text" });
    if (q.hint) body.createEl("div", { text: q.hint, cls: "lcd-hint" });

    if (q.ref) {
      const det = body.createEl("details", { cls: "lcd-ref" });
      det.createEl("summary", { text: "看一眼笔记原文" });
      det.createEl("p", { text: q.ref });
    }

    const ta = body.createEl("textarea", { cls: "lcd-input" });
    ta.placeholder = "用你自己的话讲一遍…";
    ta.rows = 6;

    const foot = c.createDiv({ cls: "lcd-panel-foot" });
    const submit = foot.createEl("button", { text: "提交", cls: "lcd-btn lcd-btn-primary lcd-wide" });
    const next = foot.createEl("button", { text: "下一题 →", cls: "lcd-btn lcd-btn-primary lcd-wide" });
    next.style.display = "none";

    const fb = c.createDiv({ cls: "lcd-feedback" });

    submit.addEventListener("click", async () => {
      const ans = ta.value.trim();
      if (ans.length < 6) { new Notice("再写一点——哪怕一句，也得是你自己的话"); return; }
      if (this.busy) return;
      this.busy = true;
      submit.disabled = true;
      submit.textContent = "评估中…";
      fb.empty();
      fb.createEl("p", { text: "正在对照要点…", cls: "lcd-dim lcd-tiny" });
      try {
        const r = await this.plugin.gradeAnswer(q, ans);
        this.applyGrade(q, r);
        LearnCardView.renderFeedback(fb, q, r, this.state, hashKey);
        ta.disabled = true;
        submit.style.display = "none";
        next.style.display = "";
        next.focus();
      } catch (e) {
        fb.empty();
        fb.createEl("p", { text: "没拿到反馈：" + (e.message || e), cls: "lcd-error" });
        submit.disabled = false;
        submit.textContent = "重试";
      } finally {
        this.busy = false;
      }
    });

    next.addEventListener("click", () => { this.i += 1; this.renderQuestion(); });
    setTimeout(() => ta.focus(), 50);
  }

  applyGrade(q, r) {
    const key = hashKey(q.q);
    const prev = this.state.cards[key] || { step: 0, reps: 0, lapses: 0 };
    const g = scoreToGrade(r.score);
    let step = prev.step || 0;
    step = g <= 2 ? 0 : Math.min(step + 1, LADDER.length - 1);
    const days = LADDER[step];
    const due = new Date(Date.now() + days * 86400000).toISOString();

    this.state.cards[key] = {
      step, reps: (prev.reps || 0) + 1,
      lapses: (prev.lapses || 0) + (g === 1 ? 1 : 0),
      due, lastScore: r.score, lastReview: new Date().toISOString(),
    };
    this.state.history.push({ t: Date.now(), q: r.question, score: r.score, verdict: r.verdict, due, days });
    this.state.updatedAt = new Date().toISOString();
    this.answers.push(r);
    this.plugin.saveState(this.state).catch(() => {});
  }

  static renderFeedback(el, q, r, state, hashFn) {
    el.empty();
    const head = el.createDiv({ cls: "lcd-fb-head" });
    const lvl = r.score >= 85 ? "high" : r.score >= 60 ? "mid" : "low";
    head.createSpan({ text: String(r.score), cls: "lcd-score " + lvl });
    head.createSpan({ text: r.hits.length + " / " + q.points.length + " 个要点", cls: "lcd-dim lcd-tiny" });

    const ul = el.createEl("ul", { cls: "lcd-pts" });
    q.points.forEach((text, idx) => {
      const hit = r.hits.indexOf(idx) >= 0;
      const err = r.errors.find((e) => e.point === idx);
      const gap = r.gaps.find((g) => g.point === idx);
      const li = ul.createEl("li", { cls: err ? "is-err" : hit ? "is-hit" : "is-miss" });
      li.createSpan({ text: err ? "✕" : hit ? "✓" : "○", cls: "lcd-mk" });
      const box = li.createDiv();
      box.createDiv({ text });
      if (err && err.why) box.createDiv({ text: err.why, cls: "lcd-why" });
      else if (!hit && gap && gap.hint) box.createDiv({ text: gap.hint, cls: "lcd-why" });
    });

    if (r.verdict) el.createEl("p", { text: r.verdict, cls: "lcd-verdict" });

    const card = state.cards[hashFn(q.q)];
    if (card && card.due) {
      el.createEl("p", { text: "下次复习：" + daysUntil(card.due) + " 天后", cls: "lcd-next" });
    }
  }

  async renderReport() {
    this.mode = "report";
    const c = this.root();
    c.empty();

    const head = c.createDiv({ cls: "lcd-hd" });
    const back = head.createEl("button", { cls: "lcd-icon-btn" });
    setIcon(back, "arrow-left");
    back.addEventListener("click", () => this.renderList());
    head.createSpan({ text: "这一轮做完了", cls: "lcd-dim lcd-tiny" });

    const rows = this.answers;
    const avg = rows.length ? Math.round(rows.reduce((a, r) => a + r.score, 0) / rows.length) : 0;
    const hits = rows.reduce((a, r) => a + r.hits.length, 0);
    const pts = rows.reduce((a, r, i) => {
      const q = this.deck.questions[i];
      return a + (q ? q.points.length : 0);
    }, 0);

    const hero = c.createDiv({ cls: "lcd-hero" });
    hero.createDiv({ text: String(avg), cls: "lcd-hero-num" });
    hero.createDiv({ text: "平均分 · 覆盖 " + hits + " / " + pts + " 个要点", cls: "lcd-hero-cap" });

    const list = c.createEl("ul", { cls: "lcd-report" });
    rows.forEach((r, i) => {
      const li = list.createEl("li");
      li.createSpan({ text: String(r.score), cls: "lcd-report-score" });
      li.createSpan({ text: r.question, cls: "lcd-report-q" });
    });

    const foot = c.createDiv({ cls: "lcd-foot" });
    const again = foot.createEl("button", { text: "再练一遍", cls: "lcd-btn lcd-btn-primary lcd-wide" });
    again.addEventListener("click", () => this.startDeck(this.deck, this.state));
    foot.createEl("p", {
      text: "已写入 " + this.plugin.statePath(this.deck.id),
      cls: "lcd-dim lcd-tiny",
    });
  }
}

/* ---------------- 主插件 ---------------- */

module.exports = class LearnCardPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    console.log("[LearnCard] onload start, version", this.manifest && this.manifest.version);

    this.registerView(VIEW_TYPE, (leaf) => new LearnCardView(leaf, this));

    this.addRibbonIcon("graduation-cap", "LearnCard", () => this.activateView());

    this.addCommand({
      id: "open-panel",
      name: "打开面板",
      callback: () => this.activateView(),
    });

    this.addCommand({
      id: "generate-deck",
      name: "从当前笔记生成卡组",
      callback: async () => {
        const f = this.app.workspace.getActiveFile();
        if (!f || !(f instanceof TFile)) { new Notice("先打开一篇笔记"); return; }
        const not = new Notice("正在生成卡组…（20–60 秒）", 0);
        try {
          const r = await this.generateForFile(f);
          not.hide();
          if (r) new Notice("已生成 " + r.count + " 题：" + r.path, 6000);
          this.refreshViews();
        } catch (e) {
          not.hide();
          new Notice("生成失败：" + (e.message || e), 8000);
        }
      },
    });

    this.addSettingTab(new LearnCardSettingTab(this.app, this));

    console.log("[LearnCard] onload done; ribbon + commands registered");
  }

  refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof LearnCardView) leaf.view.renderList();
    }
  }

  async activateView() {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      // 新版 Obsidian 里 getRightLeaf(false) 可能返回 null，兜一层
      leaf = ws.getRightLeaf(false) || ws.getRightLeaf(true) || ws.getLeaf(true);
      if (!leaf) { new Notice("LearnCard：无法创建侧栏面板"); return; }
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    ws.revealLeaf(leaf);
  }

  async saveSettings() { await this.saveData(this.settings); }

  /* -------- 网络 -------- */

  async chat(messages, timeoutMs) {
    const base = String(this.settings.baseUrl || "").replace(/\/+$/, "");
    const key = this.settings.apiKey;
    if (!base || !key) throw new Error("先在设置里填 Base URL 和 API Key");

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || 45000);
    const body = { model: this.settings.model, messages, temperature: 0.2, response_format: { type: "json_object" } };

    const call = async (withFormat) => {
      const b = JSON.parse(JSON.stringify(body));
      if (!withFormat) delete b.response_format;
      const res = await fetch(base + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify(b),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const t = await res.text();
        throw new Error("HTTP " + res.status + ": " + t.slice(0, 200));
      }
      const j = await res.json();
      const txt = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (!txt) throw new Error("模型返回为空");
      return txt;
    };

    try {
      try { return await call(true); }
      catch (e) { if (/response_format|json_object|HTTP 400/i.test(e.message)) return await call(false); throw e; }
    } finally { clearTimeout(timer); }
  }

  /* ---------- 生成 ---------- */

  async generateForFile(file) {
    if (!this.settings.apiKey) throw new Error("先在 LearnCard 设置里填 API Key");
    const raw = await this.app.vault.read(file);
    const material = raw.replace(/^---[\s\S]*?---\s*/, "").trim();
    if (material.length < 200) throw new Error("笔记太短了（至少 200 字），写不出有意义的题");

    const text = await this.chat(this.promptFor(material, this.settings.questionCount), 150000);
    const j = parseJsonLoose(text);

    const questions = (j.questions || [])
      .filter((q) => q && q.q && Array.isArray(q.points) && q.points.length >= 2)
      .map((q) => ({
        q: String(q.q), hint: q.hint || "", ref: q.ref || "",
        scope: q.scope === "text" ? "text" : "world",
        points: q.points.slice(0, 6).map(String),
      }));
    if (questions.length < 2) throw new Error("只生成了 " + questions.length + " 道题，重试一次");

    const deck = {
      id: safeId(file.basename),
      title: j.title || file.basename,
      sub: questions.length + " 个问题 · 用自己的话说",
      source: { file: file.path, generated: true },
      claims: Array.isArray(j.claims) ? j.claims : null,
      questions,
    };

    await this.ensureFolder(this.deckDir());
    const path = this.deckDir() + "/" + deck.id + ".learn.json";
    await this.writeJson(path, deck);
    return { count: questions.length, path };
  }

  promptFor(material, count) {
    const sys =
      "你是教学设计专家。给你一篇材料，请设计问题，用来检验读者是否真正理解了材料的机制，并对材料本身做一次主张审查。\n\n" +
      "【出题】\n" +
      "1) 每题必须考「解释机制」或「边界/迁移」，不能考复述。四个角度：核心逻辑 / 关联 / 场景 / 边界。\n" +
      "   自检：把材料里某句话抄过来就能答对的，不合格。\n" +
      "2) 每题配 3-4 条要点，每条必须：陈述句（不是主题词）；可反驳；独立成立；有边界；不超过 40 字。\n" +
      "3) 一共 " + count + " 题，题型要混：机制题、推演题、辨析题。\n" +
      "4) hint 指个方向，不透露答案。ref 摘最相关原文（≤150 字）。\n" +
      "5) 每题标 scope：world 考客观事实，text 考这片材料怎么论证的。\n" +
      "6) 问题、提示、要点用简体中文；ref 保留原文。\n\n" +
      "【材料审查】\n" +
      "7) 挑 3-5 条关键断言：claim（一句话）、type（事实性/机制性/规范性/经验性）、" +
      "grade（A 元分析 / B 单项实验 / C 机制模型 / D 方法原典 / E 作者经验）、boundary（这条不能证明什么）。\n\n" +
      "只输出 JSON：\n" +
      '{"title":"短标题","claims":[{"claim":"","type":"","grade":"","boundary":""}],' +
      '"questions":[{"q":"","hint":"","ref":"","scope":"world","points":["",""]}]}';
    return [{ role: "system", content: sys }, { role: "user", content: "【材料】\n" + material }];
  }

  /* ---------- 判分 ---------- */

  async gradeAnswer(q, ans) {
    const pts = q.points.map((p, i) => i + 1 + ". " + p).join("\n");
    const sys =
      "你是严格但友善的学习教练。判断学生的回答覆盖了哪些要点，并给分数。\n\n" +
      "规则：\n" +
      "1) 意思对就算命中，不要求原词。\n" +
      "2) 说了与要点矛盾的内容记为 errors。\n" +
      "3) 不要因为口语化就判未命中。\n" +
      "4) score 0-100，衡量「讲清了多少机制」：讲对机制但漏细节 70-85；只复述现象 40-60；方向错 20 以下。\n" +
      "5) gaps 只针对没命中的要点，写一句「缺这条意味着忽略了什么」。\n" +
      "6) verdict 一句话。\n" +
      "7) 宁可放过，不要误判。\n\n" +
      "只输出 JSON：\n" +
      '{"hits":[序号],"misses":[序号],"errors":[{"point":序号,"why":""}],"score":0-100,' +
      '"gaps":[{"point":序号,"hint":""}],"verdict":"","followup":""}\n' +
      "序号从 1 开始。";
    const user = "【问题】\n" + q.q + "\n\n【学生的回答】\n" + ans + "\n\n【参考要点】\n" + pts +
      (q.ref ? "\n\n【原文片段】\n" + q.ref : "");

    const text = await this.chat([{ role: "system", content: sys }, { role: "user", content: user }], 45000);
    const j = parseJsonLoose(text);
    const total = q.points.length;
    const dec = (arr) => (arr || []).map((n) => n - 1).filter((n) => n >= 0 && n < total);
    return {
      hits: dec(j.hits),
      misses: dec(j.misses),
      errors: (j.errors || []).map((e) => ({ point: (e.point || 0) - 1, why: e.why || "" }))
        .filter((e) => e.point >= 0 && e.point < total),
      gaps: (j.gaps || []).map((g) => ({ point: (g.point || 0) - 1, hint: g.hint || "" }))
        .filter((g) => g.point >= 0 && g.point < total),
      score: Math.max(0, Math.min(100, Math.round(Number(j.score) || 0))),
      verdict: j.verdict || "",
      question: q.q,
      answer: ans,
    };
  }

  /* ---------- 读写 ---------- */

  async ensureFolder(path) {
    let cur = "";
    for (const p of path.split("/")) {
      cur = cur ? cur + "/" + p : p;
      if (!(await this.app.vault.adapter.exists(cur))) await this.app.vault.adapter.mkdir(cur);
    }
  }
  async writeJson(path, obj) { await this.app.vault.adapter.write(path, JSON.stringify(obj, null, 2)); }
  async readJson(path) {
    if (!(await this.app.vault.adapter.exists(path))) return null;
    return JSON.parse(await this.app.vault.adapter.read(path));
  }

  async listDecks() {
    const dir = this.deckDir();
    if (!(await this.app.vault.adapter.exists(dir))) return [];
    const listing = await this.app.vault.adapter.list(dir);
    const out = [];
    for (const f of listing.files) {
      if (!f.endsWith(".learn.json")) continue;
      try {
        const d = await this.readJson(f);
        if (d && d.id && Array.isArray(d.questions)) out.push({ path: f, deck: d });
      } catch (e) {}
    }
    return out;
  }

  /* 数据目录：默认 .learn，可在设置里改 */
  dataRoot() {
    const d = String((this.settings && this.settings.dataDir) || ".learn").trim().replace(/^\/+|\/+$/g, "");
    return d || ".learn";
  }
  deckDir() { return this.dataRoot() + "/decks"; }
  stateDir() { return this.dataRoot() + "/state"; }
  statePath(id) { return this.stateDir() + "/" + id + ".state.json"; }

  /** 绝对路径（桌面端才有意义；移动端 adapter 没有 getBasePath） */
  absPath(rel) {
    try {
      const a = this.app.vault.adapter;
      const base = a.getBasePath ? a.getBasePath() : "";
      return base ? base + "/" + rel : rel;
    } catch (e) { return rel; }
  }

  async openDataFolder() {
    const rel = this.dataRoot();
    const full = this.absPath(rel);
    try {
      // 先把目录建出来，否则 showInFolder 会说「不存在」
      await this.ensureFolder(this.deckDir());
      await this.ensureFolder(this.stateDir());
    } catch (e) { /* 目录已存在时可能抛错，忽略 */ }

    // 1) Obsidian 的 showInFolder 收的是 **库内相对路径**
    try {
      if (this.app.showInFolder) {
        await this.app.showInFolder(rel);
        return;
      }
    } catch (e) { /* 落到方案 2 */ }

    // 2) 桌面端直接用 electron 打开系统路径
    try {
      const electron = require("electron");
      if (electron && electron.shell && electron.shell.openPath) {
        const sysPath = full.replace(/\//g, "\\");
        const err = await electron.shell.openPath(sysPath);
        if (!err) return;
        throw new Error(err);
      }
    } catch (e) { /* 落到方案 3 */ }

    new Notice("打不开文件夹。路径是：\n" + full, 10000);
  }
  async loadState(id) {
    const s = await this.readJson(this.statePath(id));
    return s && s.kind === "learn-state" ? s : null;
  }
  async saveState(state) {
    await this.ensureFolder(this.stateDir());
    await this.writeJson(this.statePath(state.id), state);
  }
};

/* ---------------- 设置 ---------------- */

class LearnCardSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName("Base URL")
      .setDesc("兼容 OpenAI 的接口，末尾到 /v1。DeepSeek 用 https://api.deepseek.com/v1")
      .addText((t) => t.setValue(this.plugin.settings.baseUrl)
        .onChange(async (v) => { this.plugin.settings.baseUrl = v.trim(); await this.plugin.saveSettings(); }));

    new Setting(containerEl).setName("模型")
      .setDesc("DeepSeek 目前只认 deepseek-flash 或 deepseek-v4-pro")
      .addText((t) => t.setValue(this.plugin.settings.model)
        .onChange(async (v) => { this.plugin.settings.model = v.trim(); await this.plugin.saveSettings(); }));

    new Setting(containerEl).setName("API Key")
      .setDesc("存在插件数据里，不会上传到别处")
      .addText((t) => {
        t.inputEl.type = "password";
        t.setValue(this.plugin.settings.apiKey)
          .onChange(async (v) => { this.plugin.settings.apiKey = v.trim(); await this.plugin.saveSettings(); });
      });

    new Setting(containerEl).setName("每次生成几题")
      .addSlider((s) => s.setLimits(3, 8, 1).setValue(this.plugin.settings.questionCount)
        .setDynamicTooltip()
        .onChange(async (v) => { this.plugin.settings.questionCount = v; await this.plugin.saveSettings(); }));

    new Setting(containerEl)
      .setName("面板主题")
      .setDesc("auto 跟随 Obsidian 主题；也可以强制浅色或深色。边栏顶部的按钮同样可以切换。")
      .addDropdown((d) => d
        .addOption("auto", "跟随 Obsidian")
        .addOption("light", "浅色")
        .addOption("dark", "深色")
        .setValue(this.plugin.settings.theme || "auto")
        .onChange(async (v) => {
          this.plugin.settings.theme = v;
          await this.plugin.saveSettings();
          this.plugin.refreshViews();
        }));

    new Setting(containerEl)
      .setName("打开面板")
      .setDesc("如果左侧栏图标没出现，用这个按钮直接打开面板；也可以用命令面板搜「LearnCard」。")
      .addButton((b) => b.setButtonText("打开面板").onClick(() => this.plugin.activateView()));

    const dirSetting = new Setting(containerEl)
      .setName("数据目录")
      .setDesc("相对于库根目录。默认 .learn。改成别的目录后，旧数据不会自动搬过去——需要手动复制。")
      .addText((t) => t
        .setPlaceholder(".learn")
        .setValue(this.plugin.settings.dataDir || ".learn")
        .onChange(async (v) => {
          this.plugin.settings.dataDir = v.trim() || ".learn";
          await this.plugin.saveSettings();
          this.refreshPathInfo();
          this.plugin.refreshViews();
        }))
      .addButton((b) => b.setButtonText("打开文件夹").onClick(() => this.plugin.openDataFolder()));

    const pathInfo = containerEl.createEl("p", { cls: "setting-item-description" });
    this.refreshPathInfo = () => {
      const p = this.plugin;
      pathInfo.setText(
        "实际位置：" + p.absPath(p.dataRoot()) +
        "\n卡组：" + p.absPath(p.deckDir()) +
        "\n状态：" + p.absPath(p.stateDir())
      );
      pathInfo.style.whiteSpace = "pre-wrap";
      pathInfo.style.wordBreak = "break-all";
      pathInfo.style.fontFamily = "var(--font-monospace)";
      pathInfo.style.fontSize = "11px";
    };
    this.refreshPathInfo();
  }
}
