/**
 * 浏览历史记录（持久化于 userData/history.json）
 * 结构：{ id, url, title, visitedAt }
 */
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const MAX_ENTRIES = 3000;
let entries = null;
let seq = 0;

function file() { return path.join(app.getPath('userData'), 'history.json'); }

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
    console.warn('[历史] 保存失败:', e.message);
  }
}

function newId() { return `${Date.now().toString(36)}-${(++seq).toString(36)}${Math.random().toString(36).slice(2, 5)}`; }

function titleFor(url, title) {
  const t = String(title || '').trim();
  if (t && t !== url) return t.slice(0, 200);
  try { return new URL(url).hostname; } catch (_) { return url.slice(0, 200); }
}

/** 记录一次访问（同一 URL 去重并置顶） */
function add(url, title) {
  if (!/^https?:\/\//i.test(String(url || ''))) return null;
  const list = load();
  const i = list.findIndex((e) => e.url === url);
  let prevTitle = '';
  if (i >= 0) { prevTitle = list[i].title || ''; list.splice(i, 1); }
  const entry = {
    id: newId(),
    url,
    title: titleFor(url, title || (/^https?:\/\//i.test(prevTitle) ? '' : prevTitle)),
    visitedAt: Date.now(),
  };
  list.unshift(entry);
  if (list.length > MAX_ENTRIES) list.length = MAX_ENTRIES;
  persist();
  return entry;
}

/** 页面标题加载后补全最近一条对应 URL 的标题 */
function updateTitle(url, title) {
  const list = load();
  const e = list.find((x) => x.url === url);
  if (!e) return false;
  const t = titleFor(url, title);
  if (t && t !== e.title) { e.title = t; persist(); return true; }
  return false;
}

function list(query, limit) {
  const arr = load();
  const q = String(query || '').trim().toLowerCase();
  const out = [];
  for (const e of arr) {
    if (q && !(String(e.title || '').toLowerCase().includes(q) || String(e.url).toLowerCase().includes(q))) continue;
    out.push(e);
    if (limit && out.length >= limit) break;
  }
  return out.map((e) => ({ ...e }));
}

function remove(id) {
  const arr = load();
  const i = arr.findIndex((e) => e.id === id);
  if (i < 0) return false;
  arr.splice(i, 1);
  persist();
  return true;
}

/** 清除早于 cutoff 的记录；cutoff 为空则清空全部。返回清除条数 */
function clearRange(cutoff) {
  const arr = load();
  if (!cutoff) {
    const n = arr.length;
    entries = [];
    persist();
    return n;
  }
  const before = arr.length;
  entries = arr.filter((e) => Number(e.visitedAt || 0) > cutoff);
  const removed = before - entries.length;
  if (removed) persist();
  return removed;
}

module.exports = { add, updateTitle, list, remove, clearRange };
