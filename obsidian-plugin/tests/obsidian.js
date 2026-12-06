// 最小 mock：验证插件能加载、类能实例化，不改真实行为
class Plugin {
  constructor(app, manifest) { this.app = app; this.manifest = manifest; this._cmds = []; }
  async loadData() { return this.__data || {}; }
  async saveData(d) { this.__data = d; }
  addCommand(c) { this._cmds.push(c); }
  registerView(type, factory) { this._views = this._views || {}; this._views[type] = factory; }
  addRibbonIcon(icon, title, cb) { this._ribbon = { icon, title, cb }; }
  addSettingTab(t) { this._tab = t; }
}
class ItemView {
  constructor(leaf) { this.leaf = leaf; this.contentEl = mkEl(); this.containerEl = mkEl(); this.app = { workspace: {} }; }
  addClass() {}
  getViewType() { return "x"; }
  getDisplayText() { return "x"; }
  getIcon() { return "x"; }
}
module.exports.ItemView = ItemView;
const WorkspaceLeaf = class {};
class Modal { constructor(app) { this.app = app; this.contentEl = mkEl(); this.titleEl = mkEl(); this.modalEl = mkEl(); } open() {} close() {} }
class Notice { constructor(msg, ms) { Notice.last = msg; global.__lastNotice = msg; } hide() {} }
class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = mkEl(); } }
class Setting { constructor(el) {} setName() { return this; } setDesc() { return this; } addText() { return this; } addSlider() { return this; } }
class TFile {}
function mkEl() {
  const el = {
    children: [], textContent: "", empty() { this.children = []; }, 
    createEl(tag, opts) { const c = mkEl(); c.tag = tag; c.text = opts && opts.text; this.children.push(c); return c; },
    createDiv(opts) { return this.createEl("div", opts); },
    createSpan(opts) { return this.createEl("span", opts); },
    addClass() {}, setText(t) { this.textContent = t; },
    addEventListener() {}, style: {},
  };
  return el;
}
module.exports = { Plugin, Modal, Notice, PluginSettingTab, Setting, TFile, ItemView, WorkspaceLeaf };
