'use strict';
const $ = (s) => document.querySelector(s);
const state = { token: localStorage.getItem('dms_token') || '', account: null, meta: null, current: null, rows: [], inboxTab: 'todo', inboxTask: null, inboxAccounts: [], pendingDecision: '' };

async function api(url, opts = {}) {
  opts.headers = opts.headers || {};
  if (state.token) opts.headers.Authorization = 'Bearer ' + state.token;
  if (opts.body && !(opts.body instanceof FormData)) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.body);
  }
  const r = await fetch(url, opts);
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !url.includes('/auth/login')) {
    logoutLocal(); throw new Error('会话已过期，请重新登录');
  }
  if (!r.ok) throw new Error(data.error || `请求失败 ${r.status}`);
  return data;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let toastTimer;
function toast(msg, err) {
  const el = $('#toast'); el.textContent = msg; el.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}
function openModal(title, body, foot) {
  $('#modalTitle').textContent = title; $('#modalBody').innerHTML = body; $('#modalFoot').innerHTML = foot || '';
  $('#modal').classList.remove('hidden');
}
function closeModal() { $('#modal').classList.add('hidden'); }

/* ---------- 登录 ---------- */
function logoutLocal() { state.token = ''; state.account = null; localStorage.removeItem('dms_token'); $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); }
async function doLogin() {
  $('#loginErr').textContent = '';
  const btn = $('#loginBtn'); btn.disabled = true;
  try {
    const r = await api('/api/auth/login', { method: 'POST', body: { employee_no: $('#emp').value.trim(), password: $('#pw').value } });
    state.token = r.token; localStorage.setItem('dms_token', r.token); state.account = r.account;
    await boot();
    if (r.account.must_change) setTimeout(() => changePwModal(true), 300);
  } catch (e) { $('#loginErr').textContent = e.message; } finally { btn.disabled = false; }
}
function changePwModal(first) {
  openModal('修改密码', `<div class="notice">${first ? '首次登录，请先设置自己的密码（初始密码为 1）。' : '修改后请使用新密码登录。'}</div>
    <div class="form-item"><label>原密码</label><input class="input" id="oldPw" type="password"></div>
    <div class="form-item" style="margin-top:12px"><label>新密码</label><input class="input" id="newPw" type="password"></div>`,
    `<button class="btn" data-close>取消</button><button class="btn primary" id="savePw">确认修改</button>`);
  $('#savePw').onclick = async () => {
    try {
      await api('/api/auth/change-password', { method: 'POST', body: { old_password: $('#oldPw').value, new_password: $('#newPw').value } });
      state.account.must_change = false; closeModal(); toast('密码已修改');
    } catch (e) { toast(e.message, true); }
  };
}

/* ---------- 主界面 ---------- */
async function boot() {
  const me = await api('/api/auth/me'); state.account = me.account;
  state.meta = await api('/api/meta');
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  $('#roleTag').textContent = ({ admin: '系统管理员', manager: '尺寸主管', operator: '尺寸管理员', viewer: '只读查看' })[state.account.role] || state.account.role;
  $('#userTag').textContent = `${state.account.name}（${state.account.employee_no}）`;
  renderNav();
  const first = state.meta.groups.flatMap((g) => g.items)[0];
  if (first) openModule(first.id); else renderHome();
}
function renderNav() {
  const nav = $('#nav');
  nav.innerHTML = `<div class="nav-item active" data-home><span class="ico">◉</span>工作台</div>` +
    state.meta.groups.map((g) => `<div class="nav-group">${esc(g.name)}</div>` +
      g.items.map((m) => `<div class="nav-item" data-mod="${esc(m.id)}"><span class="ico">${m.icon || '▫'}</span>${esc(m.name)}${m.kind !== 'crud' && m.id !== 'inbox' ? '<span class="hint" style="margin-left:auto">' + esc(m.kind) + '</span>' : ''}</div>`).join('')).join('');
  nav.querySelectorAll('[data-home]').forEach((el) => el.onclick = () => { document.querySelectorAll('.nav-item').forEach((x) => x.classList.remove('active')); el.classList.add('active'); renderHome(); });
  nav.querySelectorAll('[data-mod]').forEach((el) => el.onclick = () => { document.querySelectorAll('.nav-item').forEach((x) => x.classList.remove('active')); el.classList.add('active'); openModule(el.dataset.mod); });
}
function renderHome() {
  state.current = null;
  $('#pageTitle').textContent = '工作台';
  $('#pageDesc').textContent = '模块化框架总览 · 所有模块由 modules/*/manifest.json 自动注册';
  const mods = state.meta.modules;
  $('#content').innerHTML = `<div class="stats">
      <div class="stat"><div class="label">已注册模块</div><div class="value">${mods.length}</div><div class="sub">modules/ 目录自动扫描</div></div>
      <div class="stat"><div class="label">数据表</div><div class="value">${mods.filter((m) => m.table).length}</div><div class="sub">Access .accdb 自动建表</div></div>
      <div class="stat"><div class="label">当前岗位</div><div class="value" style="font-size:17px;padding-top:8px">${esc(state.account.name)}</div><div class="sub">${esc(state.account.role)}</div></div>
    </div>
    <div class="card"><div class="card-head"><h3>模块清单</h3><span class="hint">点击左侧菜单进入 · 新模块放入 modules/ 即自动出现</span></div>
      <div class="card-body tight"><table><thead><tr><th>模块</th><th>标识</th><th>类型</th><th>数据表</th><th>说明</th></tr></thead><tbody>
      ${mods.map((m) => `<tr><td class="strong">${m.icon || '▫'} ${esc(m.name)}</td><td class="hint">${esc(m.id)}</td><td><span class="tag ${m.kind === 'crud' ? 'green' : ''}">${esc(m.kind)}</span></td><td class="hint">${esc(m.table || '—')}</td><td>${esc(m.description || '')}</td></tr>`).join('')}
      </tbody></table></div></div>
    <div class="notice">框架说明：每个模块一个文件夹 + manifest.json，声明表名、字段、权限即可。框架自动生成菜单、建表、增删改查接口、Excel 导入导出与页面。业务流程类模块可声明 views 自定义视图，后续由你逐步填充。</div>`;
}

async function openModule(id) {
  const m = state.meta.modules.find((x) => x.id === id);
  if (!m) return;
  state.current = m;
  $('#pageTitle').textContent = m.name;
  $('#pageDesc').textContent = m.description || m.id;
  if (m.id === 'inbox') return renderInbox(m);
  if (m.kind === 'custom' || !m.table) return renderCustom(m);
  await loadRows(m);
}
async function loadRows(m, q) {
  const url = `/api/modules/${encodeURIComponent(m.id)}${q ? '?q=' + encodeURIComponent(q) : ''}`;
  const r = await api(url); state.rows = r.rows;
  renderTable(m);
}
function renderTable(m) {
  const fields = m.fields.filter((f) => !f.hidden);
  const cols = fields.slice(0, 9);
  const rows = state.rows;
  const actions = m.writable ? `<button class="btn primary sm" id="btnAdd">＋ 新增</button>` : '';
  $('#content').innerHTML = `<div class="toolbar">${actions}
      <input class="input" id="search" placeholder="搜索…"><button class="btn" id="btnSearch">查询</button>
      <button class="btn" id="btnRefresh">刷新</button>
      <span style="flex:1"></span>
      <button class="btn" id="btnExport">导出 Excel</button><button class="btn" id="btnTemplate">导入模板</button>
      ${m.writable ? `<label class="btn" style="cursor:pointer">导入 Excel<input type="file" id="fileImport" accept=".xlsx,.xls,.csv" style="display:none"></label>` : ''}
    </div>
    ${m.notice ? `<div class="notice">${esc(m.notice)}</div>` : ''}
    <div class="card"><div class="card-head"><h3>${esc(m.name)}</h3><span class="hint">${rows.length} 条记录</span></div>
      <div class="card-body tight">${rows.length ? `<table><thead><tr>${cols.map((f) => `<th>${esc(f.label || f.name)}</th>`).join('')}<th>操作</th></tr></thead><tbody>
        ${rows.map((r) => `<tr>${cols.map((f) => `<td>${formatCell(f, r[f.name])}</td>`).join('')}<td style="white-space:nowrap">
          <button class="btn sm" data-view="${r.id}">详情</button>${m.writable ? `<button class="btn sm" data-edit="${r.id}">编辑</button>${state.account.role === 'admin' ? `<button class="btn sm danger" data-del="${r.id}">删除</button>` : ''}` : ''}</td></tr>`).join('')}
        </tbody></table>` : '<div class="empty">暂无数据，点击「新增」开始录入，或导入 Excel 模板</div>'}</div></div>`;
  $('#btnAdd')?.addEventListener('click', () => formModal(m, null));
  $('#btnSearch').onclick = () => loadRows(m, $('#search').value.trim());
  $('#search').onkeydown = (e) => { if (e.key === 'Enter') loadRows(m, $('#search').value.trim()); };
  $('#btnRefresh').onclick = () => loadRows(m);
  $('#btnExport').onclick = () => { window.location.href = `/api/modules/${m.id}/export?token=${state.token}`; };
  $('#btnTemplate').onclick = () => { window.location.href = `/api/modules/${m.id}/template?token=${state.token}`; };
  $('#fileImport')?.addEventListener('change', async (e) => {
    const fd = new FormData(); fd.append('file', e.target.files[0]);
    try { const r = await api(`/api/modules/${m.id}/import`, { method: 'POST', body: fd }); toast(`成功导入 ${r.imported} 行${r.errors.length ? '，' + r.errors.length + ' 行有误' : ''}`); await loadRows(m); }
    catch (err) { toast(err.message, true); }
  });
  document.querySelectorAll('[data-view]').forEach((b) => b.onclick = () => detailModal(m, state.rows.find((x) => x.id == b.dataset.view)));
  document.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => formModal(m, state.rows.find((x) => x.id == b.dataset.edit)));
  document.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('确认删除这条记录？')) return;
    try { await api(`/api/modules/${m.id}/${b.dataset.del}`, { method: 'DELETE' }); toast('已删除'); await loadRows(m); } catch (e) { toast(e.message, true); }
  });
}
function formatCell(f, v) {
  if (v === null || v === undefined || v === '') return '<span class="hint">—</span>';
  if (f.type === 'bool') return v ? '<span class="tag green">是</span>' : '<span class="tag gray">否</span>';
  if (f.type === 'date') return esc(String(v).replace('T', ' ').slice(0, 19));
  if (f.options) { const o = f.options.find((x) => String(x.value) === String(v)); return `<span class="tag ${v === 'completed' || v === 'approved' ? 'green' : ''}">${esc(o ? o.label : v)}</span>`; }
  return esc(String(v));
}
function fieldInput(f, val) {
  const v = val ?? f.default ?? '';
  const req = f.required ? '<span class="req">*</span>' : '';
  if (f.type === 'bool') return `<div class="form-item"><label>${esc(f.label)}${req}</label><select class="select" name="${f.name}"><option value="false" ${!v ? 'selected' : ''}>否</option><option value="true" ${v ? 'selected' : ''}>是</option></select></div>`;
  if (f.options || f.type === 'select') return `<div class="form-item"><label>${esc(f.label)}${req}</label><select class="select" name="${f.name}">${(f.options || []).map((o) => `<option value="${esc(o.value)}" ${String(v) === String(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>`;
  if (f.type === 'memo') return `<div class="form-item"><label>${esc(f.label)}${req}</label><textarea class="textarea" name="${f.name}" rows="3">${esc(v)}</textarea></div>`;
  const type = f.type === 'date' ? 'date' : ['int', 'number', 'money'].includes(f.type) ? 'number' : 'text';
  const dv = f.type === 'date' && v ? String(v).slice(0, 10) : v;
  return `<div class="form-item"><label>${esc(f.label)}${req}</label><input class="input" type="${type}" name="${f.name}" value="${esc(dv)}" ${f.readonly ? 'readonly' : ''}></div>`;
}
function formModal(m, row) {
  const fields = m.fields.filter((f) => f.name !== 'id' && !f.readonly && !['created_at', 'updated_at'].includes(f.name));
  openModal(`${row ? '编辑' : '新增'} · ${m.name}`, `<div class="grid-form">${fields.map((f) => fieldInput(f, row?.[f.name])).join('')}</div>`,
    `<button class="btn" data-close>取消</button><button class="btn primary" id="saveRec">保存</button>`);
  $('#saveRec').onclick = async () => {
    const data = {};
    fields.forEach((f) => {
      let v = document.querySelector(`[name="${f.name}"]`)?.value ?? '';
      if (f.type === 'bool') v = v === 'true';
      if (['int', 'number', 'money'].includes(f.type)) v = v === '' ? 0 : Number(v);
      data[f.name] = v;
    });
    try {
      if (row) await api(`/api/modules/${m.id}/${row.id}`, { method: 'PUT', body: data });
      else await api(`/api/modules/${m.id}`, { method: 'POST', body: data });
      closeModal(); toast('已保存'); await loadRows(m);
    } catch (e) { toast(e.message, true); }
  };
}
function detailModal(m, row) {
  if (!row) return;
  const fs = m.fields.filter((f) => f.name !== 'password_hash');
  openModal(`${m.name} · 详情`, `<div class="grid-form">${fs.map((f) => `<div class="form-item"><label>${esc(f.label || f.name)}</label><div>${formatCell(f, row[f.name])}</div></div>`).join('')}</div>`,
    `<button class="btn" data-close>关闭</button>`);
}
/* ---------- 信息中心 ---------- */
const INBOX_TABS = { todo: '任务待办', done: '已办任务', mine: '我发起的任务' };
const INBOX_TYPES = ['入库', '领料', '借用', '归还', '报废', '档案变更', '尺寸检测', '其他'];

function renderInbox(m) {
  $('#pageTitle').textContent = m.name;
  $('#pageDesc').textContent = m.description || '';
  $('#content').innerHTML = `
    <div class="notice">待办 = 待你审批的任务；已办 = 你处理过的任务；我发起的 = 你提交的任务。审批决定：同意 / 不同意 / 拒绝（拒绝必须填写理由，并留痕）。</div>
    <div class="tabs">
      <button class="tab active" data-tab="todo">任务待办 <span class="tab-badge" id="cntTodo">0</span></button>
      <button class="tab" data-tab="done">已办任务</button>
      <button class="tab" data-tab="mine">我发起的任务 <span class="tab-badge" id="cntMine">0</span></button>
    </div>
    <div class="toolbar">
      <button class="btn primary" id="btnNewTask">＋ 发起任务</button>
      <button class="btn" id="btnInboxRefresh">刷新</button>
      <span style="flex:1"></span><span class="hint" id="inboxHint"></span>
    </div>
    <div class="card"><div class="card-head"><h3 id="inboxTitle">任务待办</h3></div>
      <div class="card-body tight"><div id="inboxTable"></div></div></div>`;
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('[data-tab]').forEach((x) => x.classList.remove('active'));
      btn.classList.add('active'); state.inboxTab = btn.dataset.tab; loadInbox();
    };
  });
  $('#btnNewTask').onclick = newTaskModal;
  $('#btnInboxRefresh').onclick = loadInbox;
  loadInbox();
}

async function loadInbox() {
  try {
    const r = await api('/api/inbox/list?tab=' + state.inboxTab);
    $('#cntTodo').textContent = r.summary.todo;
    $('#cntMine').textContent = r.summary.mine;
    $('#inboxTitle').textContent = INBOX_TABS[state.inboxTab];
    $('#inboxHint').textContent = r.rows.length + ' 条记录';
    const rows = r.rows;
    $('#inboxTable').innerHTML = rows.length ? `<table><thead><tr>
      <th>任务编号</th><th>标题</th><th>类型</th><th>发起人</th><th>当前处理人</th><th>状态</th><th>提交时间</th><th>操作</th>
      </tr></thead><tbody>${rows.map((t) => `<tr>
        <td class="hint">${esc(t.code)}</td><td class="strong">${esc(t.title)}</td><td>${esc(t.doc_type)}</td>
        <td>${esc(t.applicant || '—')}</td><td>${esc(t.assignee || '未指派')}</td>
        <td><span class="tag ${t.status === '通过' ? 'green' : t.status === '拒绝' || t.status === '不同意' ? 'red' : 'orange'}">${esc(t.status)}</span></td>
        <td class="hint">${esc(String(t.submit_at).replace('T', ' ').slice(0, 16))}</td>
        <td style="white-space:nowrap"><button class="btn sm" data-open="${esc(t.key)}">${t.can_approve && t.status === '待审批' ? '打开审批' : '详情'}</button></td>
      </tr>`).join('')}</tbody></table>` : `<div class="empty">${state.inboxTab === 'todo' ? '暂无待办任务' : '暂无记录'}</div>`;
    document.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => openInboxDetail(b.dataset.open));
  } catch (e) { toast(e.message, true); }
}

async function openInboxDetail(key) {
  try {
    const [source, id] = String(key).split(':');
    const r = await api(`/api/inbox/detail?source=${encodeURIComponent(source)}&id=${encodeURIComponent(id)}`);
    if (!r.ok) throw new Error(r.error || '读取失败');
    const t = r.task;
    state.inboxTask = t;
    const fields = [
      ['任务编号', t.code], ['标题', t.title], ['类型', t.doc_type], ['来源模块', t.source_module],
      ['发起人', t.applicant], ['当前处理人', t.assignee || '未指派'],
      ['当前层级', `${t.level} / ${t.levels}`], ['状态', t.status],
      ['提交时间', t.submit_at], ['完成时间', t.decision_at || '—'],
    ];
    const info = `<div class="detail-grid">${fields.map(([k, v]) => `<div class="item"><label>${esc(k)}</label><div>${esc(String(v || '—'))}</div></div>`).join('')}</div>
      ${t.remark ? `<div class="section-title">任务说明</div><div class="notice">${esc(t.remark)}</div>` : ''}
      ${t.opinion ? `<div class="notice">最后意见：${esc(t.opinion)}</div>` : ''}`;
    const timeline = r.actions.length
      ? `<div class="timeline">${r.actions.map((a) => `<div class="timeline-item"><div class="meta">${esc(a.actor_name)}（${esc(a.actor_no)}） · ${esc(String(a.happened_at).slice(0, 16))}</div>
          <div class="body"><b>${esc(a.decision)}</b>${a.reason ? ' · ' + esc(a.reason) : ''}</div></div>`).join('')}</div>`
      : '<div class="hint">暂无审批记录</div>';
    const decideBar = t.status === '待审批' && t.can_approve
      ? `<div class="decide-bar">
          <button class="btn primary" data-decide="同意">同意</button>
          <button class="btn" data-decide="不同意">不同意</button>
          <button class="btn danger" data-decide="拒绝">拒绝</button>
        </div>
        <div id="reasonBox" class="reason-box hidden">
          <label id="reasonLabel"></label>
          <textarea id="decideReason" class="textarea" rows="3" placeholder="请填写理由"></textarea>
          <button class="btn primary sm" id="confirmDecide">确认提交</button>
          <button class="btn sm" id="cancelDecide">取消</button>
        </div>`
      : `<div class="notice">当前状态「${esc(t.status)}」，无需审批或无权审批。</div>`;
    openModal('任务详情 · ' + (t.code || ''), info + `<div class="section-title">审批记录</div>` + timeline + decideBar,
      `<button class="btn" data-close>关闭</button>`);
    document.querySelectorAll('[data-decide]').forEach((b) => b.onclick = () => {
      const d = b.dataset.decide;
      if (d === '同意') return submitDecision(d, '');
      state.pendingDecision = d;
      $('#reasonLabel').textContent = d === '拒绝' ? '拒绝理由（必填）' : '不同意理由（建议填写）';
      $('#reasonBox').classList.remove('hidden');
      $('#decideReason').value = '';
      $('#decideReason').focus();
    });
    $('#cancelDecide')?.addEventListener('click', () => $('#reasonBox').classList.add('hidden'));
    $('#confirmDecide')?.addEventListener('click', () => submitDecision(state.pendingDecision, $('#decideReason').value));
  } catch (e) { toast(e.message, true); }
}

async function submitDecision(decision, reason) {
  const t = state.inboxTask;
  if (!t) return;
  if (decision === '拒绝' && !String(reason || '').trim()) return toast('拒绝必须填写理由', true);
  try {
    const r = await api('/api/inbox/decide', {
      method: 'POST',
      body: { source: t.source, id: t.id, decision, reason: String(reason || '').trim() },
    });
    if (!r.ok) throw new Error(r.error || '操作失败');
    closeModal(); toast(r.message || '已提交');
    await loadInbox();
  } catch (e) { toast(e.message, true); }
}

async function newTaskModal() {
  if (!state.inboxAccounts.length) {
    try { const r = await api('/api/inbox/accounts'); state.inboxAccounts = r.rows; } catch (e) { return toast(e.message, true); }
  }
  openModal('发起任务', `<div class="grid-form">
      <div class="form-item"><label>任务标题<span class="req">*</span></label><input class="input" id="taskTitle" placeholder="如：申请领用外径千分尺"></div>
      <div class="form-item"><label>任务类型</label><select class="select" id="taskType">${INBOX_TYPES.map((x) => `<option value="${x}">${x}</option>`).join('')}</select></div>
      <div class="form-item"><label>指派给（工号）</label><select class="select" id="taskAssignee"><option value="">不指派（主管可处理）</option>${state.inboxAccounts.map((a) => `<option value="${esc(a.employee_no)}">${esc(a.name)}（${esc(a.employee_no)} · ${esc(a.role)}）</option>`).join('')}</select></div>
      <div class="form-item"><label>说明</label><textarea class="textarea" id="taskRemark" rows="3"></textarea></div>
    </div>`, `<button class="btn" data-close>取消</button><button class="btn primary" id="saveTask">发起任务</button>`);
  $('#saveTask').onclick = async () => {
    try {
      const r = await api('/api/inbox/task', {
        method: 'POST',
        body: {
          title: $('#taskTitle').value, doc_type: $('#taskType').value,
          assignee_no: $('#taskAssignee').value, remark: $('#taskRemark').value,
        },
      });
      if (!r.ok) throw new Error(r.error || '发起失败');
      closeModal(); toast(`已发起：${r.code}`);
      state.inboxTab = 'mine';
      document.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('active', x.dataset.tab === 'mine'));
      await loadInbox();
    } catch (e) { toast(e.message, true); }
  };
}

function renderCustom(m) {
  const views = m.views || [];
  $('#content').innerHTML = `<div class="notice warn">模块「${esc(m.name)}」是流程/工具类模块骨架，尚未配置数据表。你可以逐步在 <code>modules/${esc(m.dir || m.id)}/manifest.json</code> 中声明 table 与 fields，框架会自动生成完整功能；或在 views 中声明自定义视图。</div>
    ${views.length ? `<div class="card"><div class="card-head"><h3>已声明视图</h3></div><div class="card-body tight"><table><thead><tr><th>视图</th><th>说明</th><th>状态</th></tr></thead><tbody>${views.map((v) => `<tr><td class="strong">${esc(v.name)}</td><td>${esc(v.description || '')}</td><td><span class="tag orange">待配置</span></td></tr>`).join('')}</tbody></table></div></div>` : ''}
    <div class="card"><div class="card-head"><h3>扩展说明</h3></div><div class="card-body"><div class="placeholder">
      1. 打开 <code>modules/${esc(m.dir || m.id)}/manifest.json</code><br>
      2. 增加 <code>"table": "模块表名"</code> 与 <code>"fields": [...]</code><br>
      3. 重启服务，框架自动建表并生成菜单、列表、表单、Excel 导入导出<br>
      4. 复杂流程可在 <code>modules/${esc(m.dir || m.id)}/</code> 下增加自定义 api.js / view.js
    </div></div></div>`;
}

/* ---------- 事件绑定 ---------- */
$('#loginBtn').onclick = doLogin;
$('#emp').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
$('#pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
$('#logoutBtn').onclick = async () => { try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {} logoutLocal(); };
$('#btnChangePw').onclick = () => changePwModal(false);
$('#modalClose').onclick = closeModal;
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); if (e.target.hasAttribute('data-close')) closeModal(); });

(async () => {
  if (state.token) { try { await boot(); } catch (e) { logoutLocal(); } }
})();
