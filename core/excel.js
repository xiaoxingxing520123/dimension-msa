'use strict';
/** Excel 数据表：整套系统的表既能入库 Access，也能导出为 Excel 交换 */
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');
const D = require('./db');

const EXPORT_DIR = path.join(D.ROOT, 'data', 'excel');

function ensureDir() {
  if (!fs.existsSync(EXPORT_DIR)) fs.mkdirSync(EXPORT_DIR, { recursive: true });
}

/** 把 Access 表导出为 xlsx；表头用中文 label */
function exportTable(module, rows) {
  ensureDir();
  const fields = module.fields.filter((f) => f.name !== 'id');
  const header = fields.map((f) => f.label || f.name);
  const body = rows.map((r) => fields.map((f) => {
    const v = r[f.name];
    return v === null || v === undefined ? '' : v;
  }));
  const ws = XLSX.utils.aoa_to_sheet([header, ...body]);
  ws['!cols'] = fields.map((f) => ({ wch: Math.max(12, Math.min(40, (f.label || f.name).length * 2 + 6)) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, (module.name || module.id).slice(0, 28));
  const file = path.join(EXPORT_DIR, `${module.id}.xlsx`);
  XLSX.writeFile(wb, file);
  return file;
}

/** 生成空白导入模板（含表头 + 一行示例） */
function template(module) {
  ensureDir();
  const fields = module.fields.filter((f) => f.name !== 'id' && !['created_at', 'updated_at'].includes(f.name));
  const header = fields.map((f) => f.label || f.name);
  const sample = fields.map((f) => f.sample !== undefined ? f.sample : (f.required ? `示例${f.label}` : ''));
  const ws = XLSX.utils.aoa_to_sheet([header, sample]);
  ws['!cols'] = fields.map((f) => ({ wch: 18 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '导入模板');
  const file = path.join(EXPORT_DIR, `_template_${module.id}.xlsx`);
  XLSX.writeFile(wb, file);
  return file;
}

/** 解析上传的 Excel/CSV，返回 {ok, rows, errors}；表头支持中文 label 或英文 name */
function parse(buffer, module) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return { ok: false, errors: ['文件无工作表'] };
  const raw = XLSX.utils.sheet_to_json(ws, { defval: '' });
  if (!raw.length) return { ok: false, errors: ['文件无数据行'] };
  const fields = module.fields.filter((f) => f.name !== 'id' && !['created_at', 'updated_at'].includes(f.name));
  const map = new Map();
  for (const f of fields) {
    map.set(String(f.label || f.name).trim(), f);
    map.set(String(f.name).trim(), f);
  }
  const rows = [];
  const errors = [];
  raw.forEach((r, idx) => {
    const obj = {};
    for (const key of Object.keys(r)) {
      const f = map.get(String(key).trim());
      if (!f) continue;
      let v = r[key];
      if (v instanceof Date) v = require('./schema').sqlValue(f, v);
      obj[f.name] = v;
    }
    const missing = fields.filter((f) => f.required && (obj[f.name] === '' || obj[f.name] === undefined || obj[f.name] === null));
    if (missing.length) {
      errors.push(`第 ${idx + 2} 行缺少必填项：${missing.map((f) => f.label || f.name).join('、')}`);
      return;
    }
    rows.push(obj);
  });
  return { ok: rows.length > 0, rows, errors };
}

module.exports = { EXPORT_DIR, exportTable, template, parse };
