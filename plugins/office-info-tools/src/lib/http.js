/**
 * 共享 HTTP 工具：统一超时、JSON/文本解析、错误信息与查询串构造。
 *
 * 所有平台模块都应通过这里发请求，保证错误格式一致、日志可控。
 *
 * 写入策略：每个请求在真正发出前都经过策略校验（src/lib/readonly.js）：
 * 仅 Redmine 受控写端点允许 POST/PUT/DELETE；其他平台仍强制只读。
 */

import { assertReadOnlyRequest } from './readonly.js';

/** 平台接口返回非 2xx 或网络失败时抛出。 */
export class OfficeHttpError extends Error {
  constructor(message, { status, url, method, body } = {}) {
    super(message);
    this.name = 'OfficeHttpError';
    this.status = status;
    this.url = url;
    this.method = method;
    this.body = body;
  }
}

/**
 * 把超时与外部取消信号合并成一个 AbortSignal。
 * @param {number} timeoutMs
 * @param {AbortSignal|undefined} signal
 * @returns {AbortSignal}
 */
export function withDeadline(timeoutMs, signal) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
}

/**
 * 构造查询串，跳过 undefined / null / 空字符串。
 * @param {Record<string, string|number|boolean|undefined|null>} params
 * @returns {string} 以 `?` 开头的查询串，或空串
 */
export function buildQuery(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text === '' ? '' : `?${text}`;
}

/**
 * 发请求并解析响应。失败时抛出带状态码与响应片段的 OfficeHttpError。
 * @param {string} url
 * @param {object} [options]
 * @param {'GET'|'POST'|'PUT'|'DELETE'|'PATCH'|'HEAD'} [options.method]
 * @param {Record<string,string>} [options.headers]
 * @param {unknown} [options.json] 以 JSON 发送的请求体
 * @param {string|FormData|URLSearchParams} [options.body] 原始请求体（与 json 二选一）
 * @param {number} [options.timeoutMs]
 * @param {AbortSignal} [options.signal]
 * @param {string} [options.platform] 调用方平台声明；Redmine 写请求必须传 'redmine'
 * @param {'json'|'text'|'none'} [options.expect] 期望的响应解析方式，默认 json
 * @param {boolean} [options.allowEmpty] 2xx 但响应体为空时返回 null 而不是报错
 * @returns {Promise<{status:number, headers:Headers, data:any, text:string}>}
 */
export async function request(url, options = {}) {
  const {
    method = 'GET',
    headers = {},
    json,
    body,
    timeoutMs = 30000,
    signal,
    platform,
    expect = 'json',
    allowEmpty = false,
  } = options;

  // 写入策略：没有 platform='redmine' 声明的写请求、以及所有非白名单端点都会在发出前失败关闭。
  assertReadOnlyRequest(method, url, { platform });

  const init = {
    method,
    headers: { ...headers },
    signal: withDeadline(timeoutMs, signal),
  };
  if (json !== undefined) {
    init.body = JSON.stringify(json);
    init.headers['Content-Type'] = init.headers['Content-Type'] ?? 'application/json';
  } else if (body !== undefined) {
    init.body = body;
  }

  let response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    const reason = error?.name === 'TimeoutError'
      ? `请求超时（${timeoutMs}ms）`
      : `网络请求失败：${error?.message ?? String(error)}`;
    throw new OfficeHttpError(`${method} ${url} ${reason}`, { url, method });
  }

  let text = '';
  try {
    text = await response.text();
  } catch (error) {
    throw new OfficeHttpError(
      `${method} ${url} 读取响应失败：${error?.message ?? String(error)}`,
      { status: response.status, url, method },
    );
  }

  if (!response.ok) {
    throw new OfficeHttpError(
      `${method} ${url} 返回 HTTP ${response.status}：${truncate(text, 400)}`,
      { status: response.status, url, method, body: truncate(text, 2000) },
    );
  }

  let data = null;
  if (expect === 'json') {
    if (text.trim() === '') {
      if (!allowEmpty) {
        throw new OfficeHttpError(`${method} ${url} 返回了空响应体`, {
          status: response.status, url, method,
        });
      }
    } else {
      try {
        data = JSON.parse(text);
      } catch {
        throw new OfficeHttpError(
          `${method} ${url} 返回的不是合法 JSON：${truncate(text, 300)}`,
          { status: response.status, url, method, body: truncate(text, 2000) },
        );
      }
    }
  }

  return { status: response.status, headers: response.headers, data, text };
}

/**
 * 截断长文本，避免工具结果膨胀。
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
export function truncate(text, max = 500) {
  if (typeof text !== 'string') return String(text ?? '');
  return text.length <= max ? text : `${text.slice(0, max)}…（已截断，共 ${text.length} 字符）`;
}

/**
 * 去掉结果里的 undefined / 函数值，保证返回值可序列化为 JsonValue。
 * @param {unknown} value
 * @returns {any}
 */
export function toJsonValue(value) {
  if (value === undefined || value === null) return value ?? null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'function' || typeof value === 'symbol') return null;
  if (typeof value === 'bigint') return Number(value);
  if (Array.isArray(value)) return value.map(toJsonValue);
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      out[key] = toJsonValue(item);
    }
    return out;
  }
  return value;
}
