/**
 * 强制只读（READ_ONLY）策略。
 *
 * 本插件定位为「公司办公网站信息查询」，所有工具一律只读。策略分两层，
 * 且没有任何开关、配置项或参数可以绕过：
 *
 * 1) 工具层：工具只暴露只读 action；历史上存在的写 action（License 申请、
 *    OpenStack 虚拟机生命周期/删除）已从工具中移除，若被显式点名则给出明确的
 *    拒绝原因，而不是含糊的「未知 action」。
 * 2) 传输层：`src/lib/http.js` 的每个请求在发出前都经过 `assertReadOnlyRequest()`，
 *    PUT/PATCH/DELETE 一律拒绝，POST 只放行只读查询端点白名单
 *    （Keystone 换 token、MeterSphere 列表查询）。即使将来有人误加了写代码，
 *    请求也会在发出前失败关闭。
 *
 * @module office-info-tools/readonly
 */

/** 策略标识，供文档与测试引用。 */
export const POLICY_NAME = 'READ_ONLY';

/** 恒为 true：本插件强制只读，不支持配置为可写。 */
export const READ_ONLY = true;

/** 允许的 HTTP 方法（幂等读取类）。 */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * POST 放行白名单：只允许只读语义的查询端点。
 * 这些端点用 POST 承载查询条件，本身不修改任何数据。
 */
const READ_ONLY_POST_PATTERNS = [
  /\/v3\/auth\/tokens$/,                    // Keystone：换取只读 token
  /\/track\/test\/plan\/list\/\d+\/\d+$/,   // MeterSphere：测试计划列表
  /\/track\/test\/plan\/case\/list\/\d+\/\d+$/, // MeterSphere：计划用例列表
  /\/track\/test\/plan\/report\/list\/\d+\/\d+$/, // MeterSphere：执行报告列表
  /\/track\/test\/case\/list\/\d+\/\d+$/,   // MeterSphere：功能用例列表
  /\/api\/test\/plan\/list\/all\/\d+\/\d+$/, // MeterSphere：计划列表（回退接口）
  /\/api\/api\/testcase\/list\/\d+\/\d+$/,  // MeterSphere：接口用例列表
];

/** 违反只读策略时抛出。 */
export class ReadOnlyViolation extends Error {
  /**
   * @param {string} message
   * @param {{method?: string, url?: string, action?: string}} [details]
   */
  constructor(message, details = {}) {
    super(message);
    this.name = 'ReadOnlyViolation';
    this.code = 'READ_ONLY';
    if (details.method !== undefined) this.method = details.method;
    if (details.url !== undefined) this.url = details.url;
    if (details.action !== undefined) this.action = details.action;
  }
}

/**
 * 取 URL 的 pathname，用于白名单匹配（解析失败时退回字符串截断）。
 * @param {string} url
 * @returns {string}
 */
function pathnameOf(url) {
  try {
    return new URL(String(url)).pathname;
  } catch {
    return String(url).split('?')[0];
  }
}

/**
 * 判断某个 POST 是否属于只读查询白名单。
 * @param {string} url
 * @returns {boolean}
 */
export function isReadOnlyPostAllowed(url) {
  const pathname = pathnameOf(url);
  return READ_ONLY_POST_PATTERNS.some((pattern) => pattern.test(pathname));
}

/**
 * 传输层校验：在发出请求前调用，违反只读策略直接抛错。
 * @param {string} method
 * @param {string} url
 * @returns {void}
 */
export function assertReadOnlyRequest(method, url) {
  const verb = String(method ?? 'GET').toUpperCase();
  if (SAFE_METHODS.has(verb)) return;
  if (verb === 'POST' && isReadOnlyPostAllowed(url)) return;
  throw new ReadOnlyViolation(
    `已拒绝 ${verb} ${url}：本插件强制只读（${POLICY_NAME}），`
    + '只允许 GET/HEAD/OPTIONS；POST 仅放行只读查询端点（Keystone 换 token、MeterSphere 列表查询）。'
    + '如需写操作，请直接在对应平台界面操作。',
    { method: verb, url },
  );
}

/**
 * 工具层校验：写 action 已从工具移除，被点名时给出明确原因。
 * @param {string} platform
 * @param {string} action
 * @param {readonly string[]} readActions 该工具当前开放的只读 action
 * @returns {ReadOnlyViolation}
 */
export function blockedActionError(platform, action, readActions) {
  return new ReadOnlyViolation(
    `[${platform}] 已拒绝 action=${action}：本插件强制只读（${POLICY_NAME}），`
    + '该操作会修改线上状态，已从工具中移除。'
    + `可用只读 action：${readActions.join(' / ')}。`,
    { action },
  );
}
