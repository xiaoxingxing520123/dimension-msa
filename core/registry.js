'use strict';
/**
 * 模块注册中心
 * 扫描 modules 目录下各模块的 manifest.json，自动建表、注册菜单与 CRUD 路由。
 * 新增模块 = 新建一个文件夹 + manifest.json，无需改动核心代码。
 */
const fs = require('fs');
const path = require('path');
const D = require('./db');
const S = require('./schema');

const ROOT = D.ROOT;
const MODULES_DIR = path.join(ROOT, 'modules');
const modules = [];
const byId = new Map();

function loadManifests() {
  modules.length = 0;
  byId.clear();
  if (!fs.existsSync(MODULES_DIR)) return;
  const dirs = fs.readdirSync(MODULES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const dir of dirs) {
    const file = path.join(MODULES_DIR, dir.name, 'manifest.json');
    if (!fs.existsSync(file)) continue;
    try {
      const m = JSON.parse(fs.readFileSync(file, 'utf8'));
      m.dir = dir.name;
      m.path = path.join(MODULES_DIR, dir.name);
      m.order = m.order ?? 999;
      m.group = m.group || '其他';
      m.kind = m.kind || 'crud';
      m.fields = m.fields || [];
      m.permissions = m.permissions || ['admin', 'manager', 'operator', 'viewer'];
      modules.push(m);
      byId.set(m.id, m);
    } catch (e) {
      console.error(`[registry] invalid manifest: ${dir.name}: ${e.message}`);
    }
  }
  modules.sort((a, b) => (a.group === b.group ? a.order - b.order : a.group.localeCompare(b.group, 'zh')));
}

async function bootstrapDatabase() {
  const lines = [];
  const report = [];
  for (const m of modules) {
    if (!m.table) continue;
    lines.push(S.buildCreateTable(m.table, m.fields));
    report.push({ module: m.id, table: m.table });
    if (Array.isArray(m.seed)) {
      const keyField = m.seed_key || 'code';
      for (const row of m.seed) {
        const key = row[keyField];
        if (!key) continue;
        // 用批处理幂等指令保证重复启动不重复灌种子
        const names = m.fields.filter((f) => row[f.name] !== undefined);
        const insert = `INSERT INTO [${m.table}] (${names.map((f) => `[${f.name}]`).join(',')}, [created_at],[updated_at]) VALUES (` +
          names.map((f) => S.sqlValue(f, row[f.name])).join(',') + `, ${S.sqlValue({ type: 'date' }, S.now())}, ${S.sqlValue({ type: 'date' }, S.now())})`;
        lines.push(`IDEMPOTENT@@@${m.table}@@@${keyField}@@@${key}@@@${insert}`);
      }
    }
  }
  const res = await D.runBatch(lines);
  const failed = (res.results || []).filter((r) => !r.ok && !/already exists|已经存在|duplicate/i.test(r.error || ''));
  if (!res.ok || failed.length) console.warn('[bootstrap]', res.error || failed.map((f) => f.error + ' @ ' + f.sql).join(' | '));
  return report;
}

function groups() {
  const map = new Map();
  for (const m of modules) {
    if (!map.has(m.group)) map.set(m.group, []);
    map.get(m.group).push(m);
  }
  // group_order 可让重要分组（如信息中心）置顶；未声明的按名称排序，保持原有顺序
  return Array.from(map, ([name, items]) => ({
    name,
    items: items.slice().sort((a, b) => a.order - b.order),
    order: Math.min(...items.map((m) => (m.group_order === undefined ? Infinity : m.group_order))),
  })).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'zh'));
}

function canAccess(module, role) {
  return (module.permissions || []).includes(role) || role === 'admin';
}

function canWrite(module, role) {
  if (role === 'admin') return true;
  if (!canAccess(module, role)) return false;
  return ['manager', 'operator'].includes(role);
}

module.exports = {
  MODULES_DIR, modules, byId, loadManifests, bootstrapDatabase, groups, canAccess, canWrite,
};
