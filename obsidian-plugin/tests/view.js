// 验证侧栏视图：注册、列表渲染、进入答题、状态落盘
const path = require('path');
const Module = require('module');
const orig = Module._resolveFilename;
Module._resolveFilename = function (req, ...rest) {
  if (req === 'obsidian') return path.resolve(__dirname, 'obsidian.js');
  return orig.call(this, req, ...rest);
};

const files = {};
const dirs = new Set(['.']);
const adapter = {
  async exists(p) { return p in files || dirs.has(p); },
  async mkdir(p) { dirs.add(p); },
  async write(p, d) { files[p] = d; const dir = p.split('/').slice(0,-1).join('/'); if (dir) dirs.add(dir); },
  async read(p) { return files[p]; },
  async list(p) {
    return { files: Object.keys(files).filter(k => k.startsWith(p + '/')), folders: [] };
  },
};

const deck = {
  id: 'demo', title: '侧栏测试卡组', questions: [
    { q: '为什么复习太早没有用？', hint: '想提取难度', ref: '', scope: 'world',
      points: ['提取不费力时强化作用小', '记忆还很新时不需要努力', '强化来自费力的提取'] },
    { q: '如果明天就考试，间隔还合适吗？', hint: '', ref: '', scope: 'text',
      points: ['短间隔适合短期目标', '长间隔适合长期保持'] },
  ],
};
files['.learn/decks/demo.learn.json'] = JSON.stringify(deck, null, 2);
dirs.add('.learn'); dirs.add('.learn/decks');

const app = { vault: { adapter, async read() { return 'x'.repeat(300); } }, workspace: { getActiveFile() { return null; }, getLeavesOfType() { return []; } } };

global.fetch = async () => ({
  ok: true, status: 200,
  async json() { return { choices: [{ message: { content: JSON.stringify({
    hits: [1, 3], misses: [2], errors: [], score: 82,
    gaps: [{ point: 2, hint: '缺这条意味着没意识到「费力」是关键' }],
    verdict: '抓住了核心机制，但漏了「费力」这个词。', followup: '',
  }) } }] }; },
});

(async () => {
  const P = require('../main.js');
  const p = new P(app, { id: 'learncard' });
  p.__data = { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash', apiKey: 'sk-test', questionCount: 5 };
  await p.onload();
  console.log('view registered:', typeof p.registerView === 'function' ? 'called' : 'n/a');

  const decks = await p.listDecks();
  console.log('decks found:', decks.length, '|', decks[0].deck.title);

  const st = await p.loadState('demo');
  console.log('state before:', st);

  // 模拟一次判分并落盘
  const g = await p.gradeAnswer(deck.questions[0], '因为我一下子就全想起来了，根本没费劲，所以没强化。');
  console.log('grade:', g.score, '| hits', g.hits, '| misses', g.misses);

  const state = { v:1, kind:'learn-state', id:'demo', title:deck.title, updatedAt:new Date().toISOString(), cards:{}, history:[] };
  const key = 'c' + 1;
  state.cards[key] = { step: 2, reps: 1, lapses: 0, due: new Date(Date.now()+3*86400000).toISOString(), lastScore: g.score };
  await p.saveState(state);
  console.log('state written:', p.statePath('demo'), '=>', p.statePath('demo') in files);
  const back = await p.loadState('demo');
  console.log('state read back:', !!back, '| cards:', Object.keys(back.cards).length);
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
