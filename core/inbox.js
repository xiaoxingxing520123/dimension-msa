'use strict';
/**
 * 信息中心：任务待办 / 已办任务 / 我发起的任务
 * 任务源：
 *   1) biz_inbox_task  —— 信息中心直接发起的任务
 *   2) biz_approval    —— 「流程审批」模块登记的审批单（兼容原有数据）
 * 审批动作统一写入 biz_inbox_action，形成可追溯的审批记录。
 */
const D = require('./db');
const S = require('./schema');
const A = require('./auth');

const TASK = 'biz_inbox_task';
const ACTION = 'biz_inbox_action';
const APPROVAL = 'biz_approval';

const TASK_FIELDS = [
  { name: 'code', label: '任务编号', type: 'text', required: true, len: 60 },
  { name: 'title', label: '任务标题', type: 'text', required: true, len: 160 },
  { name: 'doc_type', label: '任务类型', type: 'text', len: 40 },
  { name: 'source_module', label: '来源模块', type: 'text', len: 60 },
  { name: 'source_id', label: '来源记录号', type: 'int' },
  { name: 'applicant_no', label: '发起人工号', type: 'text', len: 50 },
  { name: 'applicant', label: '发起人', type: 'text', len: 50 },
  { name: 'assignee_no', label: '当前处理人工号', type: 'text', len: 50 },
  { name: 'assignee', label: '当前处理人', type: 'text', len: 50 },
  { name: 'current_level', label: '当前层级', type: 'int', default: 1 },
  { name: 'required_levels', label: '所需层级', type: 'int', default: 1 },
  { name: 'status', label: '状态', type: 'text', len: 20, default: '待审批' },
  { name: 'submit_at', label: '提交时间', type: 'date' },
  { name: 'finished_at', label: '处理完成时间', type: 'date' },
  { name: 'opinion', label: '最后意见', type: 'memo' },
  { name: 'last_actor', label: '最后处理人', type: 'text', len: 50 },
  { name: 'remark', label: '说明', type: 'memo' },
];

const ACTION_FIELDS = [
  { name: 'task_key', label: '任务标识', type: 'text', len: 120 },
  { name: 'source', label: '任务来源', type: 'text', len: 20 },
  { name: 'source_id', label: '来源记录号', type: 'int' },
  { name: 'task_code', label: '任务编号', type: 'text', len: 60 },
  { name: 'task_title', label: '任务标题', type: 'text', len: 160 },
  { name: 'actor_no', label: '处理人工号', type: 'text', len: 50 },
  { name: 'actor_name', label: '处理人', type: 'text', len: 50 },
  { name: 'decision', label: '决定', type: 'text', len: 20 },
  { name: 'reason', label: '理由/意见', type: 'memo' },
  { name: 'happened_at', label: '处理时间', type: 'date' },
];

async function init() {
  const lines = [
    S.buildCreateTable(TASK, TASK_FIELDS),
    S.buildCreateTable(ACTION, ACTION_FIELDS),
  ];
  const res = await D.runBatch(lines);
  const failed = (res.results || []).filter((r) => !r.ok && !/already exists|已经存在|duplicate/i.test(r.error || ''));
  if (!res.ok || failed.length) {
    console.warn('[inbox.init]', res.error || failed.map((f) => f.error + ' @ ' + f.sql).join(' | '));
  }
}

function norm(acc) {
  return {
    key: `task:${acc.id}`, source: 'task', id: acc.id,
    code: acc.code, title: acc.title, doc_type: acc.doc_type || '其他',
    applicant_no: acc.applicant_no || '', applicant: acc.applicant || '',
    assignee_no: acc.assignee_no || '', assignee: acc.assignee || '',
    status: acc.status || '待审批',
    level: Number(acc.current_level || 1), levels: Number(acc.required_levels || 1),
    submit_at: acc.submit_at || acc.created_at || '',
    decision_at: acc.finished_at || '',
    opinion: acc.opinion || '', remark: acc.remark || '',
    source_module: acc.source_module || '信息中心',
  };
}
function normApproval(r) {
  return {
    key: `approval:${r.id}`, source: 'approval', id: r.id,
    code: r.code, title: r.title, doc_type: r.doc_type || '其他',
    applicant_no: '', applicant: r.applicant || '',
    assignee_no: '', assignee: r.approver || '',
    status: r.decision || '待审批',
    level: Number(r.current_level || 1), levels: Number(r.required_levels || 1),
    submit_at: r.submit_date || r.created_at || '',
    decision_at: r.decision_date || '',
    opinion: r.opinion || '', remark: '',
    source_module: '流程审批',
  };
}

async function collect() {
  const [tasks, approvals, actions] = await Promise.all([
    D.select(TASK, { order: 'submit_at DESC', limit: 5000 }).catch(() => []),
    D.select(APPROVAL, { order: 'id DESC', limit: 5000 }).catch(() => []),
    D.select(ACTION, { order: 'id DESC', limit: 5000 }).catch(() => []),
  ]);
  return {
    list: [...tasks.map(norm), ...approvals.map(normApproval)].sort((a, b) => String(b.submit_at || '').localeCompare(String(a.submit_at || ''))),
    actions,
  };
}

const upper = (s) => String(s || '').toUpperCase();
function isMine(t, account) {
  return (t.applicant_no && upper(t.applicant_no) === upper(account.employee_no)) ||
    (t.applicant && t.applicant === account.name);
}
function isAssignee(t, account) {
  return (t.assignee_no && upper(t.assignee_no) === upper(account.employee_no)) ||
    (t.assignee && t.assignee === account.name);
}
function isManager(account) {
  return account.role === 'admin' || account.role === 'manager';
}
function canApprove(t, account) {
  if (account.role === 'viewer') return false;
  if (isManager(account)) return true;
  return isAssignee(t, account);
}

async function list(account, tab) {
  const { list: all, actions } = await collect();
  let rows = [];
  if (tab === 'todo') {
    rows = all.filter((t) => t.status === '待审批' && canApprove(t, account));
  } else if (tab === 'done') {
    rows = all.filter((t) => {
      if (t.status === '待审批') return false;
      const acted = actions.some((a) => a.task_key === t.key &&
        (upper(a.actor_no) === upper(account.employee_no) || a.actor_name === account.name));
      const legacy = t.source === 'approval' && t.assignee === account.name;
      return acted || legacy;
    });
  } else if (tab === 'mine') {
    rows = all.filter((t) => isMine(t, account));
  } else {
    return { ok: false, error: '未知的页签' };
  }
  return {
    ok: true, rows: rows.map((t) => ({ ...t, can_approve: canApprove(t, account) })),
    summary: {
      todo: all.filter((t) => t.status === '待审批' && canApprove(t, account)).length,
      mine: all.filter((t) => isMine(t, account)).length,
    },
  };
}

async function detail(account, source, id) {
  if (!['task', 'approval'].includes(source)) return { ok: false, error: '任务来源无效' };
  const table = source === 'task' ? TASK : APPROVAL;
  const rs = await D.select(table, { where: `id=${Number(id) || 0}` });
  if (!rs.length) return { ok: false, error: '任务不存在' };
  const task = source === 'task' ? norm(rs[0]) : normApproval(rs[0]);
  const actions = await D.select(ACTION, { where: `[task_key]=${D.q(task.key)}`, order: 'id ASC', limit: 200 }).catch(() => []);
  return { ok: true, task: { ...task, can_approve: canApprove(task, account) }, actions };
}

async function accounts() {
  const rs = await D.select(A.ACCOUNTS, { where: "[status]='active'", order: 'id ASC', limit: 200 }).catch(() => []);
  return rs.map((r) => ({ employee_no: r.employee_no, name: r.name, role: r.role, department: r.department }));
}

function makeCode() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  return `ZX-${day}-${String(d.getTime()).slice(-5)}`;
}

async function createTask(account, body, ip) {
  const title = String(body.title || '').trim();
  if (!title) return { ok: false, error: '任务标题不能为空' };
  const assigneeNo = String(body.assignee_no || '').trim().toUpperCase();
  let assignee = String(body.assignee || '').trim();
  if (assigneeNo && !assignee) {
    const rs = await D.select(A.ACCOUNTS, { where: `[employee_no]=${D.q(assigneeNo)}`, limit: 1 }).catch(() => []);
    assignee = rs[0]?.name || assigneeNo;
  }
  const code = makeCode();
  await D.insert(TASK, {
    code,
    title: title.slice(0, 160),
    doc_type: String(body.doc_type || '其他').slice(0, 40),
    source_module: '信息中心',
    source_id: 0,
    applicant_no: account.employee_no,
    applicant: account.name,
    assignee_no: assigneeNo,
    assignee,
    current_level: 1,
    required_levels: 1,
    status: '待审批',
    submit_at: S.now(),
    remark: String(body.remark || '').slice(0, 2000),
  });
  await A.audit(account, 'inbox_create', '信息中心发起任务', `${code} ${title}`, ip);
  return { ok: true, code, message: '任务已发起' };
}

async function decide(account, source, id, decision, reason, ip) {
  if (!['task', 'approval'].includes(source)) return { ok: false, error: '任务来源无效' };
  if (!['同意', '不同意', '拒绝'].includes(decision)) return { ok: false, error: '无效的审批决定' };
  const text = String(reason || '').trim();
  if (decision === '拒绝' && !text) return { ok: false, error: '拒绝必须填写理由' };

  const table = source === 'task' ? TASK : APPROVAL;
  const rs = await D.select(table, { where: `id=${Number(id) || 0}` });
  if (!rs.length) return { ok: false, error: '任务不存在' };
  const t = source === 'task' ? norm(rs[0]) : normApproval(rs[0]);
  if (t.status !== '待审批') return { ok: false, error: `该任务当前状态为「${t.status}」，不能重复审批` };
  if (!canApprove(t, account)) return { ok: false, error: '当前岗位无权审批该任务' };

  let nextLevel = t.level || 1;
  let status;
  if (decision === '同意') {
    const hasNext = nextLevel < t.levels;
    if (hasNext) nextLevel += 1;
    status = hasNext ? '待审批' : '通过';
  } else {
    status = decision;
  }
  const finished = status !== '待审批';
  const now = S.now();
  const opinion = text || (decision === '同意' ? '同意' : decision);

  if (source === 'task') {
    await D.update(TASK, {
      status,
      current_level: nextLevel,
      assignee: finished ? account.name : '',
      assignee_no: finished ? account.employee_no : '',
      finished_at: finished ? now : null,
      opinion,
      last_actor: account.name,
    }, `id=${Number(id)}`);
  } else {
    await D.update(APPROVAL, {
      decision: status,
      current_level: nextLevel,
      approver: finished ? account.name : '',
      decision_date: finished ? now : null,
      opinion,
    }, `id=${Number(id)}`);
  }

  await D.insert(ACTION, {
    task_key: t.key,
    source,
    source_id: Number(id),
    task_code: t.code || '',
    task_title: t.title || '',
    actor_no: account.employee_no,
    actor_name: account.name,
    decision,
    reason: text.slice(0, 2000),
    happened_at: now,
  });
  await A.audit(account, `inbox_${decision}`, '信息中心审批', `${t.code || ''} ${t.title || ''} ${text}`, ip);
  return { ok: true, status, level: nextLevel, message: decision === '同意' && !finished ? '已同意，流转至下一级' : `已${decision}` };
}

module.exports = { TASK, ACTION, APPROVAL, init, list, detail, accounts, createTask, decide, canApprove };
