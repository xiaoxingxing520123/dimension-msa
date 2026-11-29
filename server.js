'use strict';
/**
 * 尺寸管理系统 · 可插拔框架服务入口
 * 启动：node server.js   → http://localhost:8787
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const D = require('./core/db');
const S = require('./core/schema');
const R = require('./core/registry');
const A = require('./core/auth');
const X = require('./core/excel');
const I = require('./core/inbox');

const app = express();
const PORT = Number(process.env.PORT || 8787);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

app.use(express.json({ limit: '4mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(D.ROOT, 'public')));
app.use('/data/excel', express.static(X.EXPORT_DIR));

/* ---------- 会话中间件 ---------- */
function getToken(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  return req.query.token || req.cookies?.dms_token || '';
}
app.use(async (req, res, next) => {
  req.account = await A.resolve(getToken(req));
  req.ipAddr = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().slice(0, 50);
  next();
});
function requireAuth(req, res, next) {
  if (!req.account) return res.status(401).json({ error: '未登录或会话已过期' });
  next();
}
function requireWrite(req, res, next) {
  if (!req.account) return res.status(401).json({ error: '未登录或会话已过期' });
  if (!['admin', 'manager', 'operator'].includes(req.account.role)) {
    return res.status(403).json({ error: '当前岗位无写入权限' });
  }
  next();
}

/* ---------- 认证 ---------- */
app.post('/api/auth/login', async (req, res) => {
  const r = await A.login(req.body.employee_no, req.body.password, req.ipAddr);
  if (!r.ok) return res.status(400).json(r);
  res.json(r);
});
app.post('/api/auth/logout', requireAuth, async (req, res) => {
  await A.logout(getToken(req));
  res.json({ ok: true });
});
app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  const r = await A.changePassword(getToken(req), req.body.old_password, req.body.new_password);
  res.json(r);
});
app.get('/api/auth/me', requireAuth, (req, res) => res.json({ account: req.account }));

/* ---------- 信息中心：任务待办 / 已办 / 我发起 ---------- */
app.get('/api/inbox/list', requireAuth, async (req, res) => {
  const r = await I.list(req.account, req.query.tab || 'todo');
  res.json(r);
});
app.get('/api/inbox/detail', requireAuth, async (req, res) => {
  const r = await I.detail(req.account, req.query.source, req.query.id);
  res.json(r);
});
app.get('/api/inbox/accounts', requireAuth, async (req, res) => {
  res.json({ rows: await I.accounts() });
});
app.post('/api/inbox/task', requireAuth, async (req, res) => {
  const r = await I.createTask(req.account, req.body || {}, req.ipAddr);
  res.json(r);
});
app.post('/api/inbox/decide', requireAuth, async (req, res) => {
  const r = await I.decide(req.account, req.body.source, req.body.id, req.body.decision, req.body.reason, req.ipAddr);
  res.json(r);
});

/* ---------- 框架元数据 ---------- */
app.get('/api/meta', requireAuth, (req, res) => {
  const role = req.account.role;
  const groups = R.groups().map((g) => ({
    name: g.name,
    items: g.items.filter((m) => R.canAccess(m, role)).map((m) => ({
      id: m.id, name: m.name, icon: m.icon, kind: m.kind,
      writable: R.canWrite(m, role), description: m.description,
    })),
  })).filter((g) => g.items.length);
  res.json({
    groups,
    modules: R.modules.filter((m) => R.canAccess(m, role)).map((m) => ({
      id: m.id, name: m.name, table: m.table, kind: m.kind, fields: m.fields,
      views: m.views, writable: R.canWrite(m, role), description: m.description,
    })),
    role: role,
  });
});

/* ---------- 通用模块 CRUD（所有声明 table 的模块自动获得） ---------- */
function moduleOr404(req, res) {
  const m = R.byId.get(req.params.moduleId);
  if (!m) { res.status(404).json({ error: '模块不存在：' + req.params.moduleId }); return null; }
  if (!R.canAccess(m, req.account.role)) { res.status(403).json({ error: '当前岗位无权访问此模块' }); return null; }
  return m;
}

app.get('/api/modules/:moduleId', requireAuth, async (req, res) => {
  const m = moduleOr404(req, res);
  if (!m) return;
  if (!m.table) return res.json({ rows: [] });
  try {
    const order = m.order_by || 'id DESC';
    const limit = Math.min(Number(req.query.limit) || 1000, 5000);
    let where = '1=1';
    if (req.query.q) {
      const kw = String(req.query.q).replace(/'/g, "''");
      const textFields = (m.fields || []).filter((f) => ['text', 'memo'].includes(f.type)).slice(0, 6);
      if (textFields.length) where = '(' + textFields.map((f) => `[${f.name}] LIKE '%${kw}%'`).join(' OR ') + ')';
    }
    if (req.query.where) where += ' AND ' + String(req.query.where).slice(0, 1000);
    const rows = await D.select(m.table, { where, order, limit });
    res.json({ rows, total: rows.length, module: m.id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/modules/:moduleId/:id', requireAuth, async (req, res, next) => {
  if (['export', 'template', 'import'].includes(req.params.id)) return next();
  if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ error: '记录不存在' });
  const m = moduleOr404(req, res);
  if (!m) return;
  try {
    const rows = await D.select(m.table, { where: `id=${Number(req.params.id) || 0}` });
    if (!rows.length) return res.status(404).json({ error: '记录不存在' });
    res.json({ row: rows[0] });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/modules/:moduleId', requireWrite, async (req, res) => {
  const m = moduleOr404(req, res);
  if (!m) return;
  if (!m.table) return res.status(400).json({ error: '此模块无数据表' });
  try {
    const data = {};
    for (const f of m.fields) {
      if (f.name === 'id' || f.readonly) continue;
      data[f.name] = S.sqlValue(f, req.body[f.name]);
    }
    // sqlValue 返回 SQL 字面量，insert 会再次加引号 → 这里直接用 runSql 拼装
    const fields = Object.keys(data);
    const sql = `INSERT INTO [${m.table}] (${fields.map((f) => `[${f}]`).join(',')}, [created_at], [updated_at]) VALUES (${fields.map((f) => data[f]).join(',')}, ${S.sqlValue({ type: 'date' }, S.now())}, ${S.sqlValue({ type: 'date' }, S.now())})`;
    const r = await D.runSql(sql);
    if (!r.ok) return res.status(500).json({ error: r.error });
    await Aaudit(req, 'create', m, '');
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/modules/:moduleId/:id', requireWrite, async (req, res) => {
  const m = moduleOr404(req, res);
  if (!m) return;
  try {
    const sets = [];
    for (const f of m.fields) {
      if (f.name === 'id' || f.readonly || req.body[f.name] === undefined) continue;
      sets.push(`[${f.name}]=${S.sqlValue(f, req.body[f.name])}`);
    }
    sets.push(`[updated_at]=${S.sqlValue({ type: 'date' }, S.now())}`);
    const sql = `UPDATE [${m.table}] SET ${sets.join(',')} WHERE id=${Number(req.params.id) || 0}`;
    const r = await D.runSql(sql);
    if (!r.ok) return res.status(500).json({ error: r.error });
    await Aaudit(req, 'update', m, String(req.params.id));
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/modules/:moduleId/:id', requireWrite, async (req, res) => {
  const m = moduleOr404(req, res);
  if (!m) return;
  if (req.account.role !== 'admin') return res.status(403).json({ error: '仅系统管理员可删除记录' });
  try {
    await D.remove(m.table, `id=${Number(req.params.id) || 0}`);
    await Aaudit(req, 'delete', m, String(req.params.id));
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

async function Aaudit(req, action, m, target) {
  await A.audit(req.account, action, m.name, target, req.ipAddr);
}

/* ---------- Excel 导入导出 ---------- */
app.get('/api/modules/:moduleId/export', requireAuth, async (req, res) => {
  const m = moduleOr404(req, res);
  if (!m) return;
  if (!m.table) return res.status(400).json({ error: '此模块无数据表' });
  try {
    const rows = await D.select(m.table, { limit: 5000 });
    const file = X.exportTable(m, rows);
    res.download(file, `${m.id}.xlsx`);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/modules/:moduleId/template', requireAuth, (req, res) => {
  const m = moduleOr404(req, res);
  if (!m) return;
  const file = X.template(m);
  res.download(file, `${m.id}_模板.xlsx`);
});

app.post('/api/modules/:moduleId/import', requireWrite, upload.single('file'), async (req, res) => {
  const m = moduleOr404(req, res);
  if (!m) return;
  if (!req.file) return res.status(400).json({ error: '未上传文件' });
  const parsed = X.parse(req.file.buffer, m);
  if (!parsed.ok) return res.status(400).json({ error: '解析失败', errors: parsed.errors });
  let imported = 0;
  const errors = [...parsed.errors];
  for (const row of parsed.rows) {
    try {
      const fields = Object.keys(row).filter((f) => row[f] !== '' && row[f] !== undefined && row[f] !== null);
      const fieldMeta = Object.fromEntries(m.fields.map((f) => [f.name, f]));
      const sql = `INSERT INTO [${m.table}] (${fields.map((f) => `[${f}]`).join(',')}, [created_at],[updated_at]) VALUES (${fields.map((f) => {
        let v = row[f];
        if (fieldMeta[f]?.type === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) v = new Date(v.replace(' ', 'T'));
        return S.sqlValue(fieldMeta[f], v);
      }).join(',')}, ${S.sqlValue({ type: 'date' }, S.now())}, ${S.sqlValue({ type: 'date' }, S.now())})`;
      const r = await D.runSql(sql);
      if (r.ok) imported++; else errors.push(r.error);
    } catch (e) { errors.push(e.message); }
  }
  await Aaudit(req, 'import', m, `导入 ${imported} 行`);
  res.json({ ok: true, imported, errors });
});

/* ---------- 执行原生 SQL（管理员，供高级配置用） ---------- */
app.post('/api/sql', requireAuth, async (req, res) => {
  if (req.account.role !== 'admin') return res.status(403).json({ error: '仅系统管理员可执行 SQL' });
  const sql = String(req.body.sql || '').slice(0, 10000);
  const r = await D.runSql(sql);
  res.json(r);
});

/* ---------- 系统状态 ---------- */
app.get('/api/health', async (req, res) => {
  const r = await D.runSql('SELECT COUNT(*) AS n FROM sys_accounts', 'scalar');
  res.json({ ok: r.ok, accounts: r.value, modules: R.modules.length, db: path.basename(D.DB_FILE) });
});

app.use((req, res) => {
  if (req.method !== 'GET') return res.status(404).json({ error: 'not found' });
  res.sendFile(path.join(D.ROOT, 'public', 'index.html'));
});

/* ---------- 启动 ---------- */
(async () => {
  R.loadManifests();
  await A.init();
  const report = await R.bootstrapDatabase();
  await I.init();
  const failed = report.filter((r) => !r.ok);
  if (failed.length) console.warn('[bootstrap] failed tables:', failed);
  app.listen(PORT, () => {
    console.log(`尺寸管理系统已启动: http://localhost:${PORT}`);
    console.log(`模块数: ${R.modules.length} | 数据库: ${D.DB_FILE}`);
  });
})();
