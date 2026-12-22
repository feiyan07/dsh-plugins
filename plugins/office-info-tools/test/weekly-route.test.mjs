#!/usr/bin/env node
/**
 * 看板「本周工时」取数路径自测（本地 mock Redmine，不访问真实平台）：
 * - 客户端通过 POST /office-info/api/redmine（weekly_time）独立取数；
 * - /overview 不再串行请求工时，工时慢/失败不阻塞 GitLab 与问题数据；
 * - 工时接口失败时返回错误，由前端局部展示。
 *
 * 运行：node test/weekly-route.test.mjs
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { apply } from '../index.js';

const results = [];
async function test(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`  ✔ ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log(`  ✘ ${name}\n    ${error?.stack ?? error}`);
  }
}

const pad = (value) => String(value).padStart(2, '0');
const now = new Date();
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

const state = { failTimeEntries: false, requests: [] };
const redmine = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  state.requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams.entries()) });
  const send = (status, payload) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(payload));
  };
  if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return; }
  if (url.pathname.endsWith('/issues.json')) {
    const ids = url.searchParams.get('issue_id');
    if (ids) {
      const issues = ids.split(',').filter(Boolean).map((id) => ({ id: Number(id), subject: `标题 ${id}` }));
      send(200, { issues, total_count: issues.length });
      return;
    }
    send(200, { issues: [], total_count: 0 });
    return;
  }
  if (url.pathname.endsWith('/time_entries.json')) {
    if (state.failTimeEntries) { send(500, { error: 'mock failure' }); return; }
    send(200, {
      time_entries: [
        {
          id: 901, project: { id: 10, name: 'DBackup' }, issue: { id: 166602 },
          activity: { id: 9, name: '测试用例执行' }, hours: 4, comments: '执行用例', spent_on: today,
        },
        {
          id: 902, project: { id: 10, name: 'DBackup' }, activity: { id: 10, name: '会议' },
          hours: 1.5, comments: '周会', spent_on: today,
        },
      ],
      total_count: 2,
    });
    return;
  }
  send(404, { error: 'not found' });
});
await new Promise((resolve) => redmine.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${redmine.address().port}`;

const tools = new Map();
let handler;
const ctx = {
  tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name); } },
  effect(fn) { const off = fn(); return () => { if (typeof off === 'function') off(); }; },
  get(key) {
    if (key === 'webServer') return ctx.webServer;
    if (key === 'connection') return ctx.connection;
    return undefined;
  },
  connection: { requestRejection() { return undefined; } },
  webServer: { register({ handler: h }) { handler = h; return () => {}; } },
};
apply(ctx, {
  redmine: { instances: [{ name: 'one', baseUrl: base, apiKey: 'test-key', default: true }] },
  gitlab: { baseUrl: 'http://127.0.0.1:9', token: '' },
});
assert.equal(typeof handler, 'function', '应注册 /office-info/api 路由');

const api = createServer(handler);
await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
const apiBase = `http://127.0.0.1:${api.address().port}/office-info/api`;

async function hostPost(path, args = {}) {
  const response = await fetch(`${apiBase}/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ args }),
  });
  let json = null;
  try { json = await response.json(); } catch { json = null; }
  return { status: response.status, json };
}

try {
  await test('POST /redmine weekly_time 返回看板所需数据（按天汇总、标题补全）', async () => {
    state.failTimeEntries = false;
    state.requests = [];
    const { status, json } = await hostPost('redmine', { action: 'weekly_time', instance: 'all' });
    assert.equal(status, 200, JSON.stringify(json));
    assert.equal(json.ok, true);
    const data = json.value;
    assert.equal(data.action, 'weekly_time');
    assert.equal(data.meta.total_hours, 5.5);
    assert.equal(data.items.length, 2);
    assert.equal(data.items[0].issue_subject, '标题 166602');
    assert.equal(data.items[0].issue_url, `${base}/issues/166602`);
    assert.equal(data.meta.days.length, 7);
    const day = data.meta.days.find((item) => item.date === today);
    assert.equal(day.count, 2);
    assert.equal(day.total_hours, 5.5);
    const weeklyRequests = state.requests.filter((item) => item.path.endsWith('/time_entries.json'));
    assert.equal(weeklyRequests.length, 1);
    assert.equal(weeklyRequests[0].method, 'GET');
    assert.match(weeklyRequests[0].query.spent_on, /^><\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}$/);
    assert.equal(state.requests.every((item) => item.method === 'GET'), true);
    return `total=${data.meta.total_hours}h items=${data.items.length}`;
  });

  await test('overview 不请求工时：本周工时与首屏/GitLab 解耦', async () => {
    state.failTimeEntries = false;
    state.requests = [];
    const { status, json } = await hostPost('overview', { since: '7d', instance: 'all' });
    assert.equal(status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.value.redmine.ok, true);
    assert.equal(json.value.redmine.weeklyTime, undefined, 'overview 不应内嵌工时数据');
    assert.equal(state.requests.some((item) => item.path.endsWith('/time_entries.json')), false);
    return 'no time_entries in overview';
  });

  await test('工时接口失败返回错误（由前端卡片局部降级）', async () => {
    state.failTimeEntries = true;
    state.requests = [];
    const { status, json } = await hostPost('redmine', { action: 'weekly_time', instance: 'all' });
    assert.notEqual(status, 200);
    assert.notEqual(json?.ok, true);
    assert.match(String(json?.error?.message ?? json?.message ?? json?.error ?? ''), /500|mock failure|请求失败/i);
    assert.equal(state.requests.some((item) => item.path.endsWith('/time_entries.json')), true);
    return 'weekly failure isolated';
  });
} finally {
  await new Promise((resolve) => api.close(resolve));
  await new Promise((resolve) => redmine.close(resolve));
}

const failed = results.filter((item) => !item.ok).length;
console.log(`\n结果：${results.length - failed} 通过，${failed} 失败`);
if (failed > 0) process.exit(1);
