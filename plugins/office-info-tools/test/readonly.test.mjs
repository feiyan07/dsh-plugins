#!/usr/bin/env node
/**
 * 强制只读（READ_ONLY）策略自测 —— 不访问任何真实平台。
 *
 * 运行：node test/readonly.test.mjs
 *
 * 覆盖：
 * - 策略常量与导出
 * - 传输层：GET/HEAD/OPTIONS 放行；PUT/PATCH/DELETE 一律拒绝；POST 仅放行只读查询白名单
 * - 工具层：五个工具的 action 枚举都不含写 action；已知写 action 点名时给出明确拒绝原因
 * - 回归：http.request() 在发出前拦截，且 fetch 不会被调用
 */

import assert from 'node:assert/strict';

import { READ_ONLY, resolveConfig } from '../index.js';
import {
  POLICY_NAME,
  ReadOnlyViolation,
  assertReadOnlyRequest,
  blockedActionError,
  isReadOnlyPostAllowed,
} from '../src/lib/readonly.js';
import { request } from '../src/lib/http.js';
import { createRedmineTools } from '../src/tools/redmine.js';
import { createMetersphereTools } from '../src/tools/metersphere.js';
import { createLicenseTools } from '../src/tools/license.js';
import { createOpenstackTools } from '../src/tools/openstack.js';
import { createGitlabTools } from '../src/tools/gitlab.js';

let passed = 0;
const failures = [];

/**
 * 执行一个断言用例并记录结果。
 * @param {string} name
 * @param {() => Promise<any>|any} fn
 */
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✔ ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`  ✘ ${name}\n    ${error?.stack ?? error}`);
  }
}

const config = resolveConfig({});

console.log('\n== 策略常量 ==');
await test('插件级 READ_ONLY 恒为 true，策略标识为 READ_ONLY', () => {
  assert.equal(READ_ONLY, true);
  assert.equal(POLICY_NAME, 'READ_ONLY');
});

await test('ReadOnlyViolation 的错误码为 READ_ONLY', () => {
  const error = new ReadOnlyViolation('x', { method: 'DELETE', url: 'u' });
  assert.equal(error.name, 'ReadOnlyViolation');
  assert.equal(error.code, 'READ_ONLY');
  assert.equal(error.method, 'DELETE');
  assert.equal(error.url, 'u');
  assert.ok(error instanceof Error);
});

console.log('\n== 传输层：方法校验 ==');
await test('GET/HEAD/OPTIONS 一律放行', () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS', 'get', 'head']) {
    assert.doesNotThrow(() => assertReadOnlyRequest(method, 'https://example.com/api/x'));
  }
});

await test('PUT/PATCH/DELETE 在每个平台都被拒绝', () => {
  const urls = [
    'https://redmine.scutech.com/redmine/issues/1.json',
    'https://gitlab.scutech.com/api/v4/projects/136/issues',
    'http://openstack.scutech.com:8774/v2.1/p/servers/x',
    'https://license.scutech.com/licenser/request',
    'https://metersphere.scutech.com/api/project/update',
  ];
  for (const url of urls) {
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      assert.throws(
        () => assertReadOnlyRequest(method, url),
        (error) => error instanceof ReadOnlyViolation && error.code === 'READ_ONLY',
        `${method} ${url} 必须被拒绝`,
      );
    }
  }
});

await test('POST 只放行只读查询白名单', () => {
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

await test('POST 写端点被拒绝（各平台写接口样例）', () => {
  const blocked = [
    'https://license.scutech.com/licenser/request',
    'https://license.scutech.com/licenser/approval',
    'https://metersphere.scutech.com/api/test/plan/case/edit',
    'https://metersphere.scutech.com/api/testcase/update',
    'http://openstack.scutech.com:8774/v2.1/p/servers/x/action',
    'https://gitlab.scutech.com/api/v4/projects/1/issues',
    'https://redmine.scutech.com/redmine/issues.json',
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

await test('白名单按 pathname 匹配，查询串不影响判断', () => {
  assert.equal(
    isReadOnlyPostAllowed('https://metersphere.scutech.com/api/test/plan/list/all/1/20?x=1'),
    true,
  );
  assert.equal(
    isReadOnlyPostAllowed('https://license.scutech.com/licenser/request?force=1'),
    false,
  );
});

console.log('\n== 传输层：request() 在发出前拦截 ==');
await test('request(POST 写端点) 抛 ReadOnlyViolation 且不调用 fetch', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = (...args) => {
    fetchCalled = true;
    return originalFetch(...args);
  };
  try {
    await assert.rejects(
      () => request('https://license.scutech.com/licenser/request', {
        method: 'POST',
        json: { usage: 'development' },
      }),
      (error) => error instanceof ReadOnlyViolation,
    );
    assert.equal(fetchCalled, false, '违反策略的请求不得发到网络');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

await test('request(DELETE) 抛 ReadOnlyViolation 且不调用 fetch', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = (...args) => {
    fetchCalled = true;
    return originalFetch(...args);
  };
  try {
    await assert.rejects(
      () => request('http://openstack.scutech.com:8774/v2.1/p/servers/x', { method: 'DELETE' }),
      (error) => error instanceof ReadOnlyViolation,
    );
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

console.log('\n== 工具层：action 枚举与拒绝信息 ==');
const READ_ONLY_TOOLS = [
  { name: 'office_redmine', factory: createRedmineTools, key: 'redmine' },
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
  await test(`${name}：action 枚举不含任何写 action`, () => {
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

await test('blockedActionError：说明只读策略与可用 action', () => {
  const error = blockedActionError('openstack', 'delete_server', ['servers', 'server']);
  assert.ok(error instanceof ReadOnlyViolation);
  assert.match(error.message, /强制只读/);
  assert.match(error.message, /READ_ONLY/);
  assert.match(error.message, /delete_server/);
  assert.match(error.message, /servers \/ server/);
  assert.match(error.message, /已从工具中移除/);
});

await test('已移除的写 action 直接调用也被拒绝（不依赖 schema 校验）', async () => {
  const ctx = { signal: AbortSignal.timeout(10_000), callId: 'readonly-test' };
  const [licenseTool] = createLicenseTools(config.license);
  const [openstackTool] = createOpenstackTools(config.openstack);
  await assert.rejects(
    () => licenseTool.execute({ action: 'request' }, ctx),
    (error) => /强制只读/.test(error.message),
  );
  await assert.rejects(
    () => licenseTool.execute({ action: 'download', filename: 'a.key' }, ctx),
    (error) => /强制只读/.test(error.message),
  );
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
  process.exitCode = 1;
}
