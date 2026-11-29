'use strict';
/** 根据字段声明生成 Access DDL，自动建表 */
const D = require('./db');

const TYPE_MAP = {
  text: (f) => `TEXT(${(f && f.len) || 100})`,
  memo: () => 'MEMO',
  int: () => 'INTEGER',
  number: () => 'DOUBLE',
  money: () => 'CURRENCY',
  date: () => 'DATETIME',
  bool: () => 'YESNO',
};

function now() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 把 JS 值转换成 Access 可接受的 SQL 字面量（日期特殊处理） */
function sqlValue(field, value) {
  if (value === null || value === undefined || value === '') return 'NULL';
  if (field && field.type === 'date') {
    const d = value instanceof Date ? value : new Date(String(value).replace(' ', 'T'));
    if (isNaN(d.getTime())) return 'NULL';
    const p = (n) => String(n).padStart(2, '0');
    return `#${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}#`;
  }
  if (field && field.type === 'int') return String(parseInt(value, 10) || 0);
  if (field && (field.type === 'number' || field.type === 'money')) return String(Number(value) || 0);
  if (field && field.type === 'bool') return value ? 'True' : 'False';
  return "'" + String(value).replace(/'/g, "''") + "'";
}

function buildCreateTable(table, fields) {
  const cols = [];
  cols.push('[id] AUTOINCREMENT PRIMARY KEY');
  for (const f of fields) {
    if (f.name === 'id') continue;
    const t = TYPE_MAP[f.type] ? TYPE_MAP[f.type](f) : 'TEXT(100)';
    let col = `[${f.name}] ${t}`;
    if (f.required && f.type !== 'bool') col += ' NOT NULL';
    if (f.default !== undefined && f.default !== null) col += ` DEFAULT ${sqlValue(f, f.default)}`;
    cols.push(col);
  }
  cols.push('[created_at] DATETIME');
  cols.push('[updated_at] DATETIME');
  return `CREATE TABLE [${table}] (${cols.join(', ')})`;
}

async function ensureTable(table, fields) {
  const exists = await D.runSql(`SELECT COUNT(*) AS n FROM MSysObjects WHERE Name='${table}' AND Type=1`, 'scalar');
  // MSysObjects 可能无权访问，退化为直接建表并忽略已存在错误
  if (!exists.ok || !exists.value) {
    const sql = buildCreateTable(table, fields);
    const r = await D.runSql(sql);
    if (!r.ok && !/already exists|已经存在|重复/i.test(r.error || '')) {
      return { ok: false, error: r.error };
    }
  }
  // 补齐缺失列（模块升级时新增字段）
  const colsRes = await D.runSql(`SELECT TOP 1 * FROM [${table}]`);
  if (colsRes.ok && colsRes.tables && colsRes.tables[0]) {
    // DataSet 无行时也可能有列结构，这里用空结果探测较困难；用 SELECT * FROM ... WHERE 1=0 仍无列
    // 采用信息模式查询
  }
  return { ok: true };
}

module.exports = { TYPE_MAP, now, sqlValue, buildCreateTable, ensureTable };
