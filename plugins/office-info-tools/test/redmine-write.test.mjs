#!/usr/bin/env node
/**
 * Redmine 写入能力自测 —— 使用本机 mock HTTP 服务，不访问真实 Redmine。
 *
 * 运行：node test/redmine-write.test.mjs
 *
 * 覆盖：write_options、issue_create、issue_update（冲突/清空字段）、issue_comment、
 * issue(full)、time_entry_create/update/delete、attachment_upload、wiki_update、
 * relation_create、checklist_toggle（多端点回退）。
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createRedmineTools } from '../src/tools/redmine.js';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    const result = await fn();
    passed += 1;
    console.log(`  ✔ ${name}${result ? ` — ${result}` : ''}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`  ✘ ${name}\n    ${error?.stack ?? error}`);
  }
}

const requests = [];
const state = {
  issueUpdatedOn: '2026-12-22T10:00:00Z',
  checklistDone: false,
  wikiText: '旧正文',
  wikiVersion: 2,
};

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

function send(res, status, body) {
  res.statusCode = status;
  if (body === undefined) { res.end(); return; }
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const raw = await readBody(req);
  const url = new URL(req.url, 'http://mock.local');
  const path = url.pathname;
  const method = req.method;
  let jsonBody;
  if (raw.length > 0 && String(req.headers['content-type'] ?? '').includes('application/json')) {
    try { jsonBody = JSON.parse(raw.toString('utf8')); } catch { jsonBody = undefined; }
  }
  requests.push({ method, path, query: Object.fromEntries(url.searchParams), raw, json: jsonBody });

  if (method === 'GET' && path === '/redmine/users/current.json') {
    return send(res, 200, { user: { id: 7, login: 'alice', firstname: 'Alice', lastname: 'A', admin: true } });
  }
  if (method === 'GET' && path === '/redmine/projects.json') {
    return send(res, 200, {
      projects: [
        { id: 1, name: 'Demo 项目', identifier: 'demo' },
        { id: 2, name: 'Other', identifier: 'other' },
      ],
      total_count: 2, offset: 0, limit: 100,
    });
  }
  if (method === 'GET' && path === '/redmine/issue_statuses.json') {
    return send(res, 200, { issue_statuses: [{ id: 1, name: 'New', is_closed: false }, { id: 2, name: 'In Progress', is_closed: false }] });
  }
  if (method === 'GET' && path === '/redmine/enumerations/issue_priorities.json') {
    return send(res, 200, { issue_priorities: [{ id: 4, name: 'Normal' }, { id: 5, name: 'High' }] });
  }
  if (method === 'GET' && path === '/redmine/enumerations/time_entry_activities.json') {
    return send(res, 200, { time_entry_activities: [{ id: 17, name: '测试用例执行' }, { id: 9, name: '开发' }] });
  }
  if (method === 'GET' && path === '/redmine/trackers.json') {
    return send(res, 200, { trackers: [{ id: 5, name: 'Test' }, { id: 1, name: 'Bug' }] });
  }
  if (method === 'GET' && path === '/redmine/projects/1.json') {
    return send(res, 200, {
      project: {
        id: 1, name: 'Demo 项目', identifier: 'demo',
        trackers: [{ id: 5, name: 'Test' }, { id: 1, name: 'Bug' }],
        issue_categories: [{ id: 7, name: '分类 A' }],
        issue_custom_fields: [{ id: 37, name: '严重级别', multiple: false }],
      },
    });
  }
  if (method === 'GET' && path === '/redmine/projects/1/versions.json') {
    return send(res, 200, { versions: [{ id: 12, name: '1.0', status: 'open' }] });
  }
  if (method === 'GET' && path === '/redmine/projects/1/memberships.json') {
    return send(res, 200, {
      memberships: [
        { user: { id: 7, name: 'Alice' } },
        { group: { id: 8, name: 'QA' } },
      ],
      total_count: 2, offset: 0, limit: 100,
    });
  }
  if (method === 'POST' && path === '/redmine/issues.json') {
    const issue = jsonBody?.issue ?? {};
    return send(res, 201, {
      issue: {
        id: 200, subject: issue.subject, project: { id: 1, name: 'Demo 项目' },
        tracker: { id: 5, name: 'Test' }, status: { id: 1, name: 'New' },
        priority: { id: 4, name: 'Normal' }, updated_on: '2026-12-22T11:00:00Z',
      },
    });
  }
  if (method === 'GET' && path === '/redmine/issues/100.json') {
    const include = url.searchParams.get('include') ?? '';
    const issue = {
      id: 100, project: { id: 1, name: 'Demo 项目' }, tracker: { id: 5, name: 'Test' },
      status: { id: 2, name: 'In Progress', is_closed: false },
      priority: { id: 4, name: 'Normal' }, author: { id: 7, name: 'Alice' },
      assigned_to: { id: 9, name: 'Bob' }, fixed_version: { id: 12, name: '1.0' },
      subject: '原有标题', description: '原描述',
      done_ratio: 40, estimated_hours: 3, start_date: '2026-12-20', due_date: '2026-12-25',
      is_private: false, updated_on: state.issueUpdatedOn,
      created_on: '2026-12-20T08:00:00Z', closed_on: null,
      custom_fields: [{ id: 37, name: '严重级别', value: '高', multiple: false }],
      attachments: [{ id: 1, filename: 'a.log', filesize: 10, content_type: 'text/plain', created_on: '2026-12-21T08:00:00Z', author: { name: 'Alice' } }],
      relations: [{ id: 2, issue_id: 100, issue_to_id: 101, relation_type: 'relates' }],
      children: [{ id: 102, subject: '子任务', tracker: { name: 'Test' }, status: { name: 'New' } }],
      allowed_statuses: [{ id: 2, name: 'In Progress' }, { id: 3, name: 'Resolved' }],
      journals: [{ id: 5, user: { name: 'Alice' }, created_on: '2026-12-21T09:00:00Z', notes: '一条评论' }],
    };
    if (include.includes('journals')) issue.journals = issue.journals;
    return send(res, 200, { issue });
  }
  if (method === 'GET' && path === '/redmine/issues/100/checklists.json') {
    return send(res, 200, { checklists: [{ id: 1, subject: '检查项 A', is_done: state.checklistDone, position: 0, is_section: false }], total_count: 1 });
  }
  if (method === 'PUT' && path === '/redmine/issues/100.json') {
    if (typeof jsonBody?.issue?.subject === 'string' || jsonBody?.issue?.description !== undefined) {
      state.issueUpdatedOn = '2026-12-22T12:00:00Z';
    }
    return send(res, 204);
  }
  if (method === 'POST' && path === '/redmine/time_entries.json') {
    const entry = jsonBody?.time_entry ?? {};
    return send(res, 201, {
      time_entry: {
        id: 501, issue: entry.issue_id ? { id: entry.issue_id } : undefined,
        project: { id: entry.project_id ?? 1, name: 'Demo 项目' },
        activity: { id: entry.activity_id, name: '测试用例执行' }, hours: entry.hours,
        comments: entry.comments ?? '', spent_on: entry.spent_on,
      },
    });
  }
  if (method === 'PUT' && path === '/redmine/time_entries/501.json') return send(res, 204);
  if (method === 'DELETE' && path === '/redmine/time_entries/501.json') return send(res, 204);
  if (method === 'POST' && path === '/redmine/uploads.json') {
    return send(res, 201, { upload: { token: 'tok-abc123' } });
  }
  if (method === 'PUT' && path === '/redmine/projects/demo/wiki/Home.json') {
    const page = jsonBody?.wiki_page ?? {};
    state.wikiText = page.text ?? state.wikiText;
    state.wikiVersion = (state.wikiVersion ?? 0) + 1;
    return send(res, 204);
  }
  if (method === 'PUT' && path === '/redmine/projects/demo/wiki/Conflict.json') {
    return send(res, 409, { errors: ['conflict'] });
  }
  if (method === 'GET' && path === '/redmine/projects/demo/wiki/Home.json') {
    return send(res, 200, { wiki_page: { title: 'Home', version: state.wikiVersion, text: state.wikiText } });
  }
  if (method === 'POST' && path === '/redmine/issues/100/relations.json') {
    const relation = jsonBody?.relation ?? {};
    return send(res, 201, { relation: { id: 9, issue_id: 100, issue_to_id: relation.issue_to_id, relation_type: relation.relation_type } });
  }
  if (method === 'PUT' && path === '/redmine/checklists/1.json') return send(res, 404, { errors: ['not found'] });
  if (method === 'PUT' && path === '/redmine/checklists/done/1') {
    state.checklistDone = url.searchParams.get('is_done') === 'true' || raw.toString('utf8').includes('is_done=true');
    return send(res, 204);
  }
  if (method === 'PUT' && path === '/redmine/checklists/1/done') {
    state.checklistDone = raw.toString('utf8').includes('is_done=true');
    return send(res, 204);
  }
  return send(res, 404, { error: `unexpected ${method} ${path}` });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}/redmine`;
const [tool] = createRedmineTools({ baseUrl, apiKey: 'test-key' });
const ctx = { signal: AbortSignal.timeout(20_000), callId: 'redmine-write-test' };

console.log('\n== 选项与只读校验 ==');
await test('write_options：返回全局选项与项目元数据', async () => {
  const result = await tool.execute({ action: 'write_options', project_id: '1' }, ctx);
  assert.equal(result.action, 'write_options');
  assert.deepEqual(result.meta.projects.map((p) => p.id), [1, 2]);
  assert.equal(result.meta.activities[0].id, 17);
  assert.equal(result.meta.project.trackers[0].id, 5);
  assert.equal(result.meta.project.categories[0].name, '分类 A');
  assert.equal(result.meta.project.versions[0].id, 12);
  assert.deepEqual(result.meta.project.members.map((m) => m.type), ['user', 'group']);
  assert.equal(result.meta.project.custom_fields[0].id, 37);
  assert.ok(requests.some((r) => r.path === '/redmine/projects/1/memberships.json'));
  return `${result.meta.projects.length} projects`;
});

await test('issue(full=true)：返回编辑所需字段、检查项与完整描述', async () => {
  const result = await tool.execute({ action: 'issue', issue_id: 100, full: true }, ctx);
  const item = result.items[0];
  assert.equal(item.issue_id, undefined);
  assert.equal(item.id, 100);
  assert.equal(item.assigned_to_id, 9);
  assert.equal(item.status_id, 2);
  assert.equal(item.category_id, undefined);
  assert.equal(item.parent_id, undefined);
  assert.equal(item.description_full, '原描述');
  assert.equal(item.relations.length, 1);
  assert.equal(item.checklists[0].id, 1);
  assert.equal(item.allowed_statuses.length, 2);
  assert.equal(item.custom_fields[0].value, '高');
  return `#${item.id}`;
});

await test('issue_create：创建子任务并带自定义字段/附件 token', async () => {
  const result = await tool.execute({
    action: 'issue_create', project_id: '1', subject: '新建子任务', parent_issue_id: 100,
    tracker_id: 5, priority_id: 4, status_id: 1, assigned_to_id: 'me',
    description: '描述', start_date: '2026-12-23', due_date: '2026-12-24', estimated_hours: 2,
    done_ratio: 0, custom_fields: [{ id: 37, value: '高' }],
    uploads: [{ token: 'tok-abc123', filename: 'a.log' }],
  }, ctx);
  assert.equal(result.action, 'issue_create');
  assert.equal(result.items[0].id, 200);
  const created = requests.filter((r) => r.method === 'POST' && r.path === '/redmine/issues.json').at(-1);
  assert.equal(created.json.issue.project_id, 1);
  assert.equal(created.json.issue.parent_issue_id, 100);
  assert.equal(created.json.issue.assigned_to_id, 7, 'me 应解析为当前用户 id');
  assert.equal(created.json.issue.done_ratio, 0);
  assert.equal(created.json.issue.custom_fields[0].id, 37);
  assert.equal(created.json.issue.uploads[0].token, 'tok-abc123');
  return `#${result.items[0].id}`;
});

await test('issue_update：冲突检测、字段清空与乐观锁', async () => {
  const before = requests.length;
  await assert.rejects(
    () => tool.execute({ action: 'issue_update', issue_id: 100, subject: '冲突', expected_updated_on: '2026-12-22T09:00:00Z' }, ctx),
    /已被其他人更新/,
  );
  assert.equal(requests.slice(before).filter((r) => r.method === 'PUT' && r.path === '/redmine/issues/100.json').length, 0, '冲突时不应发出 PUT');
  const result = await tool.execute({
    action: 'issue_update', issue_id: 100, subject: '新标题',
    assigned_to_id: '0', fixed_version_id: '', start_date: '', estimated_hours: '', done_ratio: 0,
    expected_updated_on: state.issueUpdatedOn,
  }, ctx);
  assert.equal(result.action, 'issue_update');
  assert.match(result.summary, /已更新工单 #100/);
  const put = requests.filter((r) => r.method === 'PUT' && r.path === '/redmine/issues/100.json').at(-1);
  assert.equal(put.json.issue.subject, '新标题');
  assert.equal(put.json.issue.assigned_to_id, '');
  assert.equal(put.json.issue.fixed_version_id, '');
  assert.equal(put.json.issue.start_date, '');
  assert.equal(put.json.issue.estimated_hours, '');
  assert.equal(put.json.issue.done_ratio, 0);
  return 'conflict + patch ok';
});

await test('issue_update：无变更与空标题被拒绝', async () => {
  await assert.rejects(() => tool.execute({ action: 'issue_update', issue_id: 100 }, ctx), /没有需要保存的变更/);
  await assert.rejects(() => tool.execute({ action: 'issue_update', issue_id: 100, subject: '   ' }, ctx), /subject 不能为空/);
});

await test('issue_comment：评论与附件，空评论被拒绝', async () => {
  await assert.rejects(() => tool.execute({ action: 'issue_comment', issue_id: 100 }, ctx), /notes 或 uploads/);
  const result = await tool.execute({
    action: 'issue_comment', issue_id: 100, notes: '评论内容', private_notes: true,
    uploads: [{ token: 'tok-abc123', filename: 'a.log' }],
  }, ctx);
  assert.equal(result.action, 'issue_comment');
  const put = requests.filter((r) => r.method === 'PUT' && r.path === '/redmine/issues/100.json').at(-1);
  assert.equal(put.json.issue.notes, '评论内容');
  assert.equal(put.json.issue.private_notes, true);
  assert.equal(put.json.issue.uploads[0].filename, 'a.log');
  return result.summary;
});

await test('time_entry_create：1:30 解析、默认日期、issue_id', async () => {
  const result = await tool.execute({
    action: 'time_entry_create', issue_id: 100, hours: '1:30', activity_id: 17, comments: '调试',
  }, ctx);
  assert.equal(result.action, 'time_entry_create');
  assert.equal(result.items[0].hours, 1.5);
  const post = requests.filter((r) => r.method === 'POST' && r.path === '/redmine/time_entries.json').at(-1);
  assert.equal(post.json.time_entry.issue_id, 100);
  assert.equal(post.json.time_entry.hours, 1.5);
  assert.equal(post.json.time_entry.activity_id, 17);
  assert.match(post.json.time_entry.spent_on, /^\d{4}-\d{2}-\d{2}$/);
  return result.summary;
});

await test('time_entry_create：project_id 路径与校验', async () => {
  await tool.execute({ action: 'time_entry_create', project_id: 1, hours: '2 h', activity_id: 17, spent_on: '2026-12-23' }, ctx);
  const post = requests.filter((r) => r.method === 'POST' && r.path === '/redmine/time_entries.json').at(-1);
  assert.equal(post.json.time_entry.project_id, 1);
  assert.equal(post.json.time_entry.hours, 2);
  await assert.rejects(() => tool.execute({ action: 'time_entry_create', hours: '2', activity_id: 17 }, ctx), /需要 issue_id 或 project_id/);
  await assert.rejects(() => tool.execute({ action: 'time_entry_create', issue_id: 100, hours: '0', activity_id: 17 }, ctx), /工时必须大于 0/);
  await assert.rejects(() => tool.execute({ action: 'time_entry_create', issue_id: 100, hours: '2' }, ctx), /activity_id/);
});

await test('time_entry_update 与 time_entry_delete', async () => {
  const update = await tool.execute({
    action: 'time_entry_update', time_entry_id: 501, issue_id: 100, project_id: 1,
    hours: '2.5', activity_id: 9, spent_on: '2026-12-24', comments: '改备注',
  }, ctx);
  assert.equal(update.items[0].hours, 2.5);
  const put = requests.filter((r) => r.method === 'PUT' && r.path === '/redmine/time_entries/501.json').at(-1);
  assert.equal(put.json.time_entry.hours, 2.5);
  assert.equal(put.json.time_entry.comments, '改备注');
  const del = await tool.execute({ action: 'time_entry_delete', time_entry_id: 501 }, ctx);
  assert.equal(del.action, 'time_entry_delete');
  assert.ok(requests.some((r) => r.method === 'DELETE' && r.path === '/redmine/time_entries/501.json'));
  return 'update + delete ok';
});

await test('attachment_upload：base64 上传（含文件名/二进制体）与 file_path', async () => {
  const result = await tool.execute({
    action: 'attachment_upload', filename: 'note.txt', content_base64: Buffer.from('hello').toString('base64'),
  }, ctx);
  assert.equal(result.items[0].token, 'tok-abc123');
  assert.equal(result.items[0].filename, 'note.txt');
  const upload = requests.filter((r) => r.method === 'POST' && r.path === '/redmine/uploads.json').at(-1);
  assert.equal(upload.query.filename, 'note.txt');
  assert.equal(upload.raw.toString('utf8'), 'hello');
  const dir = await mkdtemp(join(tmpdir(), 'redmine-upload-'));
  try {
    const file = join(dir, 'report.log');
    await writeFile(file, 'file-path-content');
    const byPath = await tool.execute({ action: 'attachment_upload', file_path: file }, ctx);
    assert.equal(byPath.items[0].filename, 'report.log');
    assert.match(byPath.items[0].content_type, /text\/plain/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  await assert.rejects(() => tool.execute({ action: 'attachment_upload' }, ctx), /content_base64 或 file_path/);
  return 'upload ok';
});

await test('wiki_update：编码路径、版本回读与 409 冲突', async () => {
  const result = await tool.execute({
    action: 'wiki_update', project: 'demo', wiki_page: 'Home', text: '新正文',
    comments: '更新说明', version: 2,
    uploads: [{ token: 'tok-abc123', filename: 'a.log' }],
  }, ctx);
  assert.equal(result.action, 'wiki_update');
  assert.equal(result.items[0].version, state.wikiVersion);
  const put = requests.filter((r) => r.method === 'PUT' && r.path === '/redmine/projects/demo/wiki/Home.json').at(-1);
  assert.equal(put.json.wiki_page.text, '新正文');
  assert.equal(put.json.wiki_page.version, 2);
  assert.equal(put.json.wiki_page.comments, '更新说明');
  assert.equal(put.json.wiki_page.uploads[0].token, 'tok-abc123');
  await assert.rejects(
    () => tool.execute({ action: 'wiki_update', project: 'demo', wiki_page: 'Conflict', text: 'x', version: 1 }, ctx),
    /已被其他人修改/,
  );
  return `v${result.items[0].version}`;
});

await test('relation_create：创建关联与类型/自关联校验', async () => {
  const result = await tool.execute({ action: 'relation_create', issue_id: 100, target_issue_id: 101 }, ctx);
  assert.equal(result.items[0].relation_type, 'relates');
  const post = requests.filter((r) => r.method === 'POST' && r.path === '/redmine/issues/100/relations.json').at(-1);
  assert.equal(post.json.relation.issue_to_id, 101);
  await assert.rejects(() => tool.execute({ action: 'relation_create', issue_id: 100, target_issue_id: 100 }, ctx), /不能关联工单自身/);
  await assert.rejects(() => tool.execute({ action: 'relation_create', issue_id: 100, target_issue_id: 101, relation_type: 'bad' }, ctx), /不支持的 relation_type/);
  return 'relation ok';
});

await test('checklist_toggle：首个端点 404 后回退并回读确认', async () => {
  const result = await tool.execute({ action: 'checklist_toggle', issue_id: 100, item_id: 1, done: true, subject: '检查项 A' }, ctx);
  assert.equal(result.action, 'checklist_toggle');
  assert.equal(state.checklistDone, true);
  assert.ok(requests.some((r) => r.method === 'PUT' && r.path === '/redmine/checklists/done/1'));
  return 'fallback ok';
});

await test('写 action 并发安全标记与调用类型', async () => {
  for (const action of ['write_options', 'issue_create', 'issue_update', 'issue_comment', 'time_entry_create', 'time_entry_update', 'time_entry_delete', 'wiki_update', 'attachment_upload', 'relation_create', 'checklist_toggle']) {
    assert.equal(tool.isConcurrencySafe({ action }), action === 'write_options', `${action} 并发安全标记`);
  }
  assert.equal(tool.presentCall({ action: 'time_entry_delete' }).kind, 'delete');
  assert.equal(tool.presentCall({ action: 'issue_create' }).kind, 'edit');
  assert.equal(tool.presentCall({ action: 'issue' }).kind, 'fetch');
  return 'metadata ok';
});

await new Promise((resolve) => server.close(resolve));
console.log(`\n结果：${passed} 通过，${failures.length} 失败`);
if (failures.length > 0) {
  for (const { name, error } of failures) console.error(`- ${name}: ${error?.stack ?? error}`);
  process.exitCode = 1;
}
