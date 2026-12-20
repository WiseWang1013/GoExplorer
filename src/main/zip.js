/**
 * 极简 ZIP 读取器（纯 Node，无第三方依赖）
 * 仅支持普通 zip（存储 0 / deflate 8），用于解压插件包（体积很小，整包读入内存）。
 * 安全：拒绝绝对路径、盘符、`..` 穿越、符号链接，限制条目数与解压总大小。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MAX_ENTRIES = 400;
const MAX_TOTAL = 64 * 1024 * 1024; // 64MB
const MAX_FILE = 16 * 1024 * 1024;

function findEOCD(buf) {
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

function decodeName(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (_) {
    return buf.toString('latin1');
  }
}

/**
 * 解析 zip Buffer → [{ name, data }]（只含文件，目录忽略）
 */
function readZip(buf) {
  const eocd = findEOCD(buf);
  if (eocd < 0) throw new Error('不是有效的 zip 文件');
  let count = buf.readUInt16LE(eocd + 10);
  let cdSize = buf.readUInt32LE(eocd + 12);
  let cdOff = buf.readUInt32LE(eocd + 16);
  // ZIP64（仅处理 locator 存在时的 entry 数量字段，插件包用不到超大 zip）
  if (cdOff === 0xffffffff || count === 0xffff) throw new Error('不支持 ZIP64 格式的插件包');
  if (count > MAX_ENTRIES) throw new Error('插件包文件数量过多');
  if (cdOff + cdSize > buf.length) throw new Error('zip 中央目录损坏');

  const files = [];
  let total = 0;
  let pos = cdOff;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error('zip 中央目录条目损坏');
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOff = buf.readUInt32LE(pos + 42);
    const name = decodeName(buf.slice(pos + 46, pos + 46 + nameLen)).replace(/\\/g, '/');
    pos += 46 + nameLen + extraLen + commentLen;

    if (!name || name.endsWith('/')) continue; // 目录条目
    if (uncompSize > MAX_FILE) throw new Error('插件包内单个文件过大: ' + name);
    if (method !== 0 && method !== 8) throw new Error('不支持的压缩方式（' + method + '）: ' + name);
    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50) throw new Error('zip 本地文件头损坏: ' + name);
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    if (dataStart + compSize > buf.length) throw new Error('zip 数据区损坏: ' + name);
    const raw = buf.slice(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = raw;
    else {
      try { data = zlib.inflateRawSync(raw, { maxOutputLength: MAX_FILE }); }
      catch (e) { throw new Error('解压失败: ' + name + ' (' + e.message + ')'); }
    }
    if (data.length !== uncompSize) throw new Error('文件大小校验失败: ' + name);
    total += data.length;
    if (total > MAX_TOTAL) throw new Error('插件包解压后体积过大');
    files.push({ name, data });
  }
  return files;
}

/** 校验相对路径安全，返回 null 表示不安全 */
function safeRelative(name) {
  if (!name || name.includes('\0')) return null;
  if (/^[a-zA-Z]:/.test(name) || name.startsWith('/') || name.startsWith('\\')) return null;
  const parts = name.split('/').filter((p) => p && p !== '.');
  if (!parts.length || parts.some((p) => p === '..')) return null;
  if (parts.some((p) => /[<>:"|?*]/.test(p) || /^(con|prn|aux|nul)(\.|$)/i.test(p))) return null;
  return parts.join(path.sep);
}

/**
 * 把 zip 文件安全解压到 destDir（destDir 必须不存在或为空目录，由调用方保证）
 */
function extractZipFile(zipPath, destDir) {
  const buf = fs.readFileSync(zipPath);
  const files = readZip(buf);
  if (!files.length) throw new Error('插件包是空的');
  const root = path.resolve(destDir);
  fs.mkdirSync(root, { recursive: true });
  for (const f of files) {
    const rel = safeRelative(f.name);
    if (!rel) throw new Error('插件包内包含不安全的路径: ' + f.name);
    const out = path.resolve(root, rel);
    if (out !== root && !out.startsWith(root + path.sep)) throw new Error('插件包内包含不安全的路径: ' + f.name);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, f.data);
  }
  return files.map((f) => f.name);
}

module.exports = { readZip, extractZipFile, safeRelative };
