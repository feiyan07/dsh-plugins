#!/usr/bin/env node
/**
 * 附件原始上传路由 + health 策略自测（本机 mock Redmine + 本机 Host 路由，不访问真实平台）。
 *
 * 运行：node test/upload-route.test.mjs
 *
 * 验证：POST /office-info/api/redmine-upload 将原始二进制转发为 Redmine /uploads.json；
 * 返回 token；鉴权拒绝与 GET 方法拒绝；health.policy 明确 Redmine 可写、其他平台只读。
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { apply } from '../index.js';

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

const received = [];
const redmine = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  received.push({ method: req.method, url: req.url, body: body.toString('utf8'), headers: req.headers });
  res.statusCode = 201;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ upload: { token: 'tok-upload-route' } }));
});
await new Promise((resolve) => redmine.listen(0, '127.0.0.1', resolve));
const redmineUrl = `http://127.0.0.1:${redmine.address().port}/redmine`;

let routeHandler;
const webServer = { register(options) { routeHandler = options.handler; return () => {}; } };
const tools = { register() { return () => {}; } };
const connection = { requestRejection() { return undefined; } };
const services = { webServer, tools, connection };
const ctx = {
  tools, webServer, connection,
  get(name) { return services[name]; },
  effect() {},
  logger: { warn() {} },
};
apply(ctx, { redmine: { baseUrl: redmineUrl, apiKey: 'test-key' } });
assert.ok(routeHandler, '路由应已注册');
const routeServer = http.createServer((req, res) => routeHandler(req, res));
await new Promise((resolve) => routeServer.listen(0, '127.0.0.1', resolve));
const routeBase = `http://127.0.0.1:${routeServer.address().port}/office-info/api`;

console.log('\n== 附件原始上传路由 ==');
await test('POST redmine-upload：二进制转发到 Redmine 并返回 token', async () => {
  const response = await fetch(`${routeBase}/redmine-upload?filename=hello.txt&instance=default`, {
    method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: Buffer.from('hello-route'),
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.value.action, 'attachment_upload');
  assert.equal(body.value.meta.upload.token, 'tok-upload-route');
  assert.equal(body.value.meta.upload.filename, 'hello.txt');
  assert.equal(body.value.meta.upload.content_type, 'text/plain');
  assert.equal(body.value.meta.upload.size, 11);
  assert.equal(received.length, 1);
  assert.equal(received[0].method, 'POST');
  assert.equal(received[0].url, '/redmine/uploads.json?filename=hello.txt');
  assert.equal(received[0].body, 'hello-route');
  assert.equal(received[0].headers['x-redmine-api-key'], 'test-key');
  return `token=${body.value.meta.upload.token}`;
});

await test('GET 与鉴权拒绝不进入上传逻辑', async () => {
  const before = received.length;
  const getResponse = await fetch(`${routeBase}/redmine-upload?filename=x.txt`, { method: 'GET' });
  assert.equal(getResponse.status, 405);
  const previous = connection.requestRejection;
  connection.requestRejection = () => 401;
  try {
    const denied = await fetch(`${routeBase}/redmine-upload?filename=x.txt`, {
      method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: 'x',
    });
    assert.equal(denied.status, 401);
    const deniedJson = await denied.json();
    assert.equal(deniedJson.error.code, 'forbidden');
  } finally {
    connection.requestRejection = previous;
  }
  assert.equal(received.length, before, '被拒绝的请求不应访问 Redmine');
});

await test('health：Redmine 可写，其他四平台仍只读', async () => {
  const response = await fetch(`${routeBase}/health`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.value.policy.redmine, 'read-write');
  assert.deepEqual(body.value.policy.writablePlatforms, ['redmine']);
  assert.deepEqual(body.value.policy.readOnlyPlatforms, ['license', 'metersphere', 'openstack', 'gitlab']);
  return body.value.plugin.version;
});

await new Promise((resolve) => routeServer.close(resolve));
await new Promise((resolve) => redmine.close(resolve));
console.log(`\n结果：${passed} 通过，${failures.length} 失败`);
if (failures.length > 0) {
  for (const { name, error } of failures) console.error(`- ${name}: ${error?.stack ?? error}`);
  process.exitCode = 1;
}
