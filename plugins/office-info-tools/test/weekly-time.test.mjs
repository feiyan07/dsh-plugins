#!/usr/bin/env node
/**
 * 本周工时（只读）自测 —— 使用本地 mock Redmine，不访问真实平台。
 *
 * 覆盖：
 * - 按天汇总、合计、issue 标题补全与跳转链接
 * - 多实例聚合、部分实例失败
 * - 多页拉取与默认本周范围
 * - from/to 校验
 * - 全流程只发出 GET 请求
 *
 * 运行：node test/weekly-time.test.mjs
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRedmineTools } from '../src/tools/redmine.js';

const passed = [];
const failures = [];
async function test(name, fn) {
  try {
    const detail = await fn();
    passed.push(name);
    console.log(`  ✔ ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`  ✘ ${name}\n    ${error?.stack ?? error}`);
  }
}

const state = {
  entries: { one: [], two: [] },
  subjects: new Map(),
  failPaths: new Set(),
  failIssuePaths: new Set(),
  requests: [],
};

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  state.requests.push({
    method: req.method,
    path: url.pathname,
    query: Object.fromEntries(url.searchParams.entries()),
  });
  const send = (status, payload) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(payload));
  };
  if (req.method !== 'GET') {
    send(405, { error: 'method not allowed' });
    return;
  }
  if ([...state.failPaths].some((prefix) => url.pathname.startsWith(prefix))) {
    send(500, { error: 'mock failure' });
    return;
  }
  if (url.pathname.endsWith('/issues.json')) {
    if ([...state.failIssuePaths].some((prefix) => url.pathname.startsWith(prefix))) {
      send(500, { error: 'mock issue failure' });
      return;
    }
    const ids = String(url.searchParams.get('issue_id') ?? '')
      .split(',')
      .filter(Boolean)
      .map((id) => Number(id));
    const issues = ids.map((id) => ({ id, subject: state.subjects.get(id) ?? `Issue ${id}` }));
    send(200, { issues, total_count: issues.length });
    return;
  }
  if (url.pathname === '/one/time_entries.json' || url.pathname === '/two/time_entries.json') {
    const key = url.pathname.startsWith('/one/') ? 'one' : 'two';
    const all = state.entries[key];
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 100);
    const page = all.slice(offset, offset + limit);
    send(200, { time_entries: page, total_count: all.length });
    return;
  }
  send(404, { error: 'not found' });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const tool = createRedmineTools({
  instances: [
    { name: 'one', baseUrl: `${base}/one`, apiKey: 'test-key-one', default: true },
    { name: 'two', baseUrl: `${base}/two`, apiKey: 'test-key-two' },
  ],
})[0];
const ctx = { signal: AbortSignal.timeout(10_000), callId: 'weekly-time-test' };

/** 构造 Redmine API 形状的工时记录。 */
function apiEntry({ id, spent_on, hours, issue_id, project = 'DBackup', activity = '开发', comments = '' }) {
  return {
    id,
    project: { id: 10, name: project },
    ...(issue_id !== undefined ? { issue: { id: issue_id } } : {}),
    activity: { id: 1, name: activity },
    hours,
    comments,
    spent_on,
    created_on: `${spent_on}T09:00:00Z`,
    updated_on: `${spent_on}T09:00:00Z`,
  };
}

function reset(entries = { one: [], two: [] }, subjects = {}) {
  state.entries = entries;
  state.subjects = new Map(Object.entries(subjects).map(([id, subject]) => [Number(id), subject]));
  state.failPaths = new Set();
  state.failIssuePaths = new Set();
  state.requests = [];
}

const timeRequests = () => state.requests.filter((item) => item.path.endsWith('/time_entries.json'));
const issueRequests = () => state.requests.filter((item) => item.path.endsWith('/issues.json'));

try {
  await test('工具定义：包含只读 weekly_time action', async () => {
    const actions = tool.parameters.properties.action.enum;
    assert.ok(actions.includes('weekly_time'));
    assert.equal(tool.isConcurrencySafe({ action: 'weekly_time' }), true);
    return 'action enum + concurrency safe';
  });

  await test('按天汇总、issue 标题与链接、工时合计', async () => {
    reset({
      one: [
        apiEntry({ id: 1, spent_on: '2026-12-21', hours: 8, issue_id: 166602, activity: '测试用例执行', comments: '执行用例' }),
        apiEntry({ id: 2, spent_on: '2026-12-22', hours: 1.5, activity: '会议', comments: '周会' }),
        apiEntry({ id: 3, spent_on: '2026-12-22', hours: 0.5, issue_id: 166603, activity: '开发' }),
      ],
      two: [],
    }, { 166602: '回归测试执行', 166603: '修复登录问题' });
    const result = await tool.execute({
      action: 'weekly_time', from: '2026-12-21', to: '2026-12-27', instance: 'one',
    }, ctx);
    assert.equal(result.platform, 'redmine');
    assert.equal(result.action, 'weekly_time');
    assert.deepEqual(result.meta.range, { from: '2026-12-21', to: '2026-12-27' });
    assert.equal(result.meta.total_hours, 10);
    assert.equal(result.counts.entries, 3);
    assert.equal(result.counts.instances, 1);
    assert.equal(result.total, 3);
    const days = result.meta.days;
    assert.equal(days.length, 7);
    assert.equal(days[0].date, '2026-12-21');
    assert.equal(days[0].weekday, 1);
    assert.equal(days[0].total_hours, 8);
    assert.equal(days[0].count, 1);
    assert.equal(days[1].date, '2026-12-22');
    assert.equal(days[1].weekday, 2);
    assert.equal(days[1].total_hours, 2);
    assert.equal(days[1].count, 2);
    const withIssue = result.items.find((item) => item.issue_id === 166602);
    assert.equal(withIssue.issue_subject, '回归测试执行');
    assert.equal(withIssue.issue_url, `${base}/one/issues/166602`);
    assert.equal(withIssue.instance, 'one');
    assert.equal(result.summary.includes('合计 10.00 小时'), true);
    assert.equal(result.note, undefined);
    const queries = timeRequests();
    assert.equal(queries.length, 1);
    assert.equal(queries[0].query.user_id, 'me');
    assert.equal(queries[0].query.spent_on, '><2026-12-21|2026-12-27');
    assert.equal(queries[0].query.limit, '100');
    assert.equal(issueRequests().length, 1);
    assert.equal(issueRequests()[0].query.issue_id, '166602,166603');
    assert.equal(state.requests.every((item) => item.method === 'GET'), true);
    return `${result.summary}`;
  });

  await test('多实例聚合：instance=all 合并工时与 issue 标题', async () => {
    reset({
      one: [apiEntry({ id: 11, spent_on: '2026-12-21', hours: 4, issue_id: 1 })],
      two: [
        apiEntry({ id: 21, spent_on: '2026-12-21', hours: 2, issue_id: 2 }),
        apiEntry({ id: 22, spent_on: '2026-12-23', hours: 3, project: '内部' }),
      ],
    }, { 1: '主机问题', 2: '测试环境问题' });
    const result = await tool.execute({
      action: 'weekly_time', from: '2026-12-21', to: '2026-12-27', instance: 'all',
    }, ctx);
    assert.equal(result.meta.total_hours, 9);
    assert.equal(result.counts.entries, 3);
    assert.equal(result.counts.instances, 2);
    assert.deepEqual(result.meta.instances, ['one', 'two']);
    const day21 = result.meta.days.find((day) => day.date === '2026-12-21');
    assert.equal(day21.count, 2);
    assert.equal(day21.total_hours, 6);
    assert.equal(result.items.find((item) => item.id === 22).instance, 'two');
    assert.equal(result.items.find((item) => item.id === 21).issue_subject, '测试环境问题');
    assert.equal(timeRequests().length, 2);
    return `instances=${result.meta.instances.join('+')}`;
  });

  await test('部分实例失败：保留成功实例并在 note/meta 中说明', async () => {
    reset({
      one: [apiEntry({ id: 31, spent_on: '2026-12-22', hours: 5, issue_id: 7 })],
      two: [apiEntry({ id: 32, spent_on: '2026-12-22', hours: 2 })],
    }, { 7: 'mock 标题' });
    state.failPaths.add('/two/');
    const result = await tool.execute({
      action: 'weekly_time', from: '2026-12-21', to: '2026-12-27', instance: 'all',
    }, ctx);
    assert.equal(result.meta.total_hours, 5);
    assert.equal(result.counts.instances, 1);
    assert.equal(result.meta.errors.length, 1);
    assert.match(result.meta.errors[0], /^\[two\]/);
    assert.match(result.note, /部分实例失败/);
    assert.equal(result.items.length, 1);
    return 'partial instance failure';
  });

  await test('issue 标题补全失败不影响工时记录', async () => {
    reset({
      one: [apiEntry({ id: 41, spent_on: '2026-12-22', hours: 2, issue_id: 99 })],
      two: [],
    }, { 99: '不会被取到' });
    state.failIssuePaths.add('/one/issues.json');
    const result = await tool.execute({
      action: 'weekly_time', from: '2026-12-21', to: '2026-12-27', instance: 'one',
    }, ctx);
    assert.equal(result.meta.total_hours, 2);
    assert.equal(result.items[0].issue_id, 99);
    assert.equal(result.items[0].issue_subject, undefined);
    assert.equal(result.meta.subject_errors.length, 1);
    assert.match(result.note, /issue 标题未获取/);
    return 'subject lookup failure tolerated';
  });

  await test('多页拉取：101 条记录分两次请求且合计完整', async () => {
    const entries = Array.from({ length: 101 }, (_, index) => apiEntry({
      id: index + 1,
      spent_on: '2026-12-21',
      hours: 0.5,
      activity: '开发',
    }));
    reset({ one: entries, two: [] });
    const result = await tool.execute({
      action: 'weekly_time', from: '2026-12-21', to: '2026-12-27', instance: 'one',
    }, ctx);
    assert.equal(result.total, 101);
    assert.equal(result.meta.total_hours, 50.5);
    assert.equal(result.meta.days[0].count, 101);
    assert.equal(result.meta.days[0].total_hours, 50.5);
    assert.equal(timeRequests().length, 2);
    assert.equal(timeRequests()[0].query.offset, '0');
    assert.equal(timeRequests()[1].query.offset, '100');
    assert.equal(result.meta.truncated, false);
    return '101 entries / 2 pages';
  });

  await test('单实例超过 500 条：封顶拉取并标记 truncated', async () => {
    const entries = Array.from({ length: 501 }, (_, index) => apiEntry({
      id: index + 1,
      spent_on: '2026-12-21',
      hours: 0.25,
      activity: '开发',
    }));
    reset({ one: entries, two: [] });
    const result = await tool.execute({
      action: 'weekly_time', from: '2026-12-21', to: '2026-12-27', instance: 'one',
    }, ctx);
    assert.equal(result.total, 500);
    assert.equal(result.meta.total_hours, 125);
    assert.equal(result.meta.days[0].count, 500);
    assert.equal(result.meta.truncated, true);
    assert.match(result.note, /最多拉取 500 条/);
    assert.equal(timeRequests().length, 5);
    return '501 entries capped at 500';
  });

  await test('issue 标题超过 50 个：分批补全且不遗漏', async () => {
    const entries = Array.from({ length: 60 }, (_, index) => apiEntry({
      id: index + 1,
      spent_on: '2026-12-22',
      hours: 1,
      issue_id: 1001 + index,
      activity: '开发',
    }));
    reset({ one: entries, two: [] });
    const result = await tool.execute({
      action: 'weekly_time', from: '2026-12-21', to: '2026-12-27', instance: 'one',
    }, ctx);
    assert.equal(result.total, 60);
    assert.equal(result.items.every((item) => typeof item.issue_subject === 'string'), true);
    assert.equal(issueRequests().length, 2);
    assert.equal(issueRequests()[0].query.issue_id.split(',').length, 50);
    assert.equal(issueRequests()[1].query.issue_id.split(',').length, 10);
    return '60 issue titles in 2 batches';
  });

  await test('全部实例失败：weekly_time 抛错而不是返回空工时', async () => {
    reset({ one: [], two: [] });
    state.failPaths.add('/one/');
    state.failPaths.add('/two/');
    await assert.rejects(
      () => tool.execute({ action: 'weekly_time', from: '2026-12-21', to: '2026-12-27', instance: 'all' }, ctx),
      /500|mock failure|请求失败/i,
    );
    return 'all instances failed';
  });

  await test('默认范围：无 from/to 时为本周一～周日；单给 from 时补齐 7 天', async () => {
    reset({ one: [], two: [] });
    const week = await tool.execute({ action: 'weekly_time', instance: 'one' }, ctx);
    assert.equal(week.meta.days.length, 7);
    const span = (Date.parse(`${week.meta.range.to}T00:00:00Z`) - Date.parse(`${week.meta.range.from}T00:00:00Z`)) / 86_400_000;
    assert.equal(span, 6);
    assert.match(week.note, /按本周/);
    assert.equal(week.meta.days.reduce((sum, day) => sum + day.total_hours, 0), 0);
    assert.match(week.summary, /暂无记录/);
    assert.equal(timeRequests()[0].query.spent_on, `><${week.meta.range.from}|${week.meta.range.to}`);
    const fromOnly = await tool.execute({
      action: 'weekly_time', from: '2026-12-21', instance: 'one',
    }, ctx);
    assert.deepEqual(fromOnly.meta.range, { from: '2026-12-21', to: '2026-12-27' });
    assert.equal(fromOnly.meta.days.length, 7);
    return 'week range + from-only range';
  });

  await test('范围校验：from 晚于 to 或超过 31 天被拒绝', async () => {
    reset({ one: [], two: [] });
    await assert.rejects(
      () => tool.execute({ action: 'weekly_time', from: '2026-12-28', to: '2026-12-21', instance: 'one' }, ctx),
      /from 不能晚于 to/,
    );
    await assert.rejects(
      () => tool.execute({ action: 'weekly_time', from: '2026-12-01', to: '2027-01-01', instance: 'one' }, ctx),
      /最多 31 天/,
    );
    await assert.rejects(
      () => tool.execute({ action: 'weekly_time', from: '2026-02-30', to: '2026-03-01', instance: 'one' }, ctx),
      /不是有效日期/,
    );
    assert.equal(state.requests.length, 0);
    return 'invalid ranges rejected before any request';
  });
} finally {
  await new Promise((resolve) => server.close(resolve));
}

const failed = failures.length;
console.log(`\n结果：${passed.length} 通过，${failed} 失败`);
if (failed > 0) process.exit(1);
