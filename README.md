# 尺寸管理系统 · 模块化可插拔框架

## 一、启动

```bash
cd E:/2026-11-13-21-25-13/dimension-ms
node server.js
```

浏览器打开 **http://localhost:8787/**

> 服务需要一直运行才能访问。关闭命令行窗口即停止。生产使用建议用 PM2 或 Windows 服务托管。

## 二、登录

| 工号 | 姓名 | 岗位 | 初始密码 |
|---|---|---|---|
| ADMIN | 系统管理员 | admin（全部权限） | 1 |
| E001 | 张伟 | manager（主管/审批） | 1 |
| E002 | 李娜 | operator（录入） | 1 |
| E003 | 王强 | viewer（只读） | 1 |

首次登录会强制修改密码。管理员可在「用户与岗位」模块新建工号、改岗位、停用账号。

**新增账号**：在「用户与岗位」里新增记录后，用下面的脚本设置密码：

```bash
node -e "const A=require('./core/auth'),D=require('./core/db');A.findAccount('E004').then(a=>D.update('sys_accounts',{password_hash:A.hashPassword('1'),must_change:true},'id='+a.id))"
```

## 三、技术架构

| 层 | 实现 |
|---|---|
| 网页 | 原生 HTML/CSS/JS 单页应用（`public/`） |
| 服务 | Node.js + Express（`server.js`） |
| 数据库 | Microsoft Access `data/dimension.accdb`，ASE OLEDB 12.0 驱动 |
| 数据桥 | PowerShell + ADO.NET（`bin/adb.ps1`、`bin/batch.ps1`），无需原生编译模块 |
| Excel | SheetJS（`xlsx`），全模块导入导出 |

所有业务数据存在 Access 的 `.accdb` 文件里，可直接用 Microsoft Access 打开查看、编辑、备份。

## 四、模块清单（19 个）

**你点名的 9 个**：入库、查询与领料、借用与归还、流程审批、用户与岗位、手持连接与使用、库存分析、统计、档案建立与修改。

**我补充的 10 个**：信息中心、尺寸检测记录、公差标准、量具台账、校准证书、供应商管理、报表看板（待配置）、操作审计日志、系统参数、Excel 数据交换。

每个模块的声明文件在 `modules/<模块id>/manifest.json`。

### 信息中心（菜单位置：最上方）

三个页签：

| 页签 | 内容 |
|---|---|
| 任务待办 | 待当前账号审批的任务，打开后可点「同意 / 不同意 / 拒绝」 |
| 已办任务 | 当前账号已处理过的任务，可查看审批记录清单 |
| 我发起的任务 | 当前账号提交的任务，跟踪状态 |

规则：

- 「拒绝」**必须填写理由**；「不同意」建议填写理由，两者均写入审批记录。
- 任务源有两个：`biz_inbox_task`（信息中心「发起任务」）和 `biz_approval`（「流程审批」模块的单据），两者在信息中心统一呈现。
- 多级审批：当前层级 < 所需层级时点「同意」流转至下一级，否则审批通过。
- 权限：管理员 / 主管可处理待办；操作员仅能处理指派给自己的任务；只读岗位看不到待办，也无审批权限。
- 所有审批动作写入 `biz_inbox_action`，并在详情中以时间线展示。
- 当前尚未限制「自审自批」，若需禁止请明确告知。

## 五、如何加入新模块（核心）

**只需新建一个文件夹 + 一个 manifest.json，重启服务即可**，核心代码零改动。

示例：新增「报废管理」模块

1. 新建目录 `modules/scrap/`
2. 写入 `manifest.json`：

```json
{
  "id": "scrap",
  "name": "报废管理",
  "group": "作业管理",
  "icon": "✕",
  "order": 5,
  "kind": "crud",
  "table": "biz_scrap",
  "description": "报废申请与审批记录",
  "fields": [
    { "name": "code", "label": "报废单号", "type": "text", "required": true, "len": 60 },
    { "name": "name", "label": "物品名称", "type": "text", "required": true, "len": 120 },
    { "name": "qty", "label": "数量", "type": "int" },
    { "name": "reason", "label": "报废原因", "type": "memo" },
    { "name": "status", "label": "状态", "type": "select",
      "options": [{"value":"草稿","label":"草稿"},{"value":"已完成","label":"已完成"}] }
  ],
  "seed": []
}
```

3. 重启 `node server.js`

框架会自动完成：
- 在 Access 建 `biz_scrap` 表
- 左侧菜单出现「报废管理」
- 生成列表、搜索、新增、编辑、详情、删除页面
- 生成 Excel 导出、模板下载、导入入口
- 按岗位控制访问权限

### 字段类型

| type | 说明 |
|---|---|
| `text` | 文本，配 `len` 指定长度 |
| `memo` | 长文本 |
| `int` | 整数 |
| `number` | 小数 |
| `money` | 金额 |
| `date` | 日期 |
| `bool` | 是/否 |
| `select` | 下拉，配 `options: [{value,label}]` |

### 字段选项

- `required: true` 必填
- `default` 默认值
- `hidden: true` 列表和表单不显示
- `readonly: true` 表单只读
- `sample` Excel 模板示例值

### 高级模块

- `kind: "custom"` + `views: [...]` → 显示"待配置"骨架页，适合你慢慢填充的流程/工具类模块
- `permissions: ["admin"]` → 限制可访问岗位
- `seed: [...]` + `seed_key: "code"` → 启动时幂等灌入演示数据
- `notice: "..."` → 模块页顶部提示

## 六、Excel 数据交换

每个 CRUD 模块页面都有三个按钮：

- **导出 Excel** → 下载当前表全部数据（中文表头）
- **导入模板** → 下载带表头和示例行的空白模板
- **导入 Excel** → 上传 .xlsx/.xls/.csv，逐行校验并反馈错误数

导出的文件也在 `data/excel/` 目录。

## 七、已实现的规则

- 工号 + bcrypt 密码登录，12 小时会话，首次登录强制改密
- 四级岗位权限：管理员 / 主管 / 操作员 / 只读，服务端强制
- 只读岗位看不到新增/编辑/删除按钮，直接调 API 也被 403 拦截
- 删除仅管理员可用
- 全操作写入审计日志（管理员可在「操作审计日志」查看）
- 种子数据幂等，重启不会重复灌入
- 信息中心三类任务视图、同意/不同意/拒绝（拒绝强制理由）、审批留痕与多级流转

## 八、待你后续配置的部分

框架已搭好，以下是**骨架状态**，等你给出具体规则我再实现：

- 流程审批：按金额/类型的审批人路由、撤回重提、审批后过账（信息中心的多级流转已可用）
- 手持设备：实际扫码指令协议、PDA 数据回传接口
- 报表看板：具体图表口径
- 库存分析：ABC 分类算法、周转率公式、预警阈值联动
- 统计：按日/周/月的自动汇总任务
- 档案修改：版本比对与变更留痕

## 九、数据文件

- 数据库：`data/dimension.accdb`（可用 Access 直接打开）
- Excel 交换目录：`data/excel/`
- 备份：直接复制 `.accdb` 文件即可

## 十、常见问题

**启动报端口占用**：`set PORT=8788 && node server.js`

**Access 驱动丢失**：重新以管理员运行 `AccessDatabaseEngine_X64.exe`

**中文乱码**：`bin/adb.ps1` 和 `bin/batch.ps1` 已强制 UTF-8 输出，勿删除相关行
