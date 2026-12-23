/**
 * 客户端文案与初始化界面静态检查（离线）：
 * - ZH/EN 字典键集合一致；
 * - 代码中所有 t('key') / labelKey 均在字典中存在；
 * - 初始化表单具备密码输入、autocomplete=new-password、不写 localStorage、调用 setup 接口；
 * - 看板首次打开先检查 health.setup，required 时显示初始化向导。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(path.join(root, 'client.js'), 'utf8');
const zhBlock = source.slice(source.indexOf('const ZH = {'), source.indexOf('const EN = {'));
const enBlock = source.slice(source.indexOf('const EN = {'), source.indexOf('const DICTS'));
function keysOf(block) {
  return new Set([...block.matchAll(/^\s{6}([A-Za-z0-9_]+):/gm)].map((match) => match[1]));
}
const zh = keysOf(zhBlock);
const en = keysOf(enBlock);
assert.ok(zh.size > 100 && en.size > 100, '应能解析到完整字典');
assert.deepEqual([...zh].sort(), [...en].sort(), 'ZH/EN 字典键应一致');

const used = new Set([...source.matchAll(/\bt\('([A-Za-z0-9_]+)'/g)].map((match) => match[1]));
for (const match of source.matchAll(/labelKey: '([A-Za-z0-9_]+)'/g)) used.add(match[1]);
const missingZh = [...used].filter((key) => !zh.has(key)).sort();
const missingEn = [...used].filter((key) => !en.has(key)).sort();
assert.deepEqual(missingZh, [], `ZH 缺少：${missingZh.join(', ')}`);
assert.deepEqual(missingEn, [], `EN 缺少：${missingEn.join(', ')}`);

for (const key of ['setupTitle', 'setupUpdateTitle', 'setupSave', 'setupNoStore', 'setupOpen', 'setupConfiguredExternal']) {
  assert.ok(zh.has(key) && en.has(key), `应包含初始化文案 ${key}`);
}
for (const key of ['updateCheck', 'updateApply', 'updateUpToDate', 'updateAvailable', 'updateFailed', 'updateReasonNotUpdatable']) {
  assert.ok(zh.has(key) && en.has(key), `应包含在线升级文案 ${key}`);
}
for (const key of ['weekTimeTitle', 'weekTimeRange', 'weekTimeEmpty', 'weekTimeNoEntries', 'weekTimeEditableBadge', 'weekTimeHint', 'weekTimeError', 'weekTimePartial', 'weekTimeRefreshFailed', 'weekdayMon', 'weekdaySun', 'timeAddTitle', 'timeEditTitle', 'timeDeleteConfirm', 'save', 'cancel']) {
  assert.ok(zh.has(key) && en.has(key), `应包含本周工时文案 ${key}`);
}
for (const key of ['issueDetailTitle', 'issueOpenDetail', 'issueOpenExternal', 'issueDetailEdit', 'issueDetailNoDescription', 'issueDetailRelations', 'issueDetailChildren', 'issueDetailCustomFields']) {
  assert.ok(zh.has(key) && en.has(key), `应包含工单详情文案 ${key}`);
}

assert.match(source, /function IssueCreateDialog\(/, '应存在新建工单弹窗');
assert.match(source, /function IssueEditDialog\(/, '应存在编辑工单弹窗');
assert.match(source, /function CommentDialog\(/, '应存在评论弹窗');
assert.match(source, /function WikiEditorDialog\(/, '应存在 Wiki 编辑弹窗');
assert.match(source, /function RelationChecklistDialog\(/, '应存在关联/检查清单弹窗');
assert.match(source, /function AttachmentPicker\(/, '应存在附件上传组件');
assert.match(source, /function Modal\(/, '应存在写操作弹窗容器');
for (const action of ['issue_create', 'issue_update', 'issue_comment', 'time_entry_create', 'time_entry_update', 'time_entry_delete', 'wiki_update', 'relation_create', 'checklist_toggle']) {
  assert.ok(source.includes(`'${action}'`), `客户端应调用 Redmine 写 action ${action}`);
}
assert.match(source, /redmine-upload/, '附件上传应使用 Host 原始上传路由');
assert.match(source, /action: 'checklist_toggle'/, '检查清单应调用 checklist_toggle');
assert.match(source, /action: 'relation_create'/, '关联应调用 relation_create');
assert.match(source, /action: 'wiki_update'/, 'Wiki 应调用 wiki_update');
assert.ok(!/weekTimeReadOnly/.test(source), 'Redmine 工时应移除只读提示');
assert.match(source, /function SetupWizard\(/, '应存在初始化向导组件');
assert.match(source, /callHost\('setup'/, '初始化保存应调用 setup 路由');
assert.match(source, /type: field\.kind === 'secret' \? 'password'/, '密钥字段应使用密码输入框');
assert.match(source, /autoComplete: field\.kind === 'secret' \? 'new-password'/, '密钥字段应禁用自动填充旧值');
assert.match(source, /callHost\('health'\)/, '打开看板应先获取初始化状态');
assert.match(source, /setupStatus\.required === true \|\| setupOpen === true/, '未初始化时应显示初始化向导');
assert.match(source, /callHost\('update', \{ action: 'check' \}\)/, '检查更新应调用 Host update 路由');
assert.match(source, /callHost\('update', \{ action: 'apply', version: target \}\)/, '在线升级应调用 Host update 路由并提交目标版本');
assert.match(source, /function UpdateNotice\(/, '应存在在线升级提示组件');
assert.match(source, /function WeekTimeSection\(/, '应存在本周工时组件');
assert.match(source, /h\(WeekTimePanel, \{ t, tick: store\.tick, instance: 'all'/, 'Redmine 面板应内嵌本周工时面板');
assert.match(source, /weekTimeEditableBadge/, '本周工时应标识可写');
assert.match(source, /function TimeEntryEditor\(/, '应存在工时编辑弹窗');
assert.match(source, /action: editing \? 'time_entry_update' : 'time_entry_create'/, '工时应支持登记/编辑');
assert.match(source, /function WeekTimePanel\(/, '应存在独立取数的本周工时面板');
assert.match(source, /callHost\('redmine', \{ action: 'weekly_time', instance \}\)/, '周工时面板应通过 redmine 路由独立取数');
assert.match(source, /function IssueDetailDialog\(/, '应存在工单详情弹窗');
assert.match(source, /if \(writeDialog\.type === 'detail'\)/, '应渲染工单详情弹窗分支');
assert.match(source, /action: 'issue', issue_id: item\.id, full: true, instance: item\.instance/, '工单详情应读取 full 数据');
assert.match(source, /onOpen: \(it\) => openIssueDialog\('detail', it\)/, 'Redmine 问题编号应打开站内详情');
assert.ok(!source.includes("h(Link, { href: item.web_url || item.url }, '#' + item.id)"), 'Redmine 问题编号不应再打开外部链接');
assert.ok(source.includes("onEdit: (issue) => setWriteDialog({ type: 'edit', item: issue })"), '详情中应支持直接进入编辑');
assert.match(source, /onIssueOpen: \(entry\) => \{/, '本周工时问题编号应进入站内详情');
assert.match(source, /event\.issueId !== undefined && event\.issueId !== null/, 'Redmine 新动态通知应进入站内详情');
assert.match(source, /function IssueCard\(/, '应存在 Redmine 问题卡片组件');
const setupCall = source.slice(source.indexOf('function SetupWizard'), source.indexOf('function Panel'));
assert.ok(!/localStorage|writeStorage|SETTINGS_KEY|SEEN_KEY|EVENTS_KEY/.test(setupCall), '初始化表单不得写浏览器 localStorage');
assert.ok(!/console\.(log|warn|error)/.test(setupCall), '初始化表单不应打印凭据');

console.log(`  ✔ ZH/EN 字典各 ${zh.size} 项，t() 引用 ${used.size} 项，无缺失`);
console.log('  ✔ 初始化向导：密码框/new-password/setup 路由/不写 localStorage/不打印日志');
console.log('\n结果：2 通过，0 失败');
