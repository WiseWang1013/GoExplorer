/**
 * 收藏夹（持久化于 userData/bookmarks.json）
 * 结构：{ id, title, url, addedAt }
 */
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

let entries = null;
let seq = 0;

function file() { return path.join(app.getPath('userData'), 'bookmarks.json'); }

function load() {
  if (entries) return entries;
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8'));
    entries = Array.isArray(raw) ? raw.filter((e) => e && typeof e.url === 'string') : [];
  } catch (_) {
    entries = [];
  }
  return entries;
}

function persist() {
  try {
    const p = file();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = p + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(entries), 'utf8');
    fs.renameSync(tmp, p);
  } catch (e) {
    console.warn('[收藏] 保存失败:', e.message);
  }
}

function newId() { return `b${Date.now().toString(36)}-${(++seq).toString(36)}${Math.random().toString(36).slice(2, 5)}`; }

function list(query) {
  const q = String(query || '').trim().toLowerCase();
  return load()
    .filter((e) => !q || String(e.title || '').toLowerCase().includes(q) || String(e.url).toLowerCase().includes(q))
    .map((e) => ({ ...e }));
}

function find(url) {
  return load().find((e) => e.url === url) || null;
}

function add(url, title) {
  if (!/^https?:\/\//i.test(String(url || ''))) return { ok: false, error: '仅支持收藏 http/https 网页' };
  const arr = load();
  const dup = arr.find((e) => e.url === url);
  if (dup) return { ok: true, item: { ...dup }, exists: true };
  const item = { id: newId(), url, title: String(title || '').trim().slice(0, 200) || url, addedAt: Date.now() };
  arr.unshift(item);
  if (arr.length > 5000) arr.length = 5000;
  persist();
  return { ok: true, item: { ...item } };
}

function update(id, patch) {
  const arr = load();
  const e = arr.find((x) => x.id === id);
  if (!e) return null;
  if (patch && typeof patch.title === 'string' && patch.title.trim()) e.title = patch.title.trim().slice(0, 200);
  if (patch && typeof patch.url === 'string' && /^https?:\/\//i.test(patch.url.trim())) e.url = patch.url.trim();
  persist();
  return { ...e };
}

function remove(id) {
  const arr = load();
  const i = arr.findIndex((e) => e.id === id);
  if (i < 0) return false;
  arr.splice(i, 1);
  persist();
  return true;
}

function clear() {
  const n = load().length;
  entries = [];
  persist();
  return n;
}

module.exports = { list, find, add, update, remove, clear };
