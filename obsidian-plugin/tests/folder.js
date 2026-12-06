// 验证 openDataFolder 传给 showInFolder 的是相对路径
const path = require('path');
const Module = require('module');
const orig = Module._resolveFilename;
Module._resolveFilename = function (req, ...rest) {
  if (req === 'obsidian') return path.resolve(__dirname, 'obsidian.js');
  return orig.call(this, req, ...rest);
};

const files = {}; const dirs = new Set(['.']);
const adapter = {
  getBasePath() { return 'C:/Users/example/Vault'; },
  async exists(p) { return p in files || dirs.has(p); },
  async mkdir(p) { dirs.add(p); },
  async write(p, d) { files[p] = d; },
  async read(p) { return files[p]; },
  async list(p) { return { files: [], folders: [] }; },
};

const calls = [];
const app = {
  vault: { adapter, async read() { return 'x'.repeat(300); } },
  workspace: { getActiveFile() { return null; }, getLeavesOfType() { return []; } },
  async showInFolder(p) { calls.push(p); },   // 记录收到了什么
};

(async () => {
  const P = require('../main.js');
  const p = new P(app, { id: 'learncard' });
  p.__data = { baseUrl: 'x', model: 'm', apiKey: 'k' };
  await p.onload();

  await p.openDataFolder();
  console.log('showInFolder 收到:', JSON.stringify(calls));
  console.log('是相对路径吗:', calls.length && !/^[A-Za-z]:/.test(calls[0]));
  console.log('目录已创建:', dirs.has('.learn'), dirs.has('.learn/decks'), dirs.has('.learn/state'));

  // 自定义目录
  p.settings.dataDir = '学习数据';
  calls.length = 0;
  await p.openDataFolder();
  console.log('改目录后:', JSON.stringify(calls), '| 创建:', dirs.has('学习数据/decks'));
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
