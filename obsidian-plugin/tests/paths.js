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
  getBasePath() { return 'C:/Users/example/Vault'; },
  async exists(p) { return p in files || dirs.has(p); },
  async mkdir(p) { dirs.add(p); },
  async write(p, d) { files[p] = d; },
  async read(p) { return files[p]; },
  async list(p) { return { files: Object.keys(files).filter(k => k.startsWith(p + '/')), folders: [] }; },
};
const app = { vault: { adapter, async read() { return 'x'.repeat(300); } }, workspace: { getActiveFile() { return null; }, getLeavesOfType() { return []; } } };
global.fetch = async () => ({ ok: true, status: 200, async json() { return { choices: [{ message: { content: '{}' } }] }; } });

(async () => {
  const P = require('../main.js');
  const p = new P(app, { id: 'learncard' });
  p.__data = { baseUrl: 'x', model: 'm', apiKey: 'k', questionCount: 5 };
  await p.onload();

  console.log('默认 dataRoot:', p.dataRoot());
  console.log('deckDir:', p.deckDir());
  console.log('statePath:', p.statePath('demo'));
  console.log('absPath:', p.absPath(p.deckDir()));

  p.settings.dataDir = '学习数据';
  console.log('--- 改目录后 ---');
  console.log('deckDir:', p.deckDir());
  console.log('statePath:', p.statePath('demo'));
  console.log('absPath:', p.absPath(p.deckDir()));

  p.settings.dataDir = '/带斜杠/';
  console.log('--- 处理首尾斜杠 ---');
  console.log('dataRoot:', p.dataRoot(), '| deckDir:', p.deckDir());
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
