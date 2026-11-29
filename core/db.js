'use strict';
/**
 * Access 数据访问层
 * Node 通过 PowerShell + ADO.NET 访问 .accdb（无需原生编译模块）
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DB_FILE = path.join(ROOT, 'data', 'dimension.accdb');
const ADB = path.join(ROOT, 'bin', 'adb.ps1');
const TMP_DIR = path.join(ROOT, 'data', '.sql');
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

function runSql(sql, mode = 'exec') {
  return new Promise((resolve) => {
    // 每次调用独立临时文件，避免并发时互相覆盖
    const SQL_TMP = path.join(TMP_DIR, `q_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.sql`);
    fs.writeFileSync(SQL_TMP, sql, 'utf8');
    const args = [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', ADB, '-Database', DB_FILE, '-SqlFile', SQL_TMP, '-Mode', mode,
    ];
    execFile('powershell.exe', args, {
      cwd: ROOT, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
    }, (err, stdout, stderr) => {
      try { fs.unlinkSync(SQL_TMP); } catch (_) { /* ignore */ }
      if (err && !stdout) return resolve({ ok: false, error: err.message + ' ' + (stderr || '') });
      const text = String(stdout || '').trim();
      const s = text.indexOf('{');
      if (s < 0) return resolve({ ok: false, error: text.slice(0, 500) || 'empty response' });
      // 截取第一个完整 JSON 对象（PowerShell 有时会打印额外信息）
      let depth = 0, inStr = false, esc = false, end = -1;
      for (let i = s; i < text.length; i++) {
        const ch = text[i];
        if (inStr) {
          if (esc) { esc = false; continue; }
          if (ch === '\\') { esc = true; continue; }
          if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
      }
      if (end < 0) return resolve({ ok: false, error: 'invalid json: ' + text.slice(0, 500) });
      try {
        resolve(JSON.parse(text.slice(s, end)));
      } catch (e) {
        resolve({ ok: false, error: e.message + ' raw=' + text.slice(s, s + 300) });
      }
    });
  });
}

function q(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return 'NULL';
    const p = (n) => String(n).padStart(2, '0');
    return `'${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())} ${p(v.getHours())}:${p(v.getMinutes())}:${p(v.getSeconds())}'`;
  }
  return "'" + String(v).replace(/'/g, "''") + "'";
}

function ident(s) {
  return '[' + String(s).replace(/\]/g, ']]') + ']';
}

function rows(result) {
  if (!result.ok) throw new Error(result.error || 'database error');
  return (result.tables && result.tables[0]) || [];
}

async function select(table, opts = {}) {
  const where = opts.where || '1=1';
  const order = opts.order || 'id DESC';
  const limit = opts.limit ? ` TOP ${Number(opts.limit)}` : '';
  const sql = `SELECT${limit} * FROM ${ident(table)} WHERE ${where} ORDER BY ${order}`;
  return rows(await runSql(sql));
}

async function insert(table, data) {
  const fields = Object.keys(data).filter((k) => data[k] !== undefined);
  const sql = `INSERT INTO ${ident(table)} (${fields.map(ident).join(',')}) VALUES (${fields.map((f) => q(data[f])).join(',')})`;
  const r = await runSql(sql);
  if (!r.ok) throw new Error(r.error);
  return r;
}

async function update(table, data, where) {
  const fields = Object.keys(data).filter((k) => data[k] !== undefined && k !== 'id');
  if (!fields.length) return { ok: true };
  const sets = fields.map((f) => `${ident(f)} = ${q(data[f])}`).join(',');
  const sql = `UPDATE ${ident(table)} SET ${sets} WHERE ${where}`;
  const r = await runSql(sql);
  if (!r.ok) throw new Error(r.error);
  return r;
}

async function remove(table, where) {
  const r = await runSql(`DELETE FROM ${ident(table)} WHERE ${where}`);
  if (!r.ok) throw new Error(r.error);
  return r;
}

async function count(table, where = '1=1') {
  const r = await runSql(`SELECT COUNT(*) AS n FROM ${ident(table)} WHERE ${where}`, 'scalar');
  if (!r.ok) throw new Error(r.error);
  return Number(r.value || 0);
}

async function nextId(table) {
  const r = await runSql(`SELECT MAX(id) AS m FROM ${ident(table)}`, 'scalar');
  return Number((r.ok && r.value) || 0) + 1;
}

/** 批量执行 SQL（每行一条语句），一次 PowerShell 调用完成建表/种子 */
function runBatch(lines) {
  return new Promise((resolve) => {
    const BATCH = path.join(ROOT, 'bin', 'batch.ps1');
    const file = path.join(TMP_DIR, `batch_${process.pid}_${Date.now()}.sql`);
    fs.writeFileSync(file, lines.join('\n'), 'utf8');
    execFile('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', BATCH, '-Database', DB_FILE, '-SqlFile', file,
    ], { cwd: ROOT, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      try { fs.unlinkSync(file); } catch (_) { /* ignore */ }
      const text = String(stdout || '').trim();
      const s = text.indexOf('{');
      if (s < 0) return resolve({ ok: false, error: (err && err.message) || stderr || text.slice(0, 300) });
      try {
        let depth = 0, inStr = false, esc = false, end = -1;
        for (let i = s; i < text.length; i++) {
          const ch = text[i];
          if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
          if (ch === '"') inStr = true;
          else if (ch === '{') depth++;
          else if (ch === '}') { depth--; if (!depth) { end = i + 1; break; } }
        }
        resolve(JSON.parse(text.slice(s, end)));
      } catch (e) { resolve({ ok: false, error: e.message + ' raw=' + text.slice(s, s + 200) }); }
    });
  });
}

module.exports = {
  ROOT, DB_FILE, runSql, runBatch, q, ident, rows, select, insert, update, remove, count, nextId,
};
