#!/usr/bin/env node
/**
 * 写入策略自测 —— 不访问任何真实平台。
 *
 * 运行：node test/readonly.test.mjs
 *
 * 覆盖：
 * - 平台策略：Redmine 受控读写；License / MeterSphere / OpenStack / GitLab 仍强制只读
 * - 传输层：GET/HEAD/OPTIONS 放行；只有 platform='redmine' 的受控写端点允许写；
 *   Redmine 非白名单端点与其他平台所有写请求一律拒绝
 * - 工具层：Redmine 暴露受控写 action；其他四平台 action 枚举不含写 action
 * - 回归：http.request() 在发出前拦截写请求；Redmine 白名单写请求可以发出
 */

import assert from 'node:assert/strict';

import { READ_ONLY, READ_ONLY_PLATFORMS, WRITABLE_PLATFORMS, resolveConfig } from '../index.js';
import {
  POLICY_NAME,
  ReadOnlyViolation,
  assertReadOnlyRequest,
  blockedActionError,
  isReadOnlyPostAllowed,
  isRedmineWriteAllowed,
} from '../src/lib/readonly.js';
import { request } from '../src/lib/http.js';
import { createRedmineTools } from '../src/tools/redmine.js';
import { createMetersphereTools } from '../src/tools/metersphere.js';
import { createLicenseTools } from '../src/tools/license.js';
import { createOpenstackTools } from '../src/tools/openstack.js';
import { createGitlabTools } from '../src/tools/gitlab.js';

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

const config = resolveConfig({});

console.log('\n== 平台策略常量 ==');
await test('仅 Redmine 可写，其余四个平台保持只读', () => {
  assert.equal(READ_ONLY, false);
  assert.equal(POLICY_NAME, 'REDMINE_READ_WRITE');
  assert.deepEqual([...WRITABLE_PLATFORMS], ['redmine']);
  assert.deepEqual([...READ_ONLY_PLATFORMS], ['license', 'metersphere', 'openstack', 'gitlab']);
});

await test('ReadOnlyViolation 的错误码为 READ_ONLY', () => {
  const error = new ReadOnlyViolation('x', { method: 'DELETE', url: 'u', platform: 'gitlab' });
  assert.equal(error.name, 'ReadOnlyViolation');
  assert.equal(error.code, 'READ_ONLY');
  assert.equal(error.method, 'DELETE');
  assert.equal(error.url, 'u');
  assert.equal(error.platform, 'gitlab');
  assert.ok(error instanceof Error);
});

console.log('\n== 传输层：读取与只读平台 ==');
await test('GET/HEAD/OPTIONS 一律放行', () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS', 'get', 'head']) {
    assert.doesNotThrow(() => assertReadOnlyRequest(method, 'https://example.com/api/x'));
    assert.doesNotThrow(() => assertReadOnlyRequest(method, 'https://redmine.scutech.com/redmine/issues/1.json', { platform: 'redmine' }));
  }
});

await test('非 Redmine 平台的 PUT/PATCH/DELETE 一律拒绝', () => {
  const urls = [
    'https://gitlab.scutech.com/api/v4/projects/136/issues',
    'http://openstack.scutech.com:8774/v2.1/p/servers/x',
    'https://license.scutech.com/licenser/request',
    'https://metersphere.scutech.com/api/project/update',
  ];
  for (const url of urls) {
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      assert.throws(
        () => assertReadOnlyRequest(method, url, { platform: 'gitlab' }),
        (error) => error instanceof ReadOnlyViolation && error.code === 'READ_ONLY',
        `${method} ${url} 必须被拒绝`,
      );
    }
  }
});

await test('POST 只读查询白名单仍放行', () => {
  const allowed = [
    'http://openstack.scutech.com:5000/v3/auth/tokens',
    'https://metersphere.scutech.com/track/test/plan/list/1/20',
    'https://metersphere.scutech.com/track/test/plan/case/list/2/50',
    'https://metersphere.scutech.com/track/test/plan/report/list/1/100',
    'https://metersphere.scutech.com/track/test/case/list/1/20',
    'https://metersphere.scutech.com/api/test/plan/list/all/1/20',
    'https://metersphere.scutech.com/api/api/testcase/list/1/20',
  ];
  for (const url of allowed) {
    assert.equal(isReadOnlyPostAllowed(url), true, `${url} 应放行`);
    assert.doesNotThrow(() => assertReadOnlyRequest('POST', url));
  }
});

await test('其他平台 POST 写端点仍被拒绝', () => {
  const blocked = [
    'https://license.scutech.com/licenser/request',
    'https://license.scutech.com/licenser/approval',
    'https://metersphere.scutech.com/api/test/plan/case/edit',
    'https://metersphere.scutech.com/api/testcase/update',
    'http://openstack.scutech.com:8774/v2.1/p/servers/x/action',
    'https://gitlab.scutech.com/api/v4/projects/1/issues',
  ];
  for (const url of blocked) {
    assert.equal(isReadOnlyPostAllowed(url), false, `${url} 不应放行`);
    assert.throws(
      () => assertReadOnlyRequest('POST', url),
      (error) => error instanceof ReadOnlyViolation,
      `POST ${url} 必须被拒绝`,
    );
  }
});

console.log('\n== 传输层：Redmine 受控写端点 ==');
const REDMINE_WRITES = [
  ['POST', 'https://redmine.scutech.com/redmine/issues.json'],
  ['PUT', 'https://redmine.scutech.com/redmine/issues/100.json'],
  ['POST', 'https://redmine.scutech.com/redmine/issues/100/relations.json'],
  ['POST', 'https://redmine.scutech.com/redmine/time_entries.json'],
  ['PUT', 'https://redmine.scutech.com/redmine/time_entries/501.json'],
  ['DELETE', 'https://redmine.scutech.com/redmine/time_entries/501.json'],
  ['POST', 'https://redmine.scutech.com/redmine/uploads.json?filename=a.txt'],
  ['PUT', 'https://redmine.scutech.com/redmine/projects/demo/wiki/Home.json'],
  ['PUT', 'https://redmine.scutech.com/redmine/projects/demo/wiki/%E4%B8%AD%E6%96%87%2F%E5%AD%90%E9%A1%B5.json'],
  ['PUT', 'https://redmine.scutech.com/redmine/checklists/1.json'],
  ['PUT', 'https://redmine.scutech.com/redmine/checklists/done/1'],
  ['PUT', 'https://redmine.scutech.com/redmine/checklists/1/done'],
];
await test('声明 platform=redmine 时允许受控写端点', () => {
  for (const [method, url] of REDMINE_WRITES) {
    assert.equal(isRedmineWriteAllowed(method, url), true, `${method} ${url} 应识别为 Redmine 写端点`);
    assert.doesNotThrow(() => assertReadOnlyRequest(method, url, { platform: 'redmine' }));
  }
  return `${REDMINE_WRITES.length} endpoints`;
});

await test('Redmine 非白名单写端点仍拒绝（含 PATCH / 删除工单 / 项目设置）', () => {
  const blocked = [
    ['POST', 'https://redmine.scutech.com/redmine/users.json'],
    ['PUT', 'https://redmine.scutech.com/redmine/projects/1.json'],
    ['DELETE', 'https://redmine.scutech.com/redmine/issues/1.json'],
    ['PATCH', 'https://redmine.scutech.com/redmine/issues/1.json'],
    ['POST', 'https://redmine.scutech.com/redmine/projects/demo/wiki/Home.json'],
    ['DELETE', 'https://redmine.scutech.com/redmine/time_entries.json'],
  ];
  for (const [method, url] of blocked) {
    assert.equal(isRedmineWriteAllowed(method, url), false, `${method} ${url} 不应识别为写端点`);
    assert.throws(
      () => assertReadOnlyRequest(method, url, { platform: 'redmine' }),
      (error) => error instanceof ReadOnlyViolation,
      `${method} ${url} 必须被拒绝`,
    );
  }
});

await test('没有 platform=redmine 声明时，Redmine 写端点也被拒绝', () => {
  for (const [method, url] of REDMINE_WRITES) {
    assert.throws(
      () => assertReadOnlyRequest(method, url),
      (error) => error instanceof ReadOnlyViolation,
      `${method} ${url} 缺少 platform 声明时必须拒绝`,
    );
    assert.throws(
      () => assertReadOnlyRequest(method, url, { platform: 'gitlab' }),
      (error) => error instanceof ReadOnlyViolation,
      `${method} ${url} 以 gitlab 声明时必须拒绝`,
    );
  }
});

await test('白名单按 pathname 匹配，查询串不影响判断', () => {
  assert.equal(isReadOnlyPostAllowed('https://metersphere.scutech.com/api/test/plan/list/all/1/20?x=1'), true);
  assert.equal(isReadOnlyPostAllowed('https://license.scutech.com/licenser/request?force=1'), false);
  assert.equal(isRedmineWriteAllowed('DELETE', 'https://redmine.scutech.com/redmine/time_entries/501.json?x=1'), true);
  assert.equal(isRedmineWriteAllowed('POST', 'https://redmine.scutech.com/redmine/uploads.json?filename=a.txt'), true);
});

console.log('\n== 传输层：request() 发出前拦截 ==');
await test('request(POST 其他平台写端点) 抛 ReadOnlyViolation 且不调用 fetch', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = (...args) => { fetchCalled = true; return originalFetch(...args); };
  try {
    await assert.rejects(
      () => request('https://license.scutech.com/licenser/request', { method: 'POST', json: { usage: 'development' } }),
      (error) => error instanceof ReadOnlyViolation,
    );
    assert.equal(fetchCalled, false, '违反策略的请求不得发到网络');
  } finally { globalThis.fetch = originalFetch; }
});

await test('request(DELETE 其他平台) 抛 ReadOnlyViolation 且不调用 fetch', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = (...args) => { fetchCalled = true; return originalFetch(...args); };
  try {
    await assert.rejects(
      () => request('http://openstack.scutech.com:8774/v2.1/p/servers/x', { method: 'DELETE' }),
      (error) => error instanceof ReadOnlyViolation,
    );
    assert.equal(fetchCalled, false);
  } finally { globalThis.fetch = originalFetch; }
});

await test('request(Redmine 白名单写) 可发到网络', async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url, init };
    return new Response(null, { status: 204 });
  };
  try {
    const result = await request('https://redmine.scutech.com/redmine/time_entries/501.json', {
      method: 'DELETE', platform: 'redmine', allowEmpty: true,
    });
    assert.equal(result.status, 204);
    assert.equal(captured.init.method, 'DELETE');
  } finally { globalThis.fetch = originalFetch; }
});

console.log('\n== 工具层：Redmine 写 action 与只读平台 ==');
const REDMINE_WRITE_ACTIONS = [
  'issue_create', 'issue_update', 'issue_comment',
  'time_entry_create', 'time_entry_update', 'time_entry_delete',
  'wiki_update', 'attachment_upload', 'relation_create', 'checklist_toggle',
];
await test('office_redmine：暴露受控写 action，写操作非并发安全，读操作并发安全', () => {
  const [tool] = createRedmineTools(config.redmine ?? {});
  const actions = tool.parameters.properties.action.enum;
  for (const action of [...REDMINE_WRITE_ACTIONS, 'write_options']) {
    assert.ok(actions.includes(action), `office_redmine 应暴露 ${action}`);
  }
  for (const action of REDMINE_WRITE_ACTIONS) {
    assert.equal(tool.isConcurrencySafe({ action }), false, `${action} 不应并发安全`);
    assert.equal(tool.presentCall({ action }).kind, action === 'time_entry_delete' ? 'delete' : 'edit');
  }
  assert.equal(tool.isConcurrencySafe({ action: 'write_options' }), true);
  for (const action of ['issues', 'issue', 'weekly_time', 'write_options']) {
    assert.equal(tool.isConcurrencySafe({ action }), true, `${action} 应并发安全`);
  }
});

const READ_ONLY_TOOLS = [
  { name: 'office_metersphere', factory: createMetersphereTools, key: 'metersphere' },
  { name: 'office_license', factory: createLicenseTools, key: 'license' },
  { name: 'office_openstack', factory: createOpenstackTools, key: 'openstack' },
  { name: 'office_gitlab', factory: createGitlabTools, key: 'gitlab' },
];
const FORBIDDEN_ACTIONS = [
  'request', 'download',
  'start', 'stop', 'reboot', 'suspend', 'resume', 'pause', 'unpause', 'delete_server',
  'create', 'update', 'delete', 'comment', 'retry', 'cancel', 'approve', 'submit',
];
for (const { name, factory, key } of READ_ONLY_TOOLS) {
  await test(`${name}：仍只读，action 枚举不含写 action`, () => {
    const [tool] = factory(config[key] ?? {});
    assert.equal(tool.name, name);
    const actions = tool.parameters.properties.action.enum;
    for (const forbidden of FORBIDDEN_ACTIONS) {
      assert.equal(actions.includes(forbidden), false, `${name} 不应暴露 ${forbidden}`);
    }
    for (const action of actions) {
      assert.equal(tool.isConcurrencySafe({ action }), true, `${name}.${action} 应只读并发安全`);
    }
  });
}

await test('blockedActionError：说明该平台仍强制只读与可用 action', () => {
  const error = blockedActionError('openstack', 'delete_server', ['servers', 'server']);
  assert.ok(error instanceof ReadOnlyViolation);
  assert.match(error.message, /该平台仍强制只读/);
  assert.match(error.message, /READ_ONLY/);
  assert.match(error.message, /delete_server/);
  assert.match(error.message, /servers \/ server/);
  assert.match(error.message, /已从工具中移除/);
});

await test('其他平台已移除的写 action 直接调用仍拒绝（不依赖 schema 校验）', async () => {
  const ctx = { signal: AbortSignal.timeout(10_000), callId: 'readonly-test' };
  const [licenseTool] = createLicenseTools(config.license);
  const [openstackTool] = createOpenstackTools(config.openstack);
  await assert.rejects(() => licenseTool.execute({ action: 'request' }, ctx), /强制只读/);
  await assert.rejects(() => licenseTool.execute({ action: 'download', filename: 'a.key' }, ctx), /强制只读/);
  for (const action of ['start', 'stop', 'reboot', 'suspend', 'resume', 'pause', 'unpause', 'delete_server']) {
    await assert.rejects(
      () => openstackTool.execute({ action, server: 'x', confirm: true }, ctx),
      (error) => /强制只读/.test(error.message),
      `${action} 必须被拒绝`,
    );
  }
});

console.log(`\n结果：${passed} 通过，${failures.length} 失败`);
if (failures.length > 0) {
  for (const { name, error } of failures) console.error(`- ${name}: ${error?.stack ?? error}`);
  process.exitCode = 1;
}
