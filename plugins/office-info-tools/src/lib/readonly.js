/**
 * 平台写入策略：Redmine 读写，其余四个平台强制只读。
 *
 * 策略分两层：
 *
 * 1) 工具层：`office_redmine` 暴露受控的写 action（工单、评论、工时、Wiki、
 *    附件、关联、检查清单）；`office_license` / `office_metersphere` /
 *    `office_openstack` / `office_gitlab` 仍只暴露只读 action，历史写 action
 *    被点名时给出明确拒绝原因。
 * 2) 传输层：`src/lib/http.js` 的每个请求在发出前都经过 `assertReadOnlyRequest()`。
 *    - GET/HEAD/OPTIONS 放行；
 *    - 仅当调用方声明 `platform: 'redmine'` 且方法与路径命中 Redmine 写端点
 *      白名单时，才放行 POST/PUT/DELETE；
 *    - 其他 POST 只放行只读查询白名单（Keystone 换 token、MeterSphere 列表查询）；
 *    - 其他平台/其他端点一律失败关闭。
 *
 * @module office-info-tools/readonly
 */

/** 策略标识，供文档与测试引用。 */
export const POLICY_NAME = 'REDMINE_READ_WRITE';

/** 插件整体不再只读（仅 Redmine 可写）。 */
export const READ_ONLY = false;

/** 仍强制只读的平台。 */
export const READ_ONLY_PLATFORMS = Object.freeze(['license', 'metersphere', 'openstack', 'gitlab']);

/** 允许受控写入的平台。 */
export const WRITABLE_PLATFORMS = Object.freeze(['redmine']);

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

/**
 * Redmine 受控写端点白名单。只有声明 platform='redmine' 的请求才会命中。
 * 仅覆盖 RedDesk 对齐所需的工单、评论、工时、Wiki、附件、关联和检查清单端点。
 */
const REDMINE_WRITE_PATTERNS = [
  { method: 'POST', pattern: /\/issues\.json$/ },                 // 新建工单
  { method: 'PUT', pattern: /\/issues\/\d+\.json$/ },             // 编辑工单 / 评论 / 检查清单回退
  { method: 'POST', pattern: /\/issues\/\d+\/relations\.json$/ }, // 新建关联
  { method: 'POST', pattern: /\/time_entries\.json$/ },           // 登记工时
  { method: 'PUT', pattern: /\/time_entries\/\d+\.json$/ },       // 编辑工时
  { method: 'DELETE', pattern: /\/time_entries\/\d+\.json$/ },    // 删除工时
  { method: 'POST', pattern: /\/uploads\.json$/ },                // 上传附件
  { method: 'PUT', pattern: /\/projects\/[^/]+\/wiki\/.+\.json$/ }, // 新建/编辑 Wiki
  { method: 'PUT', pattern: /\/checklists\/\d+\.json$/ },         // 检查清单（插件端点）
  { method: 'PUT', pattern: /\/checklists\/done\/\d+\/?$/ },      // 检查清单（插件端点）
  { method: 'PUT', pattern: /\/checklists\/\d+\/done\/?$/ },      // 检查清单（插件端点）
];

/** 违反策略时抛出。 */
export class ReadOnlyViolation extends Error {
  /**
   * @param {string} message
   * @param {{method?: string, url?: string, action?: string, platform?: string}} [details]
   */
  constructor(message, details = {}) {
    super(message);
    this.name = 'ReadOnlyViolation';
    this.code = 'READ_ONLY';
    if (details.method !== undefined) this.method = details.method;
    if (details.url !== undefined) this.url = details.url;
    if (details.action !== undefined) this.action = details.action;
    if (details.platform !== undefined) this.platform = details.platform;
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
 * 判断一个请求是否为 Redmine 受控写端点。
 * @param {string} method
 * @param {string} url
 * @returns {boolean}
 */
export function isRedmineWriteAllowed(method, url) {
  const verb = String(method ?? 'GET').toUpperCase();
  const pathname = pathnameOf(url);
  return REDMINE_WRITE_PATTERNS.some((item) => item.method === verb && item.pattern.test(pathname));
}

/**
 * 传输层校验：在发出请求前调用，违反策略直接抛错。
 * @param {string} method
 * @param {string} url
 * @param {{platform?: string}} [options]
 * @returns {void}
 */
export function assertReadOnlyRequest(method, url, options = {}) {
  const verb = String(method ?? 'GET').toUpperCase();
  if (SAFE_METHODS.has(verb)) return;
  const platform = String(options?.platform ?? '').toLowerCase();
  if (platform === 'redmine' && isRedmineWriteAllowed(verb, url)) return;
  if (verb === 'POST' && isReadOnlyPostAllowed(url)) return;
  throw new ReadOnlyViolation(
    `已拒绝 ${verb} ${url}：仅 Redmine 已开放受控写端点（工单、评论、工时、Wiki、附件、关联、检查清单）；`
    + 'License / MeterSphere / OpenStack / GitLab 仍强制只读，Redmine 的非白名单请求也会被拒绝。',
    { method: verb, url, platform: platform || undefined },
  );
}

/**
 * 工具层校验：仍只读的平台若被点名写 action，给出明确原因。
 * @param {string} platform
 * @param {string} action
 * @param {readonly string[]} readActions 该工具当前开放的只读 action
 * @returns {ReadOnlyViolation}
 */
export function blockedActionError(platform, action, readActions) {
  return new ReadOnlyViolation(
    `[${platform}] 已拒绝 action=${action}：该平台仍强制只读（READ_ONLY；整体策略 ${POLICY_NAME}），`
    + '该操作会修改线上状态，已从工具中移除。'
    + `可用只读 action：${readActions.join(' / ')}。`,
    { action, platform },
  );
}
