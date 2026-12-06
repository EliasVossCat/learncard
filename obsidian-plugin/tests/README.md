# 插件测试

不是真机测试——我这边没有 Obsidian 运行时。这里是**用 mock 的 Obsidian API + 内存文件系统**，验证插件的逻辑链路：

- `obsidian.js`：`Plugin` / `Modal` / `Notice` / `TFile` 等的最小替身
- `full.js`：跑「生成卡组 → 写文件 → 列卡组 → 写状态」整条链路

```bash
node tests/full.js
```

预期输出：

```
NOTICE: 已生成 2 题：.learn/decks/间隔重复.learn.json
written: .learn/decks/间隔重复.learn.json
deck id/title: 间隔重复 / 间隔重复的两条命题
questions: 2 | points: 5
claims kept: 1
scope: world,text
listDecks found: 1
state written: .learn/state/间隔重复.state.json => true
```

**这只能证明逻辑对，不能证明在 Obsidian 里跑得动。** UI 渲染、Modal 生命周期、真实 Vault API 的差异，都必须在真机上验证。
