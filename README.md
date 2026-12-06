# LearnCard

**把一篇材料变成「用自己的话解释」的练习，然后告诉你哪里没懂、什么时候该再考一次。**

A local-first tool that turns your notes into explanation-based practice. You explain in your own words, an LLM grades against a rubric you can read and edit, and FSRS schedules the next review.

![LearnCard 全流程：列表 / 答题 / 反馈 / 结果](docs/img/flow.png)

---

## 它和别的工具有什么不同

市面上不缺「笔记转闪卡」的工具。下面三件事是这里独有的：

### 1. 先审查材料，再出题

大多数工具无条件相信你的笔记。LearnCard 会先做一次**主张审查**——挑出材料里 3–5 条关键断言，标注类型和证据等级：

| 等级 | 含义 |
|---|---|
| A | 元分析、系统综述、预注册 RCT |
| B | 单项同行评议实验 |
| C | 机制研究、理论模型 |
| D | 方法原典、实践传统、设计模式 |
| E | 作者经验、启发式、默认值 |

实测一篇 APA 的观点文章，抓出 5 条主张，其中 4 条是 D/E 级。**它不只帮你记住，还告诉你值不值得记。**

### 2. 评分标准是可见、可改的

同类工具给你一个分数和一段解释，标准藏在 prompt 里。LearnCard 的评分依据是**明文 JSON 里的要点清单**：

```json
{
  "q": "为什么「在快忘时复习」比「刚学完就复习」更有效？",
  "points": [
    "复习太早时记忆还在，提取不费力，强化作用小",
    "太晚复习时记忆已断，等于重新学",
    "在快忘时复习需要努力提取，这个努力强化了记忆"
  ]
}
```

答完能看到哪条命中、哪条漏、漏的那条意味着什么。「答对了却被判漏」时，你可以直接改那条要点，重新判。

### 3. 能吃了「人写的命题卡」

接 [learning-compound-system](https://github.com/vilstr17/cortex) 的 7A 方法：它负责学什么、怎么取证、怎么写成命题卡；LearnCard 负责把命题卡变成能练的东西。

```bash
python skill/scripts/card2deck.py cards.md -o deck.learn.json
```

自动生成的要点是「作者说了什么」的拆解；手写命题卡带的是「我信什么、我推到哪、它在哪失效」。

---

## 三种用法

| 形态 | 适合 | 怎么开 |
|---|---|---|
| **网页版** | 任何人，零安装 | 双击 `viewer.html` |
| **Obsidian 插件** | 笔记在 Obsidian 里的人 | 复制进 `.obsidian/plugins/learncard/` |
| **Agent skill** | 用 Claude / Cursor / DSH 的人 | 复制 `skill/` 到 skills 目录 |

三者共用同一套文件格式，数据可以互相带走。

---

## 快速开始（网页版）

1. 把 `viewer.html` 下载到任意位置，双击打开
2. 右上角「模型设置」——填一个 OpenAI 兼容接口
   - DeepSeek：`https://api.deepseek.com/v1` + 模型 `deepseek-flash`
   - OpenAI：`https://api.openai.com/v1` + `gpt-4o-mini`
3. 把一篇 `.md` 拖进去，或者点「直接粘贴笔记内容」
4. 等 20–60 秒 → 审一眼材料审查和题目 → 开始答

**不需要注册、不需要服务器、不需要编译。**

---

## 快速开始（Obsidian 插件）

```bash
# 在 vault 里
mkdir -p .obsidian/plugins/learncard
cp obsidian-plugin/{main.js,manifest.json,styles.css} .obsidian/plugins/learncard/
```

Obsidian → 设置 → 第三方插件 → 启用 LearnCard → 点左侧 🎓 图标。

详见 [obsidian-plugin/README.md](obsidian-plugin/README.md)。

---

## 数据在哪

```
你的库/
├── .learn/decks/<id>.learn.json     卡组（可分享）
└── .learn/state/<id>.state.json     学习状态（跟人走）
```

`.learn/` 是点开头的目录，Obsidian 不索引，不会污染笔记树。

**卡组和状态分开**：卡组可以发给别人，状态是你的学习记录。混在一起，分享卡组时就把错误历史一起发出去了。

格式规范见 [docs/format.md](docs/format.md)。

网页版支持三种存储：localStorage（默认）、导出/导入 `.state.json`、绑定文件夹自动同步（Chrome / Edge）。

---

## 给谁用

- 读完一篇文章，想确认「我真的懂了吗」而不是「我好像看过」
- 备考、自学、培训材料内化
- 用 Obsidian 做笔记，希望笔记能长出练习

**不适合**：

- 需要多人协作、成绩汇总的训练
- 只在手机上学习（暂无移动端）
- 完全不想调 API 的人（需要自己的 key）

---

## 已知限制（实话）

- **必须在浏览器或 Obsidian 里联网**。每次判分是一次真实 API 调用。
- **插件版没有 FSRS**。它用固定阶梯（1/3/7/21 天），因为那个调度库塞不进插件。精确排期用网页版。
- **插件版没有追问和完整报告**。这两块是网页版的核心。
- **要点质量决定一切**。自动生成的要点是「作者说了什么」；写得越窄，判分越容易冤枉人。审核这一步不能省。
- **材料审查也是模型做的**，它自己也会错。看到「无出处」的，最可靠的还是回去查原文。
- **插件 API 可能变**。Obsidian 没有稳定的插件 API 契约。

---

## 目录

```
learncard/
├── viewer.html                 网页版（单文件，含 FSRS 调度器）
├── examples/                   两个能直接用的卡组
├── obsidian-plugin/            侧边栏插件（纯 JS，无需编译）
├── skill/                      生成器：材料 → 题目 / 命题卡 → 卡组
└── docs/format.md              .learn.json 格式规范
```

---

## 开发

```bash
# 插件逻辑测试（mock Obsidian API，无需真机）
node obsidian-plugin/tests/full.js
node obsidian-plugin/tests/view.js
node obsidian-plugin/tests/paths.js
node obsidian-plugin/tests/folder.js

# 重新产出网页版查看器
python skill/scripts/make_viewer.py -o viewer.html

# 完整交互冒烟测试（需要 playwright）
python skill/scripts/smoke_test.py viewer.html --deck examples/apa-cards.learn.json

# 从材料生成卡组
python skill/scripts/author_questions.py notes.md --key sk-... -o deck.learn.json
```

---

## 致谢

- **FSRS** — [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs)，Anki 现在用的调度算法
- **7A 学习循环** — learning-compound-system（Aim / Assemble / Anchor…）
- **界面参考** — [Chronote](https://github.com/vilstr17/cortex) 的侧栏骨架、卡片语言、Obsidian 变量用法
- **判分设计** — 借鉴了 ICALT 2026 关于 LLM 短答评分审计的结论

## License

MIT
