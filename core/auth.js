'use strict';
/** 应用内账号体系：工号 + 密码（bcrypt），会话保存在 Access */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const D = require('./db');
const S = require('./schema');

const ACCOUNTS = 'sys_accounts';
const SESSIONS = 'sys_sessions';
const ROLES = 'sys_roles';
const LOGS = 'sys_audit_log';

const ACCOUNT_FIELDS = [
  { name: 'employee_no', label: '工号', type: 'text', required: true, len: 50 },
  { name: 'name', label: '姓名', type: 'text', required: true, len: 50 },
  { name: 'role', label: '岗位', type: 'text', default: 'viewer', len: 30 },
  { name: 'department', label: '部门', type: 'text', len: 80 },
  { name: 'password_hash', label: '密码哈希', type: 'text', len: 200 },
  { name: 'must_change', label: '需改密', type: 'bool', default: true },
  { name: 'status', label: '状态', type: 'text', default: 'active', len: 20 },
  { name: 'last_login_at', label: '最后登录', type: 'date' },
];
const SESSION_FIELDS = [
  { name: 'token', label: '令牌', type: 'text', required: true, len: 100 },
  { name: 'employee_no', label: '工号', type: 'text', len: 50 },
  { name: 'expires_at', label: '过期时间', type: 'date' },
];
const ROLE_FIELDS = [
  { name: 'code', label: '岗位代码', type: 'text', required: true, len: 30 },
  { name: 'name', label: '岗位名称', type: 'text', required: true, len: 50 },
  { name: 'description', label: '说明', type: 'memo' },
  { name: 'permissions', label: '模块权限', type: 'memo' },
];
const LOG_FIELDS = [
  { name: 'employee_no', label: '工号', type: 'text', len: 50 },
  { name: 'name', label: '姓名', type: 'text', len: 50 },
  { name: 'action', label: '动作', type: 'text', len: 80 },
  { name: 'target', label: '对象', type: 'text', len: 120 },
  { name: 'detail', label: '详情', type: 'memo' },
  { name: 'ip', label: 'IP', type: 'text', len: 50 },
  { name: 'happened_at', label: '时间', type: 'date' },
];

async function init() {
  const lines = [];
  lines.push(S.buildCreateTable(ACCOUNTS, ACCOUNT_FIELDS));
  lines.push(S.buildCreateTable(SESSIONS, SESSION_FIELDS));
  lines.push(S.buildCreateTable(ROLES, ROLE_FIELDS));
  lines.push(S.buildCreateTable(LOGS, LOG_FIELDS));
  const seedRoles = [
    { code: 'admin', name: '系统管理员', description: '全部权限：模块、账号、审批、数据维护', permissions: '*' },
    { code: 'manager', name: '尺寸主管', description: '审批、数据维护、报表', permissions: '' },
    { code: 'operator', name: '尺寸管理员', description: '录入、查询、领料、借用归还', permissions: '' },
    { code: 'viewer', name: '只读查看', description: '仅查询与统计', permissions: '' },
  ];
  const hash = bcrypt.hashSync('1', 10);
  const seedAccounts = [
    { employee_no: 'ADMIN', name: '系统管理员', role: 'admin', department: '管理部', password_hash: hash, must_change: true, status: 'active' },
    { employee_no: 'E001', name: '张伟', role: 'manager', department: '尺寸室', password_hash: hash, must_change: true, status: 'active' },
    { employee_no: 'E002', name: '李娜', role: 'operator', department: '尺寸室', password_hash: hash, must_change: true, status: 'active' },
    { employee_no: 'E003', name: '王强', role: 'viewer', department: '质量部', password_hash: hash, must_change: true, status: 'active' },
  ];
  const insertLine = (table, fields, row) => {
    const names = fields.filter((f) => row[f.name] !== undefined);
    return `INSERT INTO [${table}] (${names.map((f) => `[${f.name}]`).join(',')}, [created_at],[updated_at]) VALUES (` +
      names.map((f) => S.sqlValue(f, row[f.name])).join(',') + `, ${S.sqlValue({ type: 'date' }, S.now())}, ${S.sqlValue({ type: 'date' }, S.now())})`;
  };
  // 幂等插入：交给批处理脚本判重
  const guarded = (table, fields, row, keyField, key) => {
    const names = fields.filter((f) => row[f.name] !== undefined);
    const insert = `INSERT INTO [${table}] (${names.map((f) => `[${f.name}]`).join(',')}, [created_at],[updated_at]) VALUES (` +
      names.map((f) => S.sqlValue(f, row[f.name])).join(',') + `, ${S.sqlValue({ type: 'date' }, S.now())}, ${S.sqlValue({ type: 'date' }, S.now())})`;
    return `IDEMPOTENT@@@${table}@@@${keyField}@@@${key}@@@${insert}`;
  };
  for (const r of seedRoles) lines.push(guarded(ROLES, ROLE_FIELDS, r, 'code', r.code));
  for (const a of seedAccounts) lines.push(guarded(ACCOUNTS, ACCOUNT_FIELDS, a, 'employee_no', a.employee_no));
  const res = await D.runBatch(lines);
  const failed = (res.results || []).filter((r) => !r.ok && !/already exists|已经存在|duplicate/i.test(r.error || ''));
  if (!res.ok || failed.length) console.warn('[auth.init]', res.error || failed.map((f) => f.error + ' @ ' + f.sql).join(' | '));
}

function findAccount(employeeNo) {
  return D.runSql(`SELECT TOP 1 * FROM [${ACCOUNTS}] WHERE [employee_no]=${D.q(String(employeeNo).toUpperCase())}`)
    .then((r) => (r.ok && r.tables[0] ? r.tables[0][0] : null));
}

async function login(employeeNo, password, ip) {
  const acc = await findAccount(employeeNo);
  if (!acc) return { ok: false, error: '工号不存在' };
  if (acc.status !== 'active') return { ok: false, error: '账号已停用' };
  let matched = false;
  try { matched = bcrypt.compareSync(String(password || ''), acc.password_hash || ''); } catch (_) { /* ignore */ }
  if (!matched) return { ok: false, error: '密码错误' };
  const token = crypto.randomBytes(24).toString('hex');
  const expires = new Date(Date.now() + 12 * 3600 * 1000);
  await D.insert(SESSIONS, { token, employee_no: acc.employee_no, expires_at: expires });
  await D.update(ACCOUNTS, { last_login_at: S.now() }, `id=${acc.id}`);
  await audit(acc, 'login', '系统登录', `岗位：${acc.role}`, ip);
  return {
    ok: true, token,
    account: {
      id: acc.id, employee_no: acc.employee_no, name: acc.name,
      role: acc.role, department: acc.department, must_change: !!acc.must_change,
    },
  };
}

async function resolve(token) {
  if (!token) return null;
  const r = await D.runSql(
    `SELECT TOP 1 a.* FROM [${SESSIONS}] s INNER JOIN [${ACCOUNTS}] a ON s.[employee_no]=a.[employee_no] ` +
    `WHERE s.[token]=${D.q(token)} AND s.[expires_at]>${S.sqlValue({ type: 'date' }, new Date())}`
  );
  if (!r.ok || !r.tables[0] || !r.tables[0][0]) return null;
  const a = r.tables[0][0];
  return { id: a.id, employee_no: a.employee_no, name: a.name, role: a.role, department: a.department, must_change: !!a.must_change };
}

async function logout(token) {
  if (token) await D.remove(SESSIONS, `[token]=${D.q(token)}`);
}

async function changePassword(token, oldPw, newPw) {
  const acc = await resolve(token);
  if (!acc) return { ok: false, error: '会话已过期' };
  const full = await findAccount(acc.employee_no);
  if (!bcrypt.compareSync(String(oldPw || ''), full.password_hash || '')) return { ok: false, error: '原密码错误' };
  if (!newPw || String(newPw).length < 1) return { ok: false, error: '新密码不能为空' };
  await D.update(ACCOUNTS, { password_hash: bcrypt.hashSync(String(newPw), 10), must_change: false }, `id=${acc.id}`);
  await audit(acc, 'change_password', '修改密码', '', '');
  return { ok: true };
}

async function audit(acc, action, target, detail, ip) {
  try {
    await D.insert(LOGS, {
      employee_no: acc?.employee_no || '', name: acc?.name || '', action, target,
      detail: String(detail || '').slice(0, 4000), ip: ip || '', happened_at: S.now(),
    });
  } catch (_) { /* audit failure must not break business */ }
}

module.exports = {
  ACCOUNTS, SESSIONS, ROLES, LOGS, init, findAccount, login, resolve, logout,
  changePassword, audit, hashPassword: (p) => bcrypt.hashSync(String(p), 10),
};
