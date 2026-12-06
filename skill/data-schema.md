# 数据格式

一份 JSON = 一个页面。顶层对象：

```json
{
  "id": "…",
  "title": "…",
  "unit": "题",
  "round": 10,
  "split": 0.6,
  "speakLang": "en-US",
  "copy": { },
  "groups": [ ]
}
```

## 顶层

| 字段 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `id` | string | 是 | — | 存进 localStorage 的键后缀，实际键是 `iq.<id>`。**改 id 等于清空旧进度。** 用 kebab-case，别带空格 |
| `title` | string | 是 | — | 页面标题，显示在左上角，同时作为 `<title>` |
| `unit` | string | 否 | `题` | 结算页的量词：「共 10 词」「答对 8 题」 |
| `round` | number | 否 | `10` | 每组一轮抽多少条。超过组内条数时按组内条数取 |
| `split` | number | 否 | `0.6` | 前多少比例的题是「看 front 选 back」。`0.6` = 前 60% 正向、后 40% 反向。给 `1` 就是全正向 |
| `speakLang` | string | 否 | `en-US` | 朗读用的 BCP-47 语言标签 |
| `copy` | object | 否 | — | 覆盖默认提示语，见下 |

### copy

| 字段 | 默认 | 作用 |
|---|---|---|
| `promptForward` | `选出正确答案` | 正向题选项上方的提示 |
| `promptReverse` | 同 `promptForward` | 反向题选项上方的提示 |
| `askForward` | 空 | 正向题卡片内的题眼（一般留空，因为卡片正面本身就是题） |
| `askReverse` | 空 | 反向题卡片内的题眼，例如「选出对应的英文单词」 |

`askReverse` 只在反向题显示，因为那时卡片正面是 `back`，读者需要一句提示才知道要干嘛。

## groups

数组，至少一个。构建时按数组顺序显示「第 N 组」。

| 字段 | 必填 | 说明 |
|---|---|---|
| `label` | 是 | 组名，显示在标题右侧。只有一个组时直接当副标题 |
| `items` | 是 | 条目数组，至少 4 条（少于 4 条凑不出不重复的选项） |

## items

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `front` | string | 是 | 卡片正面。也是**全库唯一键**——重复会构建失败 |
| `back` | string | 是 | 卡片背面。正向题的正确答案 |
| `frontSub` | string | 否 | 正面副标题：音标、编号、年份、出处 |
| `frontTag` | string | 否 | 正面标签：词性、难度、章节 |
| `example` | string | 否 | 例句 / 补充说明，答题后展开 |
| `exampleNote` | string | 否 | 例句译文 |
| `backNote` | string | 否 | 正向题揭示时补一行（完整释义、解释、易错点） |
| `distractors` | string[3] | 强烈建议 | 干扰项。**必须与 back 同类不同义**，且不能等于 back |
| `speak` | string | 否 | 朗读文本。给了才出现喇叭按钮，没给则该按钮禁用 |

### 选项是怎么来的

- **正向题**（看 front 选 back）：正确项是 `back`，干扰项先取 `distractors`，不够 3 个时从同库其他条目的 `back` 里随机补。
- **反向题**（看 back 选 front）：正确项是 `front`，干扰项从其他条目的 `front` 里随机补，`distractors` 不参与（因为它是按 `back` 写的）。

所以 `distractors` 只在正向题生效。反向题的干扰质量取决于库里的 `front` 是否彼此像——这也是为什么 `front` 要写短、写规范。

## 边界情况

**只有一个组**：`btnNextGroup` 自动隐藏，「换一组」不出现。适合条目少、不想分组的场景。

**不给 `distractors`**：能跑，但干扰项会从全库随机抽，可能抽到语义相近的，产生歧义题。构建时会警告。宁可多写三行，也别省。

**`front` 很长**：超过 18 字符换中号字体，超过 34 字符换小号无衬线。整段话当正面会显得挤；长内容拆到 `example`。

**`front` 重复**：构建失败。即使是不同组，`front` 也必须全局唯一（因为它是 localStorage 的恢复键）。

**非英语内容**：把 `speak` 留空即可，喇叭按钮自动禁用。`speakLang` 对中文可以设 `zh-CN`。

**嵌套结构**：不支持。`front`/`back` 都是纯文本，不解析 Markdown 或 HTML（会被转义）。要富文本就改 shell 模板。

## 校验规则

`scripts/build.py` 在写文件前检查：

导致失败（不产出文件）：
- 顶层不是对象 / 缺 `title` / 缺 `id`
- `groups` 不是非空数组
- 组内缺 `items` 或为空
- 条目缺 `front` 或 `back`
- `front` 重复
- `distractors` 不是数组，或里面混进了正确答案
- 全库条目少于 4 条

只警告（照常产出）：
- 组内少于 4 条
- 没有 `distractors`
- `distractors` 少于 3 个
