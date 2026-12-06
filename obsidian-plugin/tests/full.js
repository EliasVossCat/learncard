// 用内存文件系统 + mock fetch，把「生成卡组 → 写文件」整条链路跑一遍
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
  async write(p, data) { files[p] = data; const d = p.split('/').slice(0, -1).join('/'); if (d) dirs.add(d); },
  async read(p) { return files[p]; },
  async list(p) {
    const out = { files: [], folders: [] };
    for (const k of Object.keys(files)) if (k.startsWith(p + '/')) out.files.push(k);
    return out;
  },
};

const { TFile } = require('./obsidian.js');
const note = Object.assign(new TFile(), {
  path: '读书/间隔重复.md',
  basename: '间隔重复',
});

const fakeJson = {
  title: '间隔重复的两条命题',
  claims: [{ claim: '提取难度决定强化程度', type: '机制性', grade: 'A', boundary: '不能证明所有材料都该拉长间隔' }],
  questions: [
    { q: '为什么刚学完就复习几乎没有强化作用？', hint: '想提取的难度', ref: '原文片段', scope: 'world',
      points: ['提取的难度决定强化程度', '刚学完就复习等于重复输入', '材料需要被长期记住'] },
    { q: '如果明天就考试，这套间隔还合适吗？', hint: '考虑目标时限', ref: '', scope: 'text',
      points: ['短间隔适合短期目标', '长间隔适合长期保持'] },
  ],
};

const app = {
  vault: { adapter, async read() { return '这是笔记正文。'.repeat(40); } },
  workspace: { getActiveFile() { return note; } },
};

global.fetch = async () => ({
  ok: true,
  status: 200,
  async json() { return { choices: [{ message: { content: JSON.stringify(fakeJson) } }] }; },
});

(async () => {
  const P = require('../main.js');
  const p = new P(app, { id: 'learncard' });
  p.__data = { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash', apiKey: 'sk-test', questionCount: 2 };
  await p.onload();

  const gen = await p.generateForFile(note);
  console.log('generateForFile ->', JSON.stringify(gen));
  
  const deckPath = Object.keys(files).find(k => k.endsWith('.learn.json'));
  console.log('written:', deckPath);
  const deck = JSON.parse(files[deckPath]);
  console.log('deck id/title:', deck.id, '/', deck.title);
  console.log('questions:', deck.questions.length, '| points:', deck.questions.reduce((a,q)=>a+q.points.length,0));
  console.log('claims kept:', deck.claims ? deck.claims.length : 0);
  console.log('scope:', deck.questions.map(q => q.scope).join(','));

  const decks = await p.listDecks();
  console.log('listDecks found:', decks.length);

  // 保存一次状态，验证路径
  await p.saveState({ v:1, kind:'learn-state', id: deck.id, title: deck.title, updatedAt: new Date().toISOString(), cards: {}, history: [] });
  const statePath = p.statePath(deck.id);
  console.log('state written:', statePath, '=>', statePath in files);
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
