/**
 * Redmine 平台工具（owner: 平台实现 A）。
 *
 * 工具名固定为 `office_redmine`：项目 / issue / wiki / 工时 / 搜索读取，以及
 * 受控的工单、评论、工时、Wiki、附件、关联与检查清单写入（RedDesk 写能力对齐）。
 * 认证方式：请求头 `X-Redmine-API-Key`。
 *
 * 实测坑位（见 docs/CONTRACT.md 与 productivity/redmine-access skill）：
 * - issue 列表默认只返回 open 状态，必须显式传 `status_id=*` 才能查全部；
 * - 分页 limit 最大 100；
 * - wiki 页面标题含中文时必须 encodeURIComponent；
 * - 工时区间用 Redmine 的 `spent_on=><from|to` 语法。
 */

import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { officeTool, dispatch, result, pick, formatTime } from '../lib/format.js';
import { request, buildQuery, truncate, OfficeHttpError } from '../lib/http.js';

/** Redmine 单页最大条数。 */
const MAX_LIMIT = 100;
/** wiki 正文默认回传字符数，避免工具结果膨胀。 */
const WIKI_TEXT_LIMIT = 8000;
/** wiki full=true 时的正文上限（编辑表单用）。 */
const WIKI_TEXT_LIMIT_FULL = 500000;
/** my_issues / my_updates 单页最多条数（会额外拉取讨论，保持克制）。 */
const MY_LIMIT_MAX = 50;
/** include_notes 时最多为多少条 issue 拉取讨论。 */
const MY_NOTES_MAX = 10;
/** 周工时视图最多统计的天数。 */
const WEEK_RANGE_MAX_DAYS = 31;
/** 周工时单实例最多拉取的记录数。 */
const WEEK_MAX_ENTRIES = 500;
/** 批量补全工时 issue 标题时每次查询的 issue 数。 */
const WEEK_ISSUE_BATCH = 50;
/** 附件上传上限（与 RedDesk 对齐）。 */
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
/** 支持的工单关联类型。 */
const RELATION_TYPES = new Set([
  'relates', 'duplicates', 'duplicated', 'blocks', 'blocked',
  'precedes', 'follows', 'copied_to', 'copied_from',
]);
/** Redmine 写 action 集合：用于并发安全与调用卡片类型判断。 */
const REDMINE_WRITE_ACTIONS = new Set([
  'issue_create', 'issue_update', 'issue_comment',
  'time_entry_create', 'time_entry_update', 'time_entry_delete',
  'wiki_update', 'attachment_upload', 'relation_create', 'checklist_toggle',
]);
/** 我的问题角色标签：assigned=指派给我、watched=我关注、reported=我报告的问题（author_id=me）。 */
const MY_ROLE_LABELS = { assigned: '指派给我', watched: '我关注', reported: '我报告的问题' };
const MY_ROLES = ['assigned', 'watched', 'reported'];

/**
 * 归一化 Redmine 实例配置：支持单实例（baseUrl/apiKey）或多实例（instances 数组/JSON 字符串）。
 * instances 非空时以 instances 为准，忽略顶层 baseUrl/apiKey（避免默认实例被隐式带入）。
 * @param {any} config
 * @returns {{name:string, baseUrl:string, apiKey:string, isDefault:boolean}[]}
 */
function normalizeInstances(config) {
  let list = [];
  const raw = config?.instances;
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      throw new Error('[redmine] instances / OFFICE_REDMINE_INSTANCES 必须是 JSON 数组（[{name, baseUrl, apiKey}]）');
    }
  }
  if (list.length === 0) {
    const baseUrl = String(config?.baseUrl ?? '').trim().replace(/\/+$/, '');
    const apiKey = String(config?.apiKey ?? '').trim();
    if (baseUrl === '' || apiKey === '') return [];
    return [{
      name: String(config?.name ?? 'default').trim() || 'default',
      baseUrl,
      apiKey,
      isDefault: true,
    }];
  }
  const out = [];
  const seen = new Set();
  for (let index = 0; index < list.length; index += 1) {
    const entry = list[index] ?? {};
    const baseUrl = String(entry.baseUrl ?? '').trim().replace(/\/+$/, '');
    const apiKey = String(entry.apiKey ?? '').trim();
    if (baseUrl === '' || apiKey === '') continue;
    let name = String(entry.name ?? entry.id ?? `instance-${index + 1}`).trim() || `instance-${index + 1}`;
    if (seen.has(name)) name = `${name}-${index + 1}`;
    seen.add(name);
    out.push({
      name,
      baseUrl,
      apiKey,
      isDefault: entry.default === true || entry.isDefault === true,
    });
  }
  if (out.length === 0) return [];
  const preferred = out.find((item) => item.isDefault) ?? out[0];
  for (const item of out) item.isDefault = item === preferred;
  return out;
}

/**
 * 并发受限的 map（保持结果顺序）。
 * @template T, R
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
async function mapLimit(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => run()));
  return results;
}

/**
 * 解析 since：支持相对时长（30m / 24h / 3d / 2w）与绝对时间（YYYY-MM-DD / ISO8601）。
 * @param {string} text
 * @param {number} [nowMs]
 * @returns {Date|undefined}
 */
function parseSince(text, nowMs = Date.now()) {
  const value = String(text ?? '').trim();
  if (value === '') return undefined;
  const relative = /^(\d+)\s*([mhdw])$/i.exec(value);
  if (relative) {
    const amount = Number(relative[1]);
    const unit = relative[2].toLowerCase();
    const unitMs = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 }[unit] || 0;
    if (unitMs > 0) return new Date(nowMs - amount * unitMs);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isNaN(date.getTime())) return date;
  }
  const date = new Date(value);
  if (!Number.isNaN(date.getTime())) return date;
  throw new Error(`[redmine] 无法解析时间 "${value}"；支持 30m / 24h / 3d / 2w 或 YYYY-MM-DD / ISO8601`);
}

/**
 * 把 Date 转成 Redmine 过滤可接受的 UTC ISO 文本。
 * @param {Date} date
 * @returns {string}
 */
function toIsoUtc(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * 把 state / status_id 映射成 Redmine 的 status_id 过滤值。
 * @param {any} value
 * @returns {string}
 */
function resolveStatusId(value) {
  const text = String(value ?? '').trim();
  if (text === '' || text.toLowerCase() === 'open') return 'open';
  if (text.toLowerCase() === 'closed') return 'closed';
  if (text === '*' || text.toLowerCase() === 'all') return '*';
  return text;
}

/**
 * 把目标版本（Redmine fixed_version）参数归一化成 fixed_version_id 过滤值。
 * 空/all/any=不过滤；*=任意版本；none/!*=未设置目标版本；其余按原值（版本 id）传。
 * @param {any} value
 * @returns {string}
 */
function resolveFixedVersionId(value) {
  const text = String(value ?? '').trim();
  if (text === '' || text.toLowerCase() === 'all' || text.toLowerCase() === 'any') return '';
  if (text === '*') return '*';
  if (text.toLowerCase() === 'none' || text === '!*') return '!*';
  return text;
}

/**
 * 解析项目列表参数（数组或逗号/空白分隔字符串）。
 * @param {any} value
 * @returns {string[]}
 */
function parseProjectIds(value) {
  if (Array.isArray(value)) return value.map((item) => String(item ?? '').trim()).filter(Boolean);
  return String(value ?? '').split(/[,\s]+/).map((item) => item.trim()).filter(Boolean);
}

/**
 * 构造 my_issues / my_updates 的 updated_on 过滤条件。
 * 优先级：from/to 区间 > since（含 my_updates 默认值）。
 * @param {any} args
 * @param {string} defaultSince
 * @returns {{clause?: string, description?: string, sinceDate?: Date}}
 */
function buildUpdatedOn(args, defaultSince = '') {
  const from = args?.from === undefined || args?.from === null ? '' : String(args.from).trim();
  const to = args?.to === undefined || args?.to === null ? '' : String(args.to).trim();
  const sinceText = args?.since !== undefined && args?.since !== null && String(args.since).trim() !== ''
    ? String(args.since).trim()
    : String(defaultSince ?? '').trim();
  let sinceDate;
  if (sinceText !== '') sinceDate = parseSince(sinceText);
  if (from !== '' || to !== '') {
    let clause;
    if (from !== '' && to !== '') clause = `><${from}|${to}`;
    else if (from !== '') clause = `>=${from}`;
    else clause = `<=${to}`;
    return {
      clause,
      description: `updated_on=${clause}`,
      sinceDate: from !== '' ? parseSince(from) : undefined,
    };
  }
  if (sinceDate !== undefined) {
    const iso = toIsoUtc(sinceDate);
    return { clause: `>=${iso}`, description: `updated_on>=${iso}`, sinceDate };
  }
  return {};
}

/**
 * 归一化分页参数：limit 1..100（默认 20），offset >= 0。
 * @param {any} args
 * @returns {{limit: number, offset: number}}
 */
function pageArgs(args) {
  const rawLimit = Number(args?.limit ?? 20);
  const rawOffset = Number(args?.offset ?? 0);
  const limit = Number.isFinite(rawLimit) ? Math.min(MAX_LIMIT, Math.max(1, Math.trunc(rawLimit))) : 20;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;
  return { limit, offset };
}

/** 两位补零。 */
function pad2(value) {
  return String(value).padStart(2, '0');
}

/**
 * 解析 YYYY-MM-DD 日期文本为 UTC 日期对象（仅用于日期运算，不受时区/DST 影响）。
 * @param {any} value
 * @param {string} [field]
 * @returns {{text:string, date:Date}}
 */
function parseDateOnly(value, field = '日期') {
  const text = String(value ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match === null) throw new Error(`[redmine] ${field} 必须是 YYYY-MM-DD 格式（当前 "${text}"）`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`[redmine] ${field} 不是有效日期（当前 "${text}"）`);
  }
  return { text, date };
}

/** UTC 日期对象转 YYYY-MM-DD。 */
function formatDateUtc(date) {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** 以本地“今天”计算本周（周一～周日）日期范围。 */
function currentWeekRange(now = new Date()) {
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const daysSinceMonday = (today.getUTCDay() + 6) % 7;
  const fromDate = new Date(today.getTime() - daysSinceMonday * 86_400_000);
  const toDate = new Date(fromDate.getTime() + 6 * 86_400_000);
  const dates = [];
  for (let index = 0; index < 7; index += 1) {
    dates.push(formatDateUtc(new Date(fromDate.getTime() + index * 86_400_000)));
  }
  return { from: formatDateUtc(fromDate), to: formatDateUtc(toDate), dates, defaulted: true };
}

/**
 * 解析周工时范围：缺省为本周一～周日；只给 from 或 to 时补齐为 7 天；最多 31 天。
 * @param {any} args
 * @returns {{from:string, to:string, dates:string[], defaulted:boolean}}
 */
function resolveWeekRange(args) {
  const rawFrom = args?.from === undefined || args?.from === null || String(args.from).trim() === ''
    ? null
    : parseDateOnly(args.from, 'from');
  const rawTo = args?.to === undefined || args?.to === null || String(args.to).trim() === ''
    ? null
    : parseDateOnly(args.to, 'to');
  if (rawFrom === null && rawTo === null) return currentWeekRange();
  let fromDate;
  let toDate;
  if (rawFrom !== null && rawTo !== null) {
    fromDate = rawFrom.date;
    toDate = rawTo.date;
  } else if (rawFrom !== null) {
    fromDate = rawFrom.date;
    toDate = new Date(fromDate.getTime() + 6 * 86_400_000);
  } else {
    toDate = rawTo.date;
    fromDate = new Date(toDate.getTime() - 6 * 86_400_000);
  }
  if (fromDate.getTime() > toDate.getTime()) throw new Error('[redmine] from 不能晚于 to');
  const dayCount = Math.round((toDate.getTime() - fromDate.getTime()) / 86_400_000) + 1;
  if (dayCount > WEEK_RANGE_MAX_DAYS) throw new Error(`[redmine] 工时区间最多 ${WEEK_RANGE_MAX_DAYS} 天`);
  const dates = [];
  for (let index = 0; index < dayCount; index += 1) {
    dates.push(formatDateUtc(new Date(fromDate.getTime() + index * 86_400_000)));
  }
  return { from: formatDateUtc(fromDate), to: formatDateUtc(toDate), dates, defaulted: false };
}

/** 日期文本的周几：1=周一 … 7=周日。 */
function weekdayNumber(dateText) {
  return ((new Date(`${dateText}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
}

/** 工时保留两位小数，避免浮点误差。 */
function roundHours(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/** 本地日期 YYYY-MM-DD。 */
function localTodayDate(now = new Date()) {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/**
 * 解析工时文本：1.5、1:30、2 h、1.5小时；返回 0～1000 的两位小数。
 * @param {any} raw
 * @returns {number}
 */
function parseHoursInput(raw) {
  let text = String(raw ?? '').trim();
  text = text.replace(/(小时|h)$/i, '').trim();
  if (text === '') throw new Error('[redmine] 请输入工时，如 1.5 或 1:30');
  let hours;
  if (text.includes(':')) {
    const parts = text.split(':');
    if (parts.length !== 2) throw new Error('[redmine] 时间格式应为 H:MM，如 1:30');
    const h = Number(parts[0].trim());
    const m = Number(parts[1].trim());
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0 || m >= 60) {
      throw new Error('[redmine] 时间格式应为 H:MM（分钟 0～59），如 1:30');
    }
    hours = h + m / 60;
  } else {
    hours = Number(text);
    if (!Number.isFinite(hours)) throw new Error('[redmine] 请输入有效工时数字，如 1.5 或 1:30');
  }
  if (hours <= 0 || hours > 1000) throw new Error('[redmine] 工时必须大于 0 且不超过 1000 小时');
  return roundHours(hours);
}

/** 必填正整数解析。 */
function requirePositiveInt(value, field) {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) throw new Error(`[redmine] ${field} 必须是正整数`);
  return num;
}

/**
 * 可选正整数：0/空 返回 null（调用方决定是否清空）；非数字报错。
 * @param {any} value
 * @param {string} field
 * @param {{allowMe?: boolean}} [options]
 * @returns {number|string|null}
 */
function optionalId(value, field, options = {}) {
  const text = String(value ?? '').trim();
  if (text === '') return null;
  if (options.allowMe === true && text.toLowerCase() === 'me') return 'me';
  if (text === '0') return null;
  const num = Number(text);
  if (!Number.isInteger(num) || num <= 0) throw new Error(`[redmine] ${field} 必须是正整数、me（仅指派人）或 0 表示清空`);
  return num;
}

/** 可选数字（用于预估工时）。 */
function optionalNumber(value, field, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined) return undefined;
  const text = String(value ?? '').trim();
  if (text === '') return null;
  const num = Number(text);
  if (!Number.isFinite(num) || num < min || num > max) throw new Error(`[redmine] ${field} 数值超出范围`);
  return num;
}

/** 可选百分比（0～100 整数）。 */
function optionalPercent(value, field) {
  if (value === undefined) return undefined;
  const text = String(value ?? '').trim();
  if (text === '') return null;
  const num = Number(text);
  if (!Number.isInteger(num) || num < 0 || num > 100) throw new Error(`[redmine] ${field} 必须是 0～100 的整数`);
  return num;
}

/** 可选日期文本；空串表示清空（仅用于可清空字段）。 */
function optionalDate(value, field) {
  if (value === undefined) return undefined;
  const text = String(value ?? '').trim();
  if (text === '') return null;
  parseDateOnly(text, field);
  return text;
}

/**
 * 把上传 token 参数归一化为 Redmine uploads 数组。
 * @param {any} value
 * @returns {Array<{token:string, filename:string, content_type?:string}>|undefined}
 */
function normalizeUploads(value) {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new Error('[redmine] uploads 必须是数组');
  return value.map((item) => {
    if (item === null || typeof item !== 'object') throw new Error('[redmine] uploads 元素应为 {token, filename}');
    const token = String(item.token ?? '').trim();
    const filename = String(item.filename ?? '').trim();
    if (token === '' || filename === '') throw new Error('[redmine] uploads 需要 token 和 filename（先调用 attachment_upload）');
    const out = { token, filename };
    const contentType = String(item.content_type ?? item.contentType ?? '').trim();
    if (contentType !== '') out.content_type = contentType;
    return out;
  });
}

/**
 * 把自定义字段对象/数组归一化为 Redmine 数组格式：[{id, value}]。
 * 支持 {"37":"高"}、[{"id":37,"value":"高"}] 或对应 JSON 字符串。
 * @param {any} value
 * @returns {Array<{id:number, value:any}>|undefined}
 */
function normalizeCustomFields(value) {
  if (value === undefined || value === null) return undefined;
  let raw = value;
  if (typeof raw === 'string') {
    if (raw.trim() === '') return undefined;
    try { raw = JSON.parse(raw); } catch { throw new Error('[redmine] custom_fields 不是合法 JSON'); }
  }
  const out = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item === null || typeof item !== 'object') throw new Error('[redmine] custom_fields 元素应为 {id,value}');
      const id = Number(item.id);
      if (!Number.isInteger(id) || id <= 0) throw new Error('[redmine] custom_fields.id 必须是正整数');
      out.push({ id, value: item.value });
    }
    return out;
  }
  if (typeof raw === 'object') {
    for (const [key, valueItem] of Object.entries(raw)) {
      const id = Number(key);
      if (!Number.isInteger(id) || id <= 0) throw new Error('[redmine] custom_fields 的键必须是数字 id');
      out.push({ id, value: valueItem });
    }
    return out;
  }
  throw new Error('[redmine] custom_fields 应为对象或数组');
}

/** 简单按扩展名推断附件类型；无法判断时交由 Redmine 处理。 */
function inferContentType(filename) {
  const ext = String(filename ?? '').toLowerCase().split('.').pop();
  const map = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
    json: 'application/json', zip: 'application/zip', log: 'text/plain', mp4: 'video/mp4',
  };
  return map[ext] ?? 'application/octet-stream';
}

/**
 * 把 Redmine 的 {id, name} 引用对象转成可读文本。
 * @param {any} value
 * @returns {string|undefined}
 */
function refName(value) {
  if (value === null || typeof value !== 'object') return undefined;
  if (typeof value.name === 'string' && value.name !== '') return value.name;
  if (value.id !== undefined) return `#${value.id}`;
  return undefined;
}

/**
 * 构造 Redmine 工具。
 * @param {{baseUrl: string, apiKey: string}} config
 * @returns {object[]} 宿主 ToolDefinition 数组
 */
export function createRedmineTools(config) {
  const normalized = normalizeInstances(config);
  const configured = normalized.length > 0;
  // 打包版默认不带登录信息：未配置时仍注册工具，调用时返回可读的初始化提示。
  const instances = configured
    ? normalized
    : [{
      name: 'default',
      baseUrl: String(config?.baseUrl ?? 'https://redmine.scutech.com/redmine').trim().replace(/\/+$/, '') || 'https://redmine.scutech.com/redmine',
      apiKey: '',
      isDefault: true,
    }];
  const defaultInstance = instances.find((item) => item.isDefault) ?? instances[0];
  const multiInstance = instances.length > 1;

  /**
   * 解析 instance 参数：省略=默认实例；'all' 仅聚合型 action 允许。
   * @param {any} value
   * @param {{allowAll?: boolean}} [options]
   * @returns {{name:string, baseUrl:string, apiKey:string, isDefault:boolean}[]}
   */
  function resolveInstances(value, options = {}) {
    const text = String(value ?? '').trim();
    if (text === '') return [defaultInstance];
    if (text.toLowerCase() === 'all') {
      if (options.allowAll === true) return instances;
      throw new Error(
        `[redmine] 该 action 不支持 instance=all；仅 my_issues / my_updates / filter_options / weekly_time 支持聚合全部实例。`
        + `可用实例：${instances.map((item) => item.name).join(' / ')}`,
      );
    }
    const found = instances.find((item) => item.name === text);
    if (found === undefined) {
      throw new Error(
        `[redmine] 未知实例 "${text}"；可用实例：${instances.map((item) => item.name).join(' / ')}（用 action=instances 查看）`,
      );
    }
    return [found];
  }

  /**
   * 发 GET 请求并返回解析后的 JSON。
   * @param {{baseUrl:string, apiKey:string}} instance
   * @param {string} path
   * @param {object} [options]
   * @param {AbortSignal} [options.signal]
   * @param {Record<string, any>} [options.query]
   * @returns {Promise<any>}
   */
  function assertConfigured(instance) {
    if (!instance.baseUrl || !instance.apiKey) {
      throw new Error(
        '[redmine] 尚未配置登录凭据（baseUrl/apiKey）。请在办公看板的“初始化/凭据设置”中填写；'
        + '或在插件 config.redmine / 环境变量 OFFICE_REDMINE_API_KEY 中提供。',
      );
    }
  }

  function redmineHeaders(instance, extra = {}) {
    return { 'X-Redmine-API-Key': instance.apiKey, Accept: 'application/json', ...extra };
  }

  async function getJson(instance, path, { signal, query } = {}) {
    assertConfigured(instance);
    const url = `${instance.baseUrl}${path}${buildQuery(query ?? {})}`;
    const { data } = await request(url, {
      headers: redmineHeaders(instance), signal, timeoutMs: 45000, platform: 'redmine',
    });
    return data;
  }

  /**
   * 发 Redmine JSON 写请求。所有写请求都会声明 platform='redmine'，并通过传输层白名单。
   * @param {{baseUrl:string, apiKey:string}} instance
   * @param {'POST'|'PUT'|'DELETE'} method
   * @param {string} path
   * @param {any} [payload]
   * @param {{signal?:AbortSignal, query?:Record<string,any>, timeoutMs?:number}} [options]
   */
  async function sendJson(instance, method, path, payload, { signal, query, timeoutMs = 45000 } = {}) {
    assertConfigured(instance);
    const url = `${instance.baseUrl}${path}${buildQuery(query ?? {})}`;
    const { data, status } = await request(url, {
      method,
      headers: redmineHeaders(instance),
      json: payload,
      signal,
      timeoutMs,
      platform: 'redmine',
      allowEmpty: true,
    });
    return { data, status };
  }

  /**
   * 发 x-www-form-urlencoded 写请求（检查清单插件兼容端点用）。
   */
  async function sendForm(instance, method, path, form, { signal, timeoutMs = 30000 } = {}) {
    assertConfigured(instance);
    const url = `${instance.baseUrl}${path}`;
    const { data, status } = await request(url, {
      method,
      headers: redmineHeaders(instance, { 'Content-Type': 'application/x-www-form-urlencoded' }),
      body: form,
      signal,
      timeoutMs,
      platform: 'redmine',
      allowEmpty: true,
    });
    return { data, status };
  }

  /**
   * 上传原始二进制附件（Redmine /uploads.json 接收 octet-stream）。
   */
  async function sendBinary(instance, path, buffer, { query, signal, timeoutMs = 120000 } = {}) {
    assertConfigured(instance);
    const url = `${instance.baseUrl}${path}${buildQuery(query ?? {})}`;
    const { data, status } = await request(url, {
      method: 'POST',
      headers: redmineHeaders(instance, { 'Content-Type': 'application/octet-stream' }),
      body: buffer,
      signal,
      timeoutMs,
      platform: 'redmine',
      allowEmpty: true,
    });
    return { data, status };
  }

  /** 读取检查清单；插件不存在/无权限时当作空列表。 */
  async function fetchChecklists(instance, issueId, signal) {
    try {
      const data = await getJson(instance, `/issues/${issueId}/checklists.json`, { signal });
      return Array.isArray(data?.checklists) ? data.checklists : [];
    } catch (error) {
      if (error instanceof OfficeHttpError && [403, 404, 405].includes(error.status)) return [];
      throw error;
    }
  }

  /**
   * 当前 API Key 对应的用户。注意：Redmine 会在响应里回传 api_key，绝不能透出给模型。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function currentUser(args, ctx, inst) {
    const data = await getJson(inst, '/users/current.json', { signal: ctx?.signal });
    const user = data?.user ?? {};
    const name = [user.firstname, user.lastname].filter(Boolean).join(' ').trim();
    return result('redmine', 'current_user', {
      summary: `${multiInstance ? `[${inst.name}] ` : ''}${user.login ?? '未知'}（${name || '未命名'}） id=${user.id ?? '?'}`,
      lines: [
        `- id=${user.id ?? '?'} login=${user.login ?? '?'} 姓名=${name || '未命名'} admin=${user.admin === true}`,
        `- 创建时间=${formatTime(user.created_on) ?? '-'} 最后登录=${formatTime(user.last_login_on) ?? '-'}`,
      ],
      items: [{
        ...pick(user, {
          id: null,
          login: null,
          firstname: null,
          lastname: null,
          admin: null,
          created_on: null,
          last_login_on: null,
        }),
        instance: inst.name,
      }],
    });
  }

  /**
   * 项目列表。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function projects(args, ctx, inst) {
    const { limit, offset } = pageArgs(args);
    const data = await getJson(inst, '/projects.json', {
      signal: ctx?.signal,
      query: { limit, offset },
    });
    const list = Array.isArray(data?.projects) ? data.projects : [];
    const items = list.map((project) => ({
      ...pick(project, {
        id: null,
        identifier: null,
        name: null,
        status: null,
        description: null,
        created_on: null,
      }),
      instance: inst.name,
    }));
    const total = Number.isInteger(data?.total_count) ? data.total_count : undefined;
    const more = Number.isInteger(total) && offset + list.length < total
      ? `当前返回 offset=${offset} 起的 ${list.length} 条，可用 offset 继续翻页（共 ${total} 条，limit≤${MAX_LIMIT}）。`
      : undefined;
    return result('redmine', 'projects', {
      summary: `第 ${offset + 1}-${offset + list.length} 个项目`,
      lines: list.map((project) => {
        const desc = project.description ? `（${truncate(project.description, 80)}）` : '';
        return `- ${project.id} ${project.identifier} ${project.name}${desc}`;
      }),
      items,
      total,
      note: more,
    });
  }

  /**
   * issue 列表。默认 status_id=*（全部状态），这是本平台最大的坑。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function issues(args, ctx, inst) {
    const { limit, offset } = pageArgs(args);
    const statusId = String(args?.status_id ?? '*').trim() || '*';
    const fixedVersionId = resolveFixedVersionId(args?.fixed_version_id);
    const query = {
      project_id: args?.project,
      tracker_id: args?.tracker_id,
      status_id: statusId,
      fixed_version_id: fixedVersionId || undefined,
      assigned_to_id: args?.assigned_to_id,
      author_id: args?.author_id,
      watcher_id: args?.watcher_id,
      subject: args?.subject,
      sort: args?.sort ?? 'updated_on:desc',
      limit,
      offset,
    };
    const data = await getJson(inst, '/issues.json', { signal: ctx?.signal, query });
    const list = Array.isArray(data?.issues) ? data.issues : [];
    const items = list.map((issue) => {
      const base = pick(issue, {
        id: null,
        subject: null,
        done_ratio: null,
        spent_hours: null,
        created_on: null,
        updated_on: null,
      });
      return {
        ...base,
        instance: inst.name,
        web_url: `${inst.baseUrl}/issues/${issue.id}`,
        project: issue.project?.name,
        project_id: issue.project?.id,
        tracker: issue.tracker?.name,
        status: issue.status?.name,
        status_id: issue.status?.id,
        is_closed: issue.status?.is_closed,
        priority: issue.priority?.name,
        author: issue.author?.name,
        assigned_to: issue.assigned_to?.name,
        fixed_version: issue.fixed_version?.name,
        fixed_version_id: issue.fixed_version?.id,
      };
    });
    const total = Number.isInteger(data?.total_count) ? data.total_count : undefined;
    const noteParts = [];
    if (fixedVersionId !== '') noteParts.push(`目标版本过滤=${fixedVersionId}`);
    if (statusId === '*') noteParts.push('已按 status_id=* 查询全部状态（Redmine 默认只返回 open）');
    if (Number.isInteger(total) && offset + list.length < total) {
      noteParts.push(`分页：offset=${offset} 返回 ${list.length} 条，共 ${total} 条；用 offset 翻页（limit≤${MAX_LIMIT}）`);
    }
    return result('redmine', 'issues', {
      summary: `状态筛选=${statusId}${fixedVersionId ? `，目标版本=${fixedVersionId}` : ''}，返回 ${list.length} 条 issue`,
      lines: list.map((issue) => {
        const status = issue.status?.name ?? '?';
        const project = issue.project?.name ?? '?';
        const assignee = issue.assigned_to?.name ?? '未指派';
        return `- #${issue.id} [${status}] ${truncate(issue.subject ?? '', 90)} | 项目=${project} | 目标版本=${issue.fixed_version?.name ?? '无'} | 指派=${assignee} | 更新=${formatTime(issue.updated_on) ?? '-'}`;
      }),
      items,
      total,
      note: noteParts.length > 0 ? noteParts.join('；') : undefined,
    });
  }

  /**
   * 单个 issue 详情（含评论 journals）。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function issue(args, ctx, inst) {
    const issueId = Number(args?.issue_id ?? args?.id);
    if (!Number.isInteger(issueId) || issueId <= 0) {
      throw new Error('[redmine] issue action 需要 issue_id（正整数）');
    }
    const full = args?.full === true;
    // 编辑表单需要更多字段；普通读取保持精简。旧实例不支持某些 include 时逐级降级。
    let data;
    try {
      data = await getJson(inst, `/issues/${issueId}.json`, {
        signal: ctx?.signal,
        query: { include: 'journals,attachments,relations,children,watchers,allowed_statuses' },
      });
    } catch (error) {
      if (!(error instanceof OfficeHttpError) || ![400, 404, 422].includes(error.status)) throw error;
      try {
        data = await getJson(inst, `/issues/${issueId}.json`, {
          signal: ctx?.signal,
          query: { include: 'journals' },
        });
      } catch (fallbackError) {
        if (!(fallbackError instanceof OfficeHttpError) || ![400, 404, 422].includes(fallbackError.status)) throw fallbackError;
        data = await getJson(inst, `/issues/${issueId}.json`, { signal: ctx?.signal });
      }
    }
    const detail = data?.issue ?? {};
    const checklists = await fetchChecklists(inst, issueId, ctx?.signal).catch(() => []);
    const journals = Array.isArray(detail.journals) ? detail.journals : [];
    const notes = journals
      .filter((journal) => typeof journal?.notes === 'string' && journal.notes.trim() !== '')
      .slice(-10)
      .map((journal) => ({
        id: journal.id,
        user: refName(journal.user),
        created_on: journal.created_on,
        notes: truncate(journal.notes, 500),
      }));
    const description = typeof detail.description === 'string' ? detail.description : '';
    const descriptionLimit = full ? 50000 : 4000;
    const descriptionTruncated = description.length > descriptionLimit;
    const fields = pick(detail, {
      id: null,
      subject: null,
      done_ratio: null,
      spent_hours: null,
      total_spent_hours: null,
      estimated_hours: null,
      start_date: null,
      due_date: null,
      created_on: null,
      updated_on: null,
      closed_on: null,
      is_private: null,
    });
    const attachments = (Array.isArray(detail.attachments) ? detail.attachments : []).map((file) => ({
      id: file.id, filename: file.filename, filesize: file.filesize,
      content_type: file.content_type, created_on: file.created_on, author: refName(file.author),
    }));
    const relations = (Array.isArray(detail.relations) ? detail.relations : []).map((relation) => ({
      id: relation.id, issue_id: relation.issue_id, issue_to_id: relation.issue_to_id,
      relation_type: relation.relation_type,
    }));
    const children = (Array.isArray(detail.children) ? detail.children : []).map((child) => ({
      id: child.id, subject: child.subject,
      tracker: child.tracker?.name, status: child.status?.name,
    }));
    const allowedStatuses = (Array.isArray(detail.allowed_statuses) ? detail.allowed_statuses : [])
      .filter((item) => item && Number.isInteger(item.id))
      .map((item) => ({ id: item.id, name: String(item.name ?? '') }));
    const customFields = (Array.isArray(detail.custom_fields) ? detail.custom_fields : []).map((field) => ({
      id: field.id, name: field.name, multiple: field.multiple === true, value: field.value,
    }));
    const normalizedChecklists = (Array.isArray(checklists) ? checklists : []).map((item) => ({
      id: item.id, subject: item.subject, is_done: item.is_done === true,
      position: item.position, is_section: item.is_section === true,
    }));
    const items = [{
      ...fields,
      instance: inst.name,
      web_url: `${inst.baseUrl}/issues/${detail.id ?? issueId}`,
      project: detail.project?.name,
      project_id: detail.project?.id,
      tracker: detail.tracker?.name,
      tracker_id: detail.tracker?.id,
      status: detail.status?.name,
      status_id: detail.status?.id,
      is_closed: detail.status?.is_closed,
      priority: detail.priority?.name,
      priority_id: detail.priority?.id,
      author: detail.author?.name,
      author_id: detail.author?.id,
      assigned_to: detail.assigned_to?.name,
      assigned_to_id: detail.assigned_to?.id,
      category: detail.category?.name,
      category_id: detail.category?.id,
      parent_id: detail.parent?.id,
      fixed_version: detail.fixed_version?.name,
      fixed_version_id: detail.fixed_version?.id,
      description: truncate(description, descriptionLimit),
      description_full: full ? description : undefined,
      description_truncated: descriptionTruncated,
      description_length: description.length,
      custom_fields: customFields,
      attachments,
      relations,
      children,
      allowed_statuses: allowedStatuses,
      checklists: normalizedChecklists,
      journals_count: journals.length,
      notes,
    }];
    const lines = [
      `- #${detail.id ?? issueId} [${detail.status?.name ?? '?'}] ${detail.subject ?? ''}`,
      `- 项目=${detail.project?.name ?? '?'} 跟踪=${detail.tracker?.name ?? '?'} 优先级=${detail.priority?.name ?? '?'}`,
      `- 作者=${detail.author?.name ?? '?'} 指派=${detail.assigned_to?.name ?? '未指派'} 进度=${detail.done_ratio ?? 0}%`,
      `- 创建=${formatTime(detail.created_on) ?? '-'} 更新=${formatTime(detail.updated_on) ?? '-'} 关闭=${formatTime(detail.closed_on) ?? '-'}`,
      `- 评论 ${journals.length} 条${notes.length > 0 ? `（最近 ${notes.length} 条附后）` : ''} / 附件 ${attachments.length} / 关联 ${relations.length} / 子任务 ${children.length} / 检查项 ${normalizedChecklists.length}`,
    ];
    if (description !== '') {
      lines.push('', '描述：', truncate(description, 3000));
    }
    if (notes.length > 0) {
      lines.push('', '最近评论：');
      for (const note of notes) {
        lines.push(`- ${formatTime(note.created_on) ?? '-'} ${note.user ?? '?'}：${note.notes.replace(/\s+/g, ' ')}`);
      }
    }
    const noteParts = [];
    if (descriptionTruncated) noteParts.push(`描述已截断为 ${descriptionLimit} 字符（原文 ${description.length} 字符）；编辑长描述请直接到 Redmine 操作或使用 full 读取。`);
    if (full) noteParts.push('full=true：返回写入表单所需的 ID、完整描述（上限 50000 字符）、关联、附件与检查项。');
    return result('redmine', 'issue', {
      summary: `#${detail.id ?? issueId} ${truncate(String(detail.subject ?? ''), 60)}`,
      lines,
      items,
      note: noteParts.length > 0 ? noteParts.join('；') : undefined,
    });
  }

  /**
   * 项目 wiki：page 为空时返回目录 index，否则返回页面正文。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function wiki(args, ctx, inst) {
    const project = String(args?.project ?? '').trim();
    if (project === '') {
      throw new Error('[redmine] wiki action 需要 project（项目 identifier，如 auto、dbackup2）');
    }
    const page = String(args?.wiki_page ?? '').trim();
    const full = args?.full === true;
    const projectSegment = encodeURIComponent(project);
    if (page === '') {
      const data = await getJson(inst, `/projects/${projectSegment}/wiki/index.json`, { signal: ctx?.signal });
      const pages = Array.isArray(data?.wiki_pages) ? data.wiki_pages : [];
      const items = pages.map((wikiPage) => ({
        ...pick(wikiPage, {
          title: null,
          version: null,
          created_on: null,
          updated_on: null,
        }),
        instance: inst.name,
      }));
      return result('redmine', 'wiki', {
        summary: `项目 ${project} 的 wiki 目录`,
        lines: pages.map((wikiPage) => {
          const parent = wikiPage.parent?.title ? `（父：${wikiPage.parent.title}）` : '';
          return `- ${wikiPage.title}${parent} v${wikiPage.version ?? '?'} 更新=${formatTime(wikiPage.updated_on) ?? '-'}`;
        }),
        items,
        total: pages.length,
        note: '指定 wiki_page 参数可获取页面正文；标题含中文/空格时由工具自动编码。',
      });
    }
    const pageSegment = encodeURIComponent(page);
    const data = await getJson(inst, `/projects/${projectSegment}/wiki/${pageSegment}.json`, { signal: ctx?.signal });
    const wikiPage = data?.wiki_page ?? {};
    const text = typeof wikiPage.text === 'string' ? wikiPage.text : '';
    const parent = wikiPage.parent?.title;
    const textLimit = full ? WIKI_TEXT_LIMIT_FULL : WIKI_TEXT_LIMIT;
    const textTruncated = text.length > textLimit;
    const noteParts = [];
    if (textTruncated) noteParts.push(`正文已截断为 ${textLimit} 字符（原文 ${text.length} 字符）；编辑长正文请使用 full=true 或到 Redmine 操作。`);
    if (full) noteParts.push('full=true：返回编辑表单所需的完整正文（上限 500000 字符）与版本号。');
    return result('redmine', 'wiki', {
      summary: `${project} / ${wikiPage.title ?? page}（v${wikiPage.version ?? '?'}）`,
      lines: [
        `- 标题=${wikiPage.title ?? page}${parent ? ` 父=${parent}` : ''} 版本=${wikiPage.version ?? '?'}`,
        `- 作者=${wikiPage.author?.name ?? '?'} 创建=${formatTime(wikiPage.created_on) ?? '-'} 更新=${formatTime(wikiPage.updated_on) ?? '-'}`,
        '',
        truncate(text, Math.min(textLimit, 3000)),
      ],
      items: [{
        instance: inst.name,
        title: wikiPage.title ?? page,
        parent: parent ?? null,
        version: wikiPage.version,
        author: wikiPage.author?.name,
        created_on: wikiPage.created_on,
        updated_on: wikiPage.updated_on,
        text: truncate(text, textLimit),
        ...(full ? { text_full: text } : {}),
        text_length: text.length,
        text_truncated: textTruncated,
      }],
      note: noteParts.length > 0 ? noteParts.join('；') : undefined,
    });
  }

  /**
   * 工时记录。spent_on 使用 Redmine 的 `><from|to`（含边界）语法。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function timeEntries(args, ctx, inst) {
    const { limit, offset } = pageArgs(args);
    const from = args?.from === undefined ? undefined : String(args.from).trim();
    const to = args?.to === undefined ? undefined : String(args.to).trim();
    let spentOn;
    if (from && to) spentOn = `><${from}|${to}`;
    else if (from) spentOn = `>=${from}`;
    else if (to) spentOn = `<=${to}`;
    const data = await getJson(inst, '/time_entries.json', {
      signal: ctx?.signal,
      query: {
        user_id: args?.user_id ?? 'me',
        project_id: args?.project,
        spent_on: spentOn,
        sort: args?.sort ?? 'spent_on:desc',
        limit,
        offset,
      },
    });
    const list = Array.isArray(data?.time_entries) ? data.time_entries : [];
    const pageHours = list.reduce((sum, entry) => sum + (Number(entry?.hours) || 0), 0);
    const items = list.map((entry) => ({
      id: entry.id,
      instance: inst.name,
      project: entry.project?.name,
      project_id: entry.project?.id,
      issue_id: entry.issue?.id,
      user: entry.user?.name,
      activity: entry.activity?.name,
      activity_id: entry.activity?.id,
      hours: entry.hours,
      comments: entry.comments || undefined,
      spent_on: entry.spent_on,
      created_on: entry.created_on,
      updated_on: entry.updated_on,
    }));
    const total = Number.isInteger(data?.total_count) ? data.total_count : undefined;
    const noteParts = [];
    if (spentOn !== undefined) noteParts.push(`spent_on 过滤=${spentOn}`);
    if (Number.isInteger(total) && offset + list.length < total) {
      noteParts.push(`分页：offset=${offset} 返回 ${list.length} 条，共 ${total} 条（limit≤${MAX_LIMIT}）`);
    }
    return result('redmine', 'time_entries', {
      summary: `${spentOn ?? '全部时间'} 共 ${list.length} 条，本页合计 ${pageHours.toFixed(2)} 小时`,
      lines: list.map((entry) => {
        const issue = entry.issue?.id ? ` issue#${entry.issue.id}` : '';
        const comments = entry.comments ? ` 备注=${truncate(entry.comments, 60)}` : '';
        return `- ${entry.spent_on} ${entry.project?.name ?? '?'}${issue} ${entry.hours}h ${entry.activity?.name ?? ''}${comments}`;
      }),
      items,
      total,
      note: noteParts.length > 0 ? noteParts.join('；') : undefined,
    });
  }

  /**
   * 为一批工时记录补全 issue 标题（按 issue_id 批量查询；失败不影响主数据）。
   * @param {{name:string, baseUrl:string}} inst
   * @param {any[]} entries
   * @param {any} ctx
   * @returns {Promise<string[]>} 失败的批次说明
   */
  async function fillTimeIssueSubjects(inst, entries, ctx) {
    const ids = [...new Set(entries
      .map((entry) => entry?.issue_id)
      .filter((id) => Number.isInteger(id) && id > 0))];
    if (ids.length === 0) return [];
    const subjects = new Map();
    const failures = [];
    for (let start = 0; start < ids.length; start += WEEK_ISSUE_BATCH) {
      const chunk = ids.slice(start, start + WEEK_ISSUE_BATCH);
      try {
        const data = await getJson(inst, '/issues.json', {
          signal: ctx?.signal,
          query: { issue_id: chunk.join(','), status_id: '*', limit: 100 },
        });
        for (const issue of data?.issues ?? []) {
          if (issue?.id !== undefined && typeof issue?.subject === 'string') subjects.set(issue.id, issue.subject);
        }
      } catch (error) {
        failures.push(`[${inst.name}] issue 标题：${truncate(String(error?.message ?? error), 120)}`);
      }
    }
    for (const entry of entries) {
      const subject = subjects.get(entry?.issue_id);
      if (subject !== undefined) entry.issue_subject = subject;
    }
    return failures;
  }

  /**
   * 拉取单个实例指定日期范围内的全部“我的”工时（分页上限用于防止意外大范围查询）。
   * @param {{name:string, baseUrl:string}} inst
   * @param {{from:string, to:string}} range
   * @param {any} ctx
   * @param {any} args
   * @returns {Promise<{entries:any[], totalCount:number|undefined, truncated:boolean}>}
   */
  async function fetchWeekEntries(inst, range, ctx, args) {
    const entries = [];
    let offset = 0;
    let totalCount;
    while (offset < WEEK_MAX_ENTRIES) {
      const data = await getJson(inst, '/time_entries.json', {
        signal: ctx?.signal,
        query: {
          user_id: 'me',
          project_id: args?.project,
          spent_on: `><${range.from}|${range.to}`,
          sort: 'spent_on:asc',
          limit: MAX_LIMIT,
          offset,
        },
      });
      const list = Array.isArray(data?.time_entries) ? data.time_entries : [];
      if (Number.isInteger(data?.total_count)) totalCount = data.total_count;
      for (const entry of list) {
        const issueId = entry?.issue?.id;
        const spentOn = typeof entry?.spent_on === 'string' ? entry.spent_on : '';
        entries.push({
          id: entry.id,
          instance: inst.name,
          project: entry.project?.name,
          project_id: entry.project?.id,
          issue_id: issueId,
          issue_url: issueId ? `${inst.baseUrl}/issues/${issueId}` : undefined,
          user: entry.user?.name,
          activity: entry.activity?.name,
          activity_id: entry.activity?.id,
          hours: Number(entry.hours) || 0,
          comments: typeof entry.comments === 'string' && entry.comments.trim() !== ''
            ? truncate(entry.comments, 500)
            : undefined,
          spent_on: spentOn,
          weekday: spentOn === '' ? undefined : weekdayNumber(spentOn),
          created_on: entry.created_on,
          updated_on: entry.updated_on,
        });
      }
      offset += list.length;
      if (list.length === 0) break;
      if (Number.isInteger(totalCount) && offset >= totalCount) break;
    }
    const truncated = Number.isInteger(totalCount)
      ? entries.length < totalCount
      : entries.length >= WEEK_MAX_ENTRIES;
    return { entries, totalCount, truncated };
  }

  /**
   * 本周工时（只读聚合）：默认统计本周一～周日，支持 instance=all；返回每天合计与明细。
   * 数据来自 /time_entries.json 与 /issues.json（批量补全 issue 标题）；不提供编辑/删除。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function weeklyTime(args, ctx) {
    const range = resolveWeekRange(args);
    const selectedInstances = resolveInstances(args?.instance, { allowAll: true });
    const results = await mapLimit(selectedInstances, 4, async (inst) => {
      try {
        const fetched = await fetchWeekEntries(inst, range, ctx, args);
        const subjectErrors = await fillTimeIssueSubjects(inst, fetched.entries, ctx);
        return {
          inst,
          entries: fetched.entries,
          truncated: fetched.truncated,
          totalCount: fetched.totalCount,
          subjectErrors,
        };
      } catch (error) {
        return { inst, error: String(error?.message ?? error) };
      }
    });
    const successes = results.filter((item) => item.error === undefined);
    const failures = results.filter((item) => item.error !== undefined);
    if (successes.length === 0) {
      throw new Error(failures[0]?.error ?? '[redmine] 无法读取工时记录');
    }
    const allEntries = successes.flatMap((item) => item.entries)
      .sort((a, b) => (a.spent_on ?? '').localeCompare(b.spent_on ?? '')
        || (a.id ?? 0) - (b.id ?? 0)
        || String(a.instance ?? '').localeCompare(String(b.instance ?? '')));
    const byDate = new Map();
    for (const entry of allEntries) {
      if (entry.spent_on === '') continue;
      if (!byDate.has(entry.spent_on)) byDate.set(entry.spent_on, []);
      byDate.get(entry.spent_on).push(entry);
    }
    const dates = [...new Set([...range.dates, ...byDate.keys()])].sort();
    const days = dates.map((date) => {
      const entries = byDate.get(date) ?? [];
      return {
        date,
        weekday: weekdayNumber(date),
        total_hours: roundHours(entries.reduce((sum, entry) => sum + entry.hours, 0)),
        count: entries.length,
      };
    });
    const totalHours = roundHours(allEntries.reduce((sum, entry) => sum + entry.hours, 0));
    const daysWithEntries = days.filter((day) => day.count > 0).length;
    const instanceNames = successes.map((item) => item.inst.name);
    const errors = failures.map((item) => `[${item.inst.name}] ${item.error}`);
    const subjectErrors = successes.flatMap((item) => item.subjectErrors ?? []);
    const truncated = successes.some((item) => item.truncated === true);
    const weekLabels = ['一', '二', '三', '四', '五', '六', '日'];
    const dateLabel = (date) => `${date}（周${weekLabels[weekdayNumber(date) - 1]}）`;
    const lines = [];
    if (allEntries.length === 0) lines.push('- 无工时记录');
    for (const date of [...byDate.keys()].sort()) {
      const entries = byDate.get(date) ?? [];
      const dayHours = roundHours(entries.reduce((sum, entry) => sum + entry.hours, 0));
      lines.push(`- ${dateLabel(date)} 合计 ${dayHours.toFixed(2)} h（${entries.length} 条）`);
      for (const entry of entries) {
        const issue = entry.issue_id
          ? `#${entry.issue_id}${entry.issue_subject ? ` ${truncate(entry.issue_subject, 80)}` : ''}`
          : '';
        const instanceText = instanceNames.length > 1 ? ` | 实例=${entry.instance}` : '';
        lines.push(`  - ${entry.hours}h${instanceText} | 项目=${entry.project ?? '-'}${issue ? ` | ${issue}` : ''} | 活动=${entry.activity ?? '-'}${entry.comments ? ` | 备注=${truncate(entry.comments, 100)}` : ''}`);
      }
    }
    const noteParts = [];
    if (range.defaulted) noteParts.push('未指定 from/to，按本周（周一至周日）统计');
    if (args?.project !== undefined && args?.project !== null && String(args.project).trim() !== '') {
      noteParts.push(`项目过滤=${String(args.project).trim()}`);
    }
    if (truncated) noteParts.push(`单实例最多拉取 ${WEEK_MAX_ENTRIES} 条工时，结果可能不完整`);
    if (errors.length > 0) noteParts.push(`部分实例失败：${errors.join('；')}`);
    if (subjectErrors.length > 0) noteParts.push(`部分 issue 标题未获取：${subjectErrors.join('；')}`);
    const summary = allEntries.length === 0
      ? `工时 ${range.from} ~ ${range.to}：暂无记录`
      : `工时 ${range.from} ~ ${range.to}：合计 ${totalHours.toFixed(2)} 小时，${allEntries.length} 条，${daysWithEntries} 天有记录`;
    return result('redmine', 'weekly_time', {
      summary,
      lines,
      items: allEntries,
      total: allEntries.length,
      counts: { entries: allEntries.length, days_with_entries: daysWithEntries, instances: successes.length },
      meta: {
        range: { from: range.from, to: range.to },
        total_hours: totalHours,
        days,
        instances: instanceNames,
        errors,
        subject_errors: subjectErrors,
        truncated,
      },
      note: noteParts.length > 0 ? noteParts.join('；') : undefined,
    });
  }

  /**
   * 全局搜索。
   * @param {any} args
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function search(args, ctx, inst) {
    const query = String(args?.query ?? args?.q ?? '').trim();
    if (query === '') {
      throw new Error('[redmine] search action 需要 query（搜索关键字）');
    }
    const { limit } = pageArgs(args);
    const offset = Math.max(0, Number(args?.offset ?? 0) || 0);
    const data = await getJson(inst, '/search.json', {
      signal: ctx?.signal,
      query: {
        q: query,
        scope: args?.scope,
        limit,
        offset,
      },
    });
    const list = Array.isArray(data?.results) ? data.results : [];
    const items = list.map((hit) => ({
      id: hit.id,
      instance: inst.name,
      title: hit.title,
      type: hit.type,
      url: hit.url,
      description: typeof hit.description === 'string' ? truncate(hit.description, 300) : undefined,
    }));
    const total = Number.isInteger(data?.total_count) ? data.total_count : undefined;
    const noteParts = [];
    if (Number.isInteger(total) && total >= 10000) {
      noteParts.push('服务端对搜索结果总数有封顶（10000），请用更精确的关键字或加 scope 缩小范围。');
    }
    if (Number.isInteger(total) && offset + list.length < total) {
      noteParts.push(`分页：offset=${offset} 返回 ${list.length} 条，共 ${total} 条（limit≤${MAX_LIMIT}）。`);
    }
    return result('redmine', 'search', {
      summary: `“${query}” 命中 ${list.length} 条`,
      lines: list.map((hit) => {
        const type = hit.type === '_doc' ? 'issue' : (hit.type ?? '结果');
        return `- [${type}] ${truncate(String(hit.title ?? ''), 100)}${hit.url ? ` | ${hit.url}` : ''}`;
      }),
      items,
      total,
      note: noteParts.length > 0 ? noteParts.join('；') : undefined,
    });
  }

  /** 单实例 action 包装：解析 instance 参数后交给具体 handler。 */
  function withInstance(handler) {
    return async (args, ctx) => {
      const [inst] = resolveInstances(args?.instance);
      return handler(args, ctx, inst);
    };
  }

  /**
   * 筛选选项：状态列表 + 目标版本列表（供看板筛选与模型查询）。
   * 状态来自 /issue_statuses.json；目标版本来自 projects 参数指定的项目（省略时从我的问题 top10 推断项目）。
   * @param {any} args
   * @param {any} ctx
   */
  async function filterOptions(args, ctx) {
    const selected = resolveInstances(args?.instance, { allowAll: true });
    const projectsProvided = args?.projects !== undefined || args?.project_ids !== undefined || args?.project !== undefined;
    const givenProjects = parseProjectIds(args?.projects ?? args?.project_ids ?? args?.project);
    const statusMap = new Map();
    const versionMap = new Map();
    const failures = [];
    const projectIdsUsed = new Set();
    await mapLimit(selected, 4, async (inst) => {
      try {
        const data = await getJson(inst, '/issue_statuses.json', { signal: ctx?.signal });
        for (const item of data?.issue_statuses ?? []) {
          if (!Number.isInteger(item?.id) || typeof item?.name !== 'string') continue;
          const existing = statusMap.get(item.id) ?? { id: item.id, name: item.name, is_closed: item.is_closed === true, instances: [] };
          if (!existing.instances.includes(inst.name)) existing.instances.push(inst.name);
          statusMap.set(item.id, existing);
        }
      } catch (error) {
        failures.push(`[${inst.name}] 状态列表：${truncate(String(error?.message ?? error), 120)}`);
      }
      let ids = [...givenProjects];
      if (ids.length === 0 && !projectsProvided) {
        for (const role of ['assigned_to_id', 'watcher_id']) {
          try {
            const data = await getJson(inst, '/issues.json', {
              signal: ctx?.signal,
              query: { [role]: 'me', status_id: 'open', limit: 10, sort: 'updated_on:desc' },
            });
            for (const issue of data?.issues ?? []) {
              if (issue?.project?.id !== undefined) ids.push(String(issue.project.id));
            }
          } catch (error) {
            failures.push(`[${inst.name}] 我的问题项目：${truncate(String(error?.message ?? error), 120)}`);
          }
        }
        ids = [...new Set(ids)];
      }
      await mapLimit(ids, 4, async (projectId) => {
        projectIdsUsed.add(String(projectId));
        try {
          const data = await getJson(inst, `/projects/${encodeURIComponent(String(projectId))}/versions.json`, { signal: ctx?.signal });
          for (const version of data?.versions ?? []) {
            if (!Number.isInteger(version?.id) || typeof version?.name !== 'string') continue;
            const key = String(version.id);
            const item = {
              id: version.id,
              name: version.name,
              status: typeof version.status === 'string' ? version.status : '',
              project: version.project?.name,
              project_id: version.project?.id ?? (Number.isFinite(Number(projectId)) ? Number(projectId) : undefined),
              instance: inst.name,
            };
            const existing = versionMap.get(key);
            if (existing === undefined) versionMap.set(key, item);
            else if (existing.project === undefined) existing.project = item.project;
          }
        } catch (error) {
          failures.push(`[${inst.name}] 项目 ${projectId} 版本：${truncate(String(error?.message ?? error), 120)}`);
        }
      });
    });
    const statuses = [...statusMap.values()];
    const statusRank = { open: 0, locked: 1, closed: 2 };
    const versions = [...versionMap.values()].sort((a, b) => (
      ((statusRank[a.status] ?? 3) - (statusRank[b.status] ?? 3))
      || String(a.project ?? '').localeCompare(String(b.project ?? ''), 'zh')
      || String(a.name).localeCompare(String(b.name), 'zh', { numeric: true })
    ));
    const versionLineLimit = 40;
    const lines = [];
    if (statuses.length > 0) {
      lines.push(`- 状态 ${statuses.length} 个：${statuses.map((item) => `${item.id}=${item.name}${item.is_closed ? '（已关闭）' : ''}`).join(' / ')}`);
    }
    if (versions.length > 0) {
      const shown = versions.slice(0, versionLineLimit).map((item) => `${item.id}=${item.project ?? '?'}·${item.name}${item.status && item.status !== 'open' ? `（${item.status}）` : ''}`);
      lines.push(`- 目标版本 ${versions.length} 个：${shown.join(' / ')}${versions.length > versionLineLimit ? ` …其余 ${versions.length - versionLineLimit} 个见 items` : ''}`);
    }
    const noteParts = [];
    if (projectIdsUsed.size > 0) noteParts.push(`目标版本来自 ${projectIdsUsed.size} 个项目（projects=${[...projectIdsUsed].join(',')}）`);
    if (failures.length > 0) noteParts.push(`部分失败：${failures.join('；')}`);
    noteParts.push('目标版本只列出当前/指定项目下的版本；用 projects 或 project 可指定项目 id/identifier；状态 id 可直接传给 status_id');
    return result('redmine', 'filter_options', {
      summary: `状态 ${statuses.length} 个 / 目标版本 ${versions.length} 个`,
      lines,
      items: versions,
      total: versions.length,
      meta: { statuses, versions, projects: [...projectIdsUsed] },
      note: noteParts.join('；'),
    });
  }

  /**
   * 列出已配置的 Redmine 实例（不返回 apiKey）；probe=true 时逐个验证凭据。
   * @param {any} args
   * @param {any} ctx
   */
  async function instancesList(args, ctx) {
    const probe = args?.probe === true;
    const items = await mapLimit(instances, 4, async (inst) => {
      const item = {
        name: inst.name,
        baseUrl: inst.baseUrl,
        default: inst.isDefault === true,
        configured: Boolean(inst.apiKey),
      };
      if (probe) {
        try {
          const data = await getJson(inst, '/users/current.json', { signal: ctx?.signal });
          const user = data?.user ?? {};
          item.reachable = true;
          item.user = {
            id: user.id,
            login: user.login,
            name: [user.firstname, user.lastname].filter(Boolean).join(' ').trim(),
          };
        } catch (error) {
          item.reachable = false;
          item.error = truncate(String(error?.message ?? error), 200);
        }
      }
      return item;
    });
    const lines = items.map((item) => {
      const bits = [`${item.name}${item.default ? '（默认）' : ''}`, item.baseUrl];
      if (!item.configured) bits.push('未配置凭据');
      if (probe) {
        bits.push(item.reachable ? `可达，用户=${item.user?.login ?? '?'}` : `不可达：${item.error ?? '未知错误'}`);
      }
      return `- ${bits.join(' | ')}`;
    });
    return result('redmine', 'instances', {
      summary: configured
        ? `已配置 ${items.length} 个 Redmine 实例${probe ? '（已探测）' : ''}`
        : '未配置 Redmine 登录凭据（请在办公看板“初始化/凭据设置”中填写）',
      lines,
      items,
      total: items.length,
      note: probe ? undefined : '传 probe=true 可逐个实例验证凭据与连通性；apiKey 不返回。',
    });
  }

  /**
   * 我的 issue：指派给我 / 我关注的（watcher），支持多实例聚合与最新讨论。
   * @param {any} args
   * @param {any} ctx
   * @param {{action?: string, defaultSince?: string, defaultIncludeNotes?: boolean}} [options]
   */
  async function collectMyIssues(args, ctx, options = {}) {
    const action = options.action ?? 'my_issues';
    const defaultSince = options.defaultSince ?? '';
    const defaultIncludeNotes = options.defaultIncludeNotes === true;
    const selectedInstances = resolveInstances(args?.instance, { allowAll: true });
    const role = String(args?.role ?? 'all').trim();
    if (!['all', ...MY_ROLES].includes(role)) {
      throw new Error('[redmine] role 仅支持 all / assigned / watched / reported');
    }
    const roles = role === 'all' ? [...MY_ROLES] : [role];
    const statusId = resolveStatusId(args?.state ?? args?.status_id ?? 'open');
    const fixedVersionId = resolveFixedVersionId(args?.fixed_version_id);
    const { limit: rawLimit, offset } = pageArgs(args);
    const limit = Math.min(MY_LIMIT_MAX, rawLimit);
    const window = Math.min(MAX_LIMIT, offset + limit);
    const updated = buildUpdatedOn(args, defaultSince);
    const includeNotes = args?.include_notes === undefined
      ? defaultIncludeNotes
      : args.include_notes !== false;

    const counts = { assigned: 0, watched: 0, reported: 0 };
    /** @type {Map<string, {instance:any, issue:any, roles:string[]}>} */
    const merged = new Map();
    for (const inst of selectedInstances) {
      for (const currentRole of roles) {
        const reportedOrder = currentRole === 'reported' && action === 'my_issues' && !args?.sort;
        const query = {
          status_id: statusId,
          sort: args?.sort ?? (reportedOrder ? 'id:desc,created_on:desc,updated_on:desc' : 'updated_on:desc'),
          limit: window,
          offset: 0,
        };
        if (currentRole === 'assigned') query.assigned_to_id = 'me';
        else if (currentRole === 'watched') query.watcher_id = 'me';
        else query.author_id = 'me';
        if (args?.project) query.project_id = args.project;
        if (args?.subject) query.subject = args.subject;
        if (fixedVersionId !== '') query.fixed_version_id = fixedVersionId;
        if (updated.clause) query.updated_on = updated.clause;
        const data = await getJson(inst, '/issues.json', { signal: ctx?.signal, query });
        const list = Array.isArray(data?.issues) ? data.issues : [];
        const total = Number.isInteger(data?.total_count) ? data.total_count : list.length;
        counts[currentRole] += total;
        for (const issue of list) {
          const key = `${inst.name}\u0000${issue.id}`;
          const existing = merged.get(key);
          if (existing !== undefined) {
            if (!existing.roles.includes(currentRole)) existing.roles.push(currentRole);
          } else {
            merged.set(key, { instance: inst, issue, roles: [currentRole] });
          }
        }
      }
    }

    const reportedOrder = role === 'reported' && action === 'my_issues' && !args?.sort;
    let entries = [...merged.values()].sort((a, b) => {
      if (!reportedOrder) {
        return (Date.parse(b.issue.updated_on ?? '') || 0) - (Date.parse(a.issue.updated_on ?? '') || 0);
      }
      return ((b.issue.id ?? 0) - (a.issue.id ?? 0))
        || ((Date.parse(b.issue.created_on ?? '') || 0) - (Date.parse(a.issue.created_on ?? '') || 0))
        || ((Date.parse(b.issue.updated_on ?? '') || 0) - (Date.parse(a.issue.updated_on ?? '') || 0));
    });
    entries = entries.slice(offset, offset + limit);

    // 可选：为前 N 条 issue 拉取最新讨论/评论（失败不影响主列表）。
    const cutoff = updated.sinceDate
      ?? (args?.from ? parseSince(args.from) : undefined);
    let notesFetched = 0;
    if (includeNotes && entries.length > 0) {
      const targets = entries.slice(0, MY_NOTES_MAX);
      const enriched = await mapLimit(targets, 4, async (entry) => {
        try {
          const data = await getJson(entry.instance, `/issues/${entry.issue.id}.json`, {
            query: { include: 'journals' },
            signal: ctx?.signal,
          });
          const journals = Array.isArray(data?.issue?.journals) ? data.issue.journals : [];
          const notes = journals
            .filter((journal) => typeof journal?.notes === 'string' && journal.notes.trim() !== '')
            .map((journal) => ({
              id: journal.id,
              user: refName(journal.user),
              created_on: journal.created_on,
              notes: truncate(journal.notes, 300),
            }));
          const recent = cutoff
            ? notes.filter((note) => (Date.parse(note.created_on ?? '') || 0) >= cutoff.getTime())
            : [];
          const last = notes[notes.length - 1];
          entry.discussion = {
            journals_count: journals.length,
            notes_count: notes.length,
            latest_notes: notes.slice(-3),
            ...(last !== undefined ? { last_note_at: last.created_on, last_note_by: last.user } : {}),
            ...(cutoff ? { new_notes_count: recent.length, new_notes: recent.slice(-3) } : {}),
          };
        } catch (error) {
          entry.discussion = { error: truncate(String(error?.message ?? error), 200) };
        }
        return entry;
      });
      entries = [...enriched, ...entries.slice(MY_NOTES_MAX)];
      notesFetched = targets.length;
    }

    const showInstanceTag = selectedInstances.length > 1 || multiInstance;
    const items = entries.map(({ instance, issue, roles: itemRoles, discussion }) => {
      const base = pick(issue, {
        id: null,
        subject: null,
        done_ratio: null,
        spent_hours: null,
        created_on: null,
        updated_on: null,
        closed_on: null,
      });
      return {
        ...base,
        instance: instance.name,
        web_url: `${instance.baseUrl}/issues/${issue.id}`,
        roles: itemRoles,
        roles_label: itemRoles.map((name) => MY_ROLE_LABELS[name] ?? name).join('+'),
        project: issue.project?.name,
        project_id: issue.project?.id,
        tracker: issue.tracker?.name,
        status: issue.status?.name,
        status_id: issue.status?.id,
        is_closed: issue.status?.is_closed,
        priority: issue.priority?.name,
        author: issue.author?.name,
        assigned_to: issue.assigned_to?.name,
        fixed_version: issue.fixed_version?.name,
        fixed_version_id: issue.fixed_version?.id,
        ...(discussion !== undefined ? { discussion } : {}),
      };
    });

    const lines = entries.map(({ instance, issue, roles: itemRoles, discussion }) => {
      const roleText = itemRoles.map((name) => MY_ROLE_LABELS[name] ?? name).join('+');
      const bits = [
        `${showInstanceTag ? `[${instance.name}] ` : ''}#${issue.id} [${issue.status?.name ?? '?'}] ${truncate(issue.subject ?? '', 80)}`,
        `项目=${issue.project?.name ?? '?'}`,
        `类型=${issue.tracker?.name ?? '-'}`,
        `角色=${roleText}`,
        `目标版本=${issue.fixed_version?.name ?? '未设置'}`,
        `创建=${formatTime(issue.created_on) ?? '-'}`,
        `指派=${issue.assigned_to?.name ?? '未指派'}`,
        `更新=${formatTime(issue.updated_on) ?? '-'}`,
        `工时=${issue.spent_hours ?? 0}`,
      ];
      if (discussion !== undefined) {
        if (discussion.error) {
          bits.push('讨论拉取失败');
        } else {
          if (Number.isInteger(discussion.notes_count)) bits.push(`评论=${discussion.notes_count}`);
          if (Number.isInteger(discussion.new_notes_count)) bits.push(`区间内新评论=${discussion.new_notes_count}`);
          const latest = discussion.latest_notes?.[discussion.latest_notes.length - 1];
          if (latest) {
            bits.push(`最新评论=${formatTime(latest.created_on) ?? '-'} ${latest.user ?? '?'}：${String(latest.notes ?? '').replace(/\s+/g, ' ').slice(0, 80)}`);
          }
        }
      }
      return `- ${bits.join(' | ')}`;
    });

    const noteParts = [];
    if (updated.description) noteParts.push(`时间过滤=${updated.description}`);
    noteParts.push(`状态过滤=${statusId}`);
    if (fixedVersionId !== '') noteParts.push(`目标版本过滤=${fixedVersionId}`);
    if (args?.project) noteParts.push(`项目=${args.project}`);
    if (selectedInstances.length > 1) noteParts.push(`实例=${selectedInstances.map((item) => item.name).join(' / ')}`);
    noteParts.push('指派/关注/报告计数可能有重叠');
    if (notesFetched > 0) {
      noteParts.push(`已为前 ${notesFetched} 条拉取最新讨论${entries.length > notesFetched ? `（其余 ${entries.length - notesFetched} 条未拉取）` : ''}`);
    } else if (includeNotes === false) {
      noteParts.push('未拉取讨论（include_notes=false）');
    }
    if (offset + limit > MAX_LIMIT) {
      noteParts.push(`offset+limit 超过 ${MAX_LIMIT}，仅能基于前 ${MAX_LIMIT} 条合并排序`);
    } else if (counts.assigned + counts.watched > entries.length) {
      noteParts.push(`当前 offset=${offset}, limit=${limit}，可用 offset 继续翻页或 role 缩小范围`);
    }

    const roleSummary = roles
      .map((name) => `${MY_ROLE_LABELS[name] ?? name} ${counts[name]}`)
      .join(' / ');
    const summary = action === 'my_updates'
      ? `最近 ${args?.since ? String(args.since) : defaultSince} 内更新 ${items.length} 条（${roleSummary}）`
      : `${roleSummary}；显示 ${items.length} 条`;
    return result('redmine', action, {
      summary,
      counts,
      lines,
      items,
      note: noteParts.join('；'),
    });
  }

  /** action=my_issues */
  async function myIssues(args, ctx) {
    return collectMyIssues(args, ctx, { action: 'my_issues' });
  }

  /** action=my_updates：默认最近 24h 且有更新讨论。 */
  async function myUpdates(args, ctx) {
    return collectMyIssues(args, ctx, {
      action: 'my_updates',
      defaultSince: '24h',
      defaultIncludeNotes: true,
    });
  }

  /**
   * 写操作选项：项目、跟踪器、状态、优先级、工时活动，以及指定项目的
   * 版本/类别/成员/自定义字段定义。供看板写表单与模型查询 id 使用。
   */
  async function writeOptions(args, ctx, inst) {
    const projectRef = args?.project_id ?? args?.project;
    const projectId = projectRef === undefined || projectRef === null ? '' : String(projectRef).trim();
    const failures = [];
    const getSafe = async (path, label, query) => {
      try {
        return await getJson(inst, path, { signal: ctx?.signal, query });
      } catch (error) {
        failures.push(`[${inst.name}] ${label}：${truncate(String(error?.message ?? error), 140)}`);
        return null;
      }
    };
    const compactRefs = (list) => (Array.isArray(list) ? list : [])
      .filter((item) => item && Number.isInteger(item.id))
      .map((item) => ({
        id: item.id,
        name: String(item.name ?? ''),
        ...(item.is_closed !== undefined ? { is_closed: item.is_closed === true } : {}),
      }));
    const [projectsData, statusesData, prioritiesData, activitiesData, trackersData] = await Promise.all([
      getSafe('/projects.json', '项目列表', { limit: MAX_LIMIT, offset: 0 }),
      getSafe('/issue_statuses.json', '状态列表'),
      getSafe('/enumerations/issue_priorities.json', '优先级列表'),
      getSafe('/enumerations/time_entry_activities.json', '工时活动列表'),
      getSafe('/trackers.json', '跟踪器列表'),
    ]);
    const projects = (Array.isArray(projectsData?.projects) ? projectsData.projects : [])
      .filter((project) => project && Number.isInteger(project.id))
      .map((project) => ({ id: project.id, name: String(project.name ?? ''), identifier: String(project.identifier ?? '') }));
    const trackers = compactRefs(trackersData?.trackers);
    const statuses = compactRefs(statusesData?.issue_statuses);
    const priorities = compactRefs(prioritiesData?.issue_priorities);
    const activities = compactRefs(activitiesData?.time_entry_activities);
    let projectMeta = null;
    if (projectId !== '') {
      const encoded = encodeURIComponent(projectId);
      const [projectData, versionsData] = await Promise.all([
        getSafe(`/projects/${encoded}.json`, '项目详情', { include: 'trackers,issue_categories,issue_custom_fields' }),
        getSafe(`/projects/${encoded}/versions.json`, '项目版本列表', { limit: MAX_LIMIT }),
      ]);
      const project = projectData?.project ?? {};
      const members = [];
      const seenMembers = new Set();
      let offset = 0;
      let totalMembers;
      while (offset < 500) {
        const data = await getSafe(`/projects/${encoded}/memberships.json`, '项目成员列表', { limit: MAX_LIMIT, offset });
        if (data === null) break;
        const list = Array.isArray(data.memberships) ? data.memberships : [];
        for (const membership of list) {
          if (membership?.user?.id && !seenMembers.has(`u:${membership.user.id}`)) {
            seenMembers.add(`u:${membership.user.id}`);
            members.push({ id: membership.user.id, name: String(membership.user.name ?? ''), type: 'user' });
          }
          if (membership?.group?.id && !seenMembers.has(`g:${membership.group.id}`)) {
            seenMembers.add(`g:${membership.group.id}`);
            members.push({ id: membership.group.id, name: String(membership.group.name ?? ''), type: 'group' });
          }
        }
        offset += list.length;
        if (Number.isInteger(data.total_count)) totalMembers = data.total_count;
        if (list.length === 0 || (Number.isInteger(totalMembers) && offset >= totalMembers)) break;
      }
      const memberTruncated = Number.isInteger(totalMembers) && members.length < totalMembers;
      projectMeta = {
        id: project.id ?? (Number.isFinite(Number(projectId)) ? Number(projectId) : projectId),
        name: project.name ?? '',
        identifier: project.identifier ?? '',
        trackers: compactRefs(project.trackers),
        categories: (Array.isArray(project.issue_categories) ? project.issue_categories : [])
          .filter((item) => item && Number.isInteger(item.id))
          .map((item) => ({ id: item.id, name: String(item.name ?? '') })),
        versions: (Array.isArray(versionsData?.versions) ? versionsData.versions : [])
          .filter((item) => item && Number.isInteger(item.id))
          .map((item) => ({ id: item.id, name: String(item.name ?? ''), status: String(item.status ?? '') })),
        members,
        custom_fields: (Array.isArray(project.issue_custom_fields) ? project.issue_custom_fields : [])
          .filter((item) => item && Number.isInteger(item.id))
          .map((item) => ({ id: item.id, name: String(item.name ?? ''), multiple: item.multiple === true })),
        members_truncated: memberTruncated,
      };
    }
    const projectTotal = Number.isInteger(projectsData?.total_count) ? projectsData.total_count : undefined;
    const noteParts = [];
    if (Number.isInteger(projectTotal) && projectTotal > projects.length) {
      noteParts.push(`项目列表只返回前 ${projects.length} 个（共 ${projectTotal} 个）；可直接用项目 id/identifier 写入`);
    }
    if (failures.length > 0) noteParts.push(`部分读取失败：${failures.join('；')}`);
    if (projectMeta?.members_truncated) noteParts.push('项目成员超过 500 个，仅返回前 500 个');
    const counts = {
      projects: projects.length, trackers: trackers.length, statuses: statuses.length,
      priorities: priorities.length, activities: activities.length,
      ...(projectMeta ? { members: projectMeta.members.length, versions: projectMeta.versions.length, categories: projectMeta.categories.length } : {}),
    };
    const lines = [
      `- 项目 ${projects.length} 个${Number.isInteger(projectTotal) ? `（共 ${projectTotal} 个）` : ''}：${projects.slice(0, 12).map((item) => `${item.id}=${item.name}`).join(' / ')}${projects.length > 12 ? ' …' : ''}`,
      `- 跟踪器：${trackers.map((item) => `${item.id}=${item.name}`).join(' / ') || '未获取'}`,
      `- 状态：${statuses.map((item) => `${item.id}=${item.name}${item.is_closed ? '（关闭）' : ''}`).join(' / ') || '未获取'}`,
      `- 优先级：${priorities.map((item) => `${item.id}=${item.name}`).join(' / ') || '未获取'}`,
      `- 工时活动：${activities.map((item) => `${item.id}=${item.name}`).join(' / ') || '未获取'}`,
    ];
    if (projectMeta) {
      lines.push(`- 项目 ${projectMeta.name || projectMeta.id}：跟踪器 ${projectMeta.trackers.length} / 类别 ${projectMeta.categories.length} / 版本 ${projectMeta.versions.length} / 成员 ${projectMeta.members.length} / 自定义字段 ${projectMeta.custom_fields.length}`);
    }
    return result('redmine', 'write_options', {
      summary: `写操作选项：项目 ${projects.length} / 状态 ${statuses.length} / 优先级 ${priorities.length} / 活动 ${activities.length}${projectMeta ? `；项目 ${projectMeta.name || projectMeta.id} 已加载` : ''}`,
      lines,
      items: projects,
      total: projects.length,
      counts,
      meta: {
        projects, trackers, statuses, priorities, activities, project: projectMeta,
        errors: failures, project_total: projectTotal,
      },
      note: noteParts.length > 0 ? noteParts.join('；') : undefined,
    });
  }

  /** 将 assigned_to_id 的 "me"/0/id 解析为具体用户 id 或 null（清空）。 */
  async function resolveAssignedTo(inst, value, ctx) {
    if (value === undefined) return undefined;
    const text = String(value ?? '').trim();
    if (text === '') return null;
    if (text.toLowerCase() === 'me') {
      const data = await getJson(inst, '/users/current.json', { signal: ctx?.signal });
      const id = Number(data?.user?.id);
      if (!Number.isInteger(id) || id <= 0) throw new Error('[redmine] 无法解析当前用户 id');
      return id;
    }
    if (text === '0') return null;
    const id = Number(text);
    if (!Number.isInteger(id) || id <= 0) throw new Error('[redmine] assigned_to_id 必须是正整数、me 或 0（清空）');
    return id;
  }

  async function currentIssueUpdatedOn(inst, issueId, signal) {
    try {
      const data = await getJson(inst, `/issues/${issueId}.json`, { signal });
      return typeof data?.issue?.updated_on === 'string' ? data.issue.updated_on : undefined;
    } catch {
      return undefined;
    }
  }

  /** 新建工单或子任务。 */
  async function issueCreate(args, ctx, inst) {
    const projectRef = args?.project_id ?? args?.project;
    if (projectRef === undefined || projectRef === null || String(projectRef).trim() === '') {
      throw new Error('[redmine] issue_create 需要 project_id（项目 id 或 identifier）');
    }
    const subject = String(args?.subject ?? '').trim();
    if (subject === '') throw new Error('[redmine] issue_create 需要 subject');
    const projectText = String(projectRef).trim();
    const issue = {
      project_id: /^\d+$/.test(projectText) ? Number(projectText) : projectText,
      subject,
    };
    if (args?.description !== undefined) issue.description = String(args.description ?? '');
    for (const [field, key] of [['tracker_id', 'tracker_id'], ['status_id', 'status_id'], ['priority_id', 'priority_id']]) {
      if (args?.[field] !== undefined && String(args[field] ?? '').trim() !== '') issue[key] = requirePositiveInt(args[field], field);
    }
    const assignedTo = await resolveAssignedTo(inst, args?.assigned_to_id, ctx);
    if (assignedTo !== undefined && assignedTo !== null) issue.assigned_to_id = assignedTo;
    for (const field of ['category_id', 'fixed_version_id', 'parent_issue_id']) {
      if (args?.[field] !== undefined && String(args[field] ?? '').trim() !== '') {
        const id = optionalId(args[field], field);
        if (id !== null) issue[field] = id;
      }
    }
    for (const field of ['start_date', 'due_date']) {
      const value = optionalDate(args?.[field], field);
      if (value) issue[field] = value;
    }
    const estimate = optionalNumber(args?.estimated_hours, 'estimated_hours');
    if (estimate !== undefined && estimate !== null) issue.estimated_hours = estimate;
    const progress = optionalPercent(args?.done_ratio, 'done_ratio');
    if (progress !== undefined && progress !== null) issue.done_ratio = progress;
    if (args?.is_private !== undefined) issue.is_private = args.is_private === true;
    const customFields = normalizeCustomFields(args?.custom_fields);
    if (customFields !== undefined && customFields.length > 0) issue.custom_fields = customFields;
    const uploads = normalizeUploads(args?.uploads);
    if (uploads !== undefined && uploads.length > 0) issue.uploads = uploads;
    const { data } = await sendJson(inst, 'POST', '/issues.json', { issue }, { signal: ctx?.signal });
    const created = data?.issue;
    if (!created || !Number.isInteger(created.id)) throw new Error('[redmine] 新建工单未返回有效 issue id');
    const webUrl = `${inst.baseUrl}/issues/${created.id}`;
    const item = {
      id: created.id, instance: inst.name, web_url: webUrl,
      subject: created.subject ?? subject,
      project: created.project?.name, project_id: created.project?.id,
      tracker: created.tracker?.name, tracker_id: created.tracker?.id,
      status: created.status?.name, status_id: created.status?.id,
      priority: created.priority?.name, priority_id: created.priority?.id,
      assigned_to: created.assigned_to?.name, assigned_to_id: created.assigned_to?.id,
      updated_on: created.updated_on,
    };
    return result('redmine', 'issue_create', {
      summary: `已新建工单 #${created.id} ${truncate(subject, 80)}`,
      lines: [
        `- #${created.id} ${subject}${args?.parent_issue_id ? `（父任务 #${args.parent_issue_id}）` : ''}`,
        `- 项目=${item.project ?? projectText} 跟踪=${item.tracker ?? '-'} 状态=${item.status ?? '-'} 优先级=${item.priority ?? '-'} 指派=${item.assigned_to ?? '未指派'}`,
        `- 链接=${webUrl}${uploads !== undefined && uploads.length > 0 ? ` 附件 ${uploads.length} 个` : ''}`,
      ],
      items: [item],
    });
  }

  /** 编辑工单 / 追加评论 / 附件；expected_updated_on 传入时做乐观锁冲突检测。 */
  async function applyIssueUpdate(args, ctx, inst, { commentOnly = false } = {}) {
    const issueId = requirePositiveInt(args?.issue_id ?? args?.id, 'issue_id');
    const expected = typeof args?.expected_updated_on === 'string' ? args.expected_updated_on.trim() : '';
    if (!commentOnly && expected !== '') {
      const latest = await getJson(inst, `/issues/${issueId}.json`, { signal: ctx?.signal });
      const actual = latest?.issue?.updated_on;
      if (typeof actual === 'string' && actual !== expected) {
        const error = new Error(`[redmine] 工单 #${issueId} 已被其他人更新（期望 updated_on=${expected}，实际=${actual}）；请刷新后再提交`);
        error.code = 'CONFLICT';
        throw error;
      }
    }
    const uploads = normalizeUploads(args?.uploads);
    const notes = typeof args?.notes === 'string' ? args.notes : '';
    const hasNotes = notes.trim() !== '';
    if (commentOnly) {
      if (!hasNotes && (uploads === undefined || uploads.length === 0)) {
        throw new Error('[redmine] issue_comment 需要 notes 或 uploads（附件）');
      }
      const issuePayload = {};
      if (hasNotes) issuePayload.notes = notes;
      if (args?.private_notes === true) issuePayload.private_notes = true;
      if (uploads !== undefined && uploads.length > 0) issuePayload.uploads = uploads;
      await sendJson(inst, 'PUT', `/issues/${issueId}.json`, { issue: issuePayload }, { signal: ctx?.signal });
      const updatedOn = await currentIssueUpdatedOn(inst, issueId, ctx?.signal);
      return result('redmine', 'issue_comment', {
        summary: `已评论工单 #${issueId}${uploads !== undefined && uploads.length > 0 ? `（附件 ${uploads.length} 个）` : ''}`,
        lines: [
          `- 工单=#${issueId}${hasNotes ? ` 评论=${truncate(notes.replace(/\s+/g, ' '), 160)}` : ' 仅附件'}`,
          `- ${args?.private_notes === true ? '私密评论' : '公开评论'}${uploads !== undefined && uploads.length > 0 ? `，附件 ${uploads.length} 个` : ''}`,
          ...(updatedOn ? [`- updated_on=${updatedOn}`] : []),
        ],
        items: [{ issue_id: issueId, instance: inst.name, updated_on: updatedOn, uploads: uploads?.length ?? 0 }],
      });
    }
    const issuePayload = {};
    const has = (key) => Object.prototype.hasOwnProperty.call(args ?? {}, key) && args?.[key] !== undefined;
    if (has('subject')) {
      const subject = String(args.subject ?? '').trim();
      if (subject === '') throw new Error('[redmine] subject 不能为空');
      issuePayload.subject = subject;
    }
    if (has('description')) issuePayload.description = String(args.description ?? '');
    if (has('tracker_id') && String(args.tracker_id ?? '').trim() !== '') {
      issuePayload.tracker_id = requirePositiveInt(args.tracker_id, 'tracker_id');
    }
    if (has('status_id') && String(args.status_id ?? '').trim() !== '') {
      issuePayload.status_id = requirePositiveInt(args.status_id, 'status_id');
    }
    if (has('priority_id') && String(args.priority_id ?? '').trim() !== '') {
      issuePayload.priority_id = requirePositiveInt(args.priority_id, 'priority_id');
    }
    if (has('assigned_to_id')) {
      const assignedTo = await resolveAssignedTo(inst, args.assigned_to_id, ctx);
      issuePayload.assigned_to_id = assignedTo === null ? '' : assignedTo;
    }
    for (const field of ['fixed_version_id', 'category_id', 'parent_issue_id']) {
      if (!has(field)) continue;
      const id = optionalId(args[field], field);
      issuePayload[field] = id === null ? '' : id;
    }
    if (has('done_ratio') && String(args.done_ratio ?? '').trim() !== '') {
      const progress = optionalPercent(args.done_ratio, 'done_ratio');
      if (progress !== null) issuePayload.done_ratio = progress;
    }
    for (const field of ['start_date', 'due_date']) {
      if (!has(field)) continue;
      const value = optionalDate(args[field], field);
      issuePayload[field] = value === null ? '' : value;
    }
    if (has('estimated_hours')) {
      const estimate = optionalNumber(args.estimated_hours, 'estimated_hours');
      issuePayload.estimated_hours = estimate === null ? '' : estimate;
    }
    if (has('is_private')) issuePayload.is_private = args.is_private === true;
    const customFields = normalizeCustomFields(args?.custom_fields);
    if (customFields !== undefined) issuePayload.custom_fields = customFields;
    if (hasNotes) issuePayload.notes = notes;
    if (args?.private_notes === true) issuePayload.private_notes = true;
    if (uploads !== undefined && uploads.length > 0) issuePayload.uploads = uploads;
    if (Object.keys(issuePayload).length === 0) throw new Error('[redmine] 没有需要保存的变更');
    await sendJson(inst, 'PUT', `/issues/${issueId}.json`, { issue: issuePayload }, { signal: ctx?.signal });
    const updatedOn = await currentIssueUpdatedOn(inst, issueId, ctx?.signal);
    const changed = Object.keys(issuePayload).filter((key) => !['notes', 'private_notes', 'uploads'].includes(key));
    return result('redmine', 'issue_update', {
      summary: `已更新工单 #${issueId}`,
      lines: [
        `- 工单=#${issueId}${changed.length > 0 ? ` 字段=${changed.join(', ')}` : ''}${hasNotes || (uploads !== undefined && uploads.length > 0) ? '（含评论/附件）' : ''}`,
        ...(updatedOn ? [`- updated_on=${updatedOn}`] : []),
        `- 链接=${inst.baseUrl}/issues/${issueId}`,
      ],
      items: [{ issue_id: issueId, instance: inst.name, updated_on: updatedOn, fields: changed, uploads: uploads?.length ?? 0 }],
    });
  }

  async function issueUpdate(args, ctx, inst) {
    return applyIssueUpdate(args, ctx, inst);
  }

  async function issueComment(args, ctx, inst) {
    return applyIssueUpdate(args, ctx, inst, { commentOnly: true });
  }

  /** 登记工时。 */
  async function timeEntryCreate(args, ctx, inst) {
    const hours = parseHoursInput(args?.hours);
    const activityId = requirePositiveInt(args?.activity_id, 'activity_id');
    const issueNumber = args?.issue_id === undefined || args?.issue_id === null || String(args.issue_id).trim() === ''
      ? null
      : optionalId(args.issue_id, 'issue_id');
    const projectNumber = args?.project_id === undefined || args?.project_id === null || String(args.project_id).trim() === ''
      ? null
      : optionalId(args.project_id, 'project_id');
    if (issueNumber === null && projectNumber === null) throw new Error('[redmine] 登记工时需要 issue_id 或 project_id');
    if (projectNumber === 'me') throw new Error('[redmine] project_id 不能为 me');
    const spentOn = optionalDate(args?.spent_on, 'spent_on') || localTodayDate();
    const entry = { hours, activity_id: activityId, spent_on: spentOn };
    if (issueNumber !== null) entry.issue_id = issueNumber;
    else entry.project_id = projectNumber;
    if (typeof args?.comments === 'string' && args.comments.trim() !== '') entry.comments = args.comments.trim();
    const { data } = await sendJson(inst, 'POST', '/time_entries.json', { time_entry: entry }, { signal: ctx?.signal });
    const created = data?.time_entry;
    if (!created || !Number.isInteger(created.id)) throw new Error('[redmine] 登记工时未返回有效记录 id');
    return result('redmine', 'time_entry_create', {
      summary: `已登记工时 ${hours} h（${spentOn}）`,
      lines: [
        `- 工时记录 #${created.id}：${hours} h / ${spentOn} / 活动=${created.activity?.name ?? activityId}${issueNumber !== null ? ` / 工单=#${issueNumber}` : ` / 项目=${created.project?.name ?? projectNumber}`}`,
        `- ${args?.comments ? '备注=' + truncate(String(args.comments), 160) : '无备注'}`,
      ],
      items: [{
        id: created.id, instance: inst.name, hours, spent_on: spentOn,
        issue_id: created.issue?.id ?? (issueNumber ?? undefined),
        project: created.project?.name, activity: created.activity?.name, activity_id: created.activity?.id ?? activityId,
        comments: created.comments ?? args?.comments,
      }],
    });
  }

  /** 编辑工时。 */
  async function timeEntryUpdate(args, ctx, inst) {
    const id = requirePositiveInt(args?.id ?? args?.time_entry_id, 'id');
    const hours = parseHoursInput(args?.hours);
    const activityId = requirePositiveInt(args?.activity_id, 'activity_id');
    const entry = { hours, activity_id: activityId };
    if (args?.issue_id !== undefined) {
      const issueNumber = optionalId(args.issue_id, 'issue_id');
      // 0/空表示解除工单关联；只给 project_id 时按项目工时更新。
      entry.issue_id = issueNumber === null ? '' : issueNumber;
    }
    if ((args?.issue_id === undefined || entry.issue_id === '') && args?.project_id !== undefined) {
      const projectNumber = optionalId(args.project_id, 'project_id');
      if (projectNumber !== null && projectNumber !== 'me') entry.project_id = projectNumber;
    }
    if (args?.spent_on !== undefined) {
      const spentOn = optionalDate(args.spent_on, 'spent_on');
      if (spentOn) entry.spent_on = spentOn;
    }
    if (args?.comments !== undefined) entry.comments = String(args.comments ?? '').trim();
    await sendJson(inst, 'PUT', `/time_entries/${id}.json`, { time_entry: entry }, { signal: ctx?.signal });
    return result('redmine', 'time_entry_update', {
      summary: `已更新工时记录 #${id} 为 ${hours} h`,
      lines: [`- 工时记录 #${id}：${hours} h / 活动=${activityId}${args?.spent_on ? ` / ${args.spent_on}` : ''}`],
      items: [{ id, instance: inst.name, hours, activity_id: activityId, spent_on: args?.spent_on, comments: args?.comments }],
    });
  }

  /** 删除工时。 */
  async function timeEntryDelete(args, ctx, inst) {
    const id = requirePositiveInt(args?.id ?? args?.time_entry_id, 'id');
    await sendJson(inst, 'DELETE', `/time_entries/${id}.json`, undefined, { signal: ctx?.signal });
    return result('redmine', 'time_entry_delete', {
      summary: `已删除工时记录 #${id}`,
      lines: [`- 已删除工时记录 #${id}`],
      items: [{ id, instance: inst.name, deleted: true }],
    });
  }

  /** 上传附件，返回 Redmine upload token（不直接附加到工单/Wiki）。 */
  async function attachmentUpload(args, ctx, inst) {
    const pathValue = typeof args?.file_path === 'string' ? args.file_path.trim() : '';
    const base64Value = args?.content_base64 ?? args?.content;
    if (pathValue !== '' && base64Value !== undefined) throw new Error('[redmine] file_path 与 content_base64 只能二选一');
    let buffer;
    let filename = String(args?.filename ?? '').trim();
    if (pathValue !== '') {
      if (filename === '') filename = basename(pathValue);
      buffer = await readFile(pathValue);
      if (buffer.length > MAX_UPLOAD_BYTES) throw new Error(`[redmine] 附件超过 ${MAX_UPLOAD_BYTES} 字节上限`);
      if (buffer.length === 0) throw new Error('[redmine] 附件为空');
    } else if (typeof base64Value === 'string' && base64Value.trim() !== '') {
      const cleaned = base64Value.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
      if (cleaned.length > Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 16) throw new Error('[redmine] 附件超过 50 MiB 上限');
      buffer = Buffer.from(cleaned, 'base64');
      if (buffer.length === 0) throw new Error('[redmine] 附件内容为空或 base64 无效');
      if (buffer.length > MAX_UPLOAD_BYTES) throw new Error('[redmine] 附件超过 50 MiB 上限');
    } else {
      throw new Error('[redmine] attachment_upload 需要 content_base64 或 file_path');
    }
    filename = basename(filename);
    if (filename === '' || filename === '.' || filename === '..') throw new Error('[redmine] 文件名无效');
    const contentType = String(args?.content_type ?? inferContentType(filename)).trim() || 'application/octet-stream';
    const { data } = await sendBinary(inst, '/uploads.json', buffer, { query: { filename }, signal: ctx?.signal });
    const token = data?.upload?.token;
    if (typeof token !== 'string' || token.trim() === '') throw new Error('[redmine] 服务器未返回有效的上传 token');
    return result('redmine', 'attachment_upload', {
      summary: `已上传附件 ${filename}（${buffer.length} 字节）`,
      lines: [`- 附件=${filename} 大小=${buffer.length} 字节 token=${token.slice(0, 12)}…`],
      items: [{ instance: inst.name, token, filename, content_type: contentType, size: buffer.length }],
      meta: { upload: { token, filename, content_type: contentType, size: buffer.length } },
      note: '把返回的 token 与 filename 作为 uploads:[{token,filename}] 传给 issue_create / issue_update / issue_comment / wiki_update。',
    });
  }

  /** 新建或更新 Wiki 页面（带 version 乐观锁时 409 转为可读冲突）。 */
  async function wikiUpdate(args, ctx, inst) {
    const project = String(args?.project ?? '').trim();
    const wikiPage = String(args?.wiki_page ?? args?.title ?? '').trim();
    if (project === '') throw new Error('[redmine] wiki_update 需要 project（项目 identifier）');
    if (wikiPage === '') throw new Error('[redmine] wiki_update 需要 wiki_page（页面标题）');
    if (args?.text === undefined || args?.text === null) throw new Error('[redmine] wiki_update 需要 text');
    const page = { text: String(args.text) };
    if (typeof args?.comments === 'string' && args.comments.trim() !== '') page.comments = args.comments.trim();
    if (args?.version !== undefined && String(args.version).trim() !== '') page.version = requirePositiveInt(args.version, 'version');
    const uploads = normalizeUploads(args?.uploads);
    if (uploads !== undefined && uploads.length > 0) page.uploads = uploads;
    const projSeg = encodeURIComponent(project);
    const titleSeg = encodeURIComponent(wikiPage);
    try {
      await sendJson(inst, 'PUT', `/projects/${projSeg}/wiki/${titleSeg}.json`, { wiki_page: page }, { signal: ctx?.signal });
    } catch (error) {
      if (error instanceof OfficeHttpError && error.status === 409) {
        throw new Error('[redmine] Wiki 已被其他人修改，请刷新页面后重试');
      }
      throw error;
    }
    let version;
    try {
      const data = await getJson(inst, `/projects/${projSeg}/wiki/${titleSeg}.json`, { signal: ctx?.signal });
      version = data?.wiki_page?.version;
    } catch { /* 忽略回读失败 */ }
    return result('redmine', 'wiki_update', {
      summary: `已保存 Wiki ${project}/${wikiPage}${version !== undefined ? `（v${version}）` : ''}`,
      lines: [
        `- 项目=${project} 标题=${wikiPage}${version !== undefined ? ` 版本=${version}` : ''}${uploads !== undefined && uploads.length > 0 ? ` 附件=${uploads.length}` : ''}`,
        `- 链接=${inst.baseUrl}/projects/${projSeg}/wiki/${titleSeg}`,
      ],
      items: [{ instance: inst.name, project, wiki_page: wikiPage, version: version ?? null }],
    });
  }

  /** 新建工单关联。 */
  async function relationCreate(args, ctx, inst) {
    const issueId = requirePositiveInt(args?.issue_id, 'issue_id');
    const targetId = requirePositiveInt(args?.target_issue_id ?? args?.issue_to_id, 'target_issue_id');
    if (issueId === targetId) throw new Error('[redmine] 不能关联工单自身');
    const relationType = String(args?.relation_type ?? 'relates').trim() || 'relates';
    if (!RELATION_TYPES.has(relationType)) throw new Error(`[redmine] 不支持的 relation_type：${relationType}`);
    const { data } = await sendJson(inst, 'POST', `/issues/${issueId}/relations.json`, {
      relation: { issue_to_id: targetId, relation_type: relationType },
    }, { signal: ctx?.signal });
    const relation = data?.relation ?? {};
    return result('redmine', 'relation_create', {
      summary: `已创建关联：${relation.relation_type ?? relationType} #${issueId} ↔ #${targetId}`,
      lines: [`- #${issueId} ${relation.relation_type ?? relationType} #${targetId}${relation.id ? `（relation #${relation.id}）` : ''}`],
      items: [{ instance: inst.name, id: relation.id, issue_id: issueId, target_issue_id: targetId, relation_type: relation.relation_type ?? relationType }],
    });
  }

  /** 读取检查项当前 done 状态；返回 null 表示无法读取。 */
  async function readChecklistDone(inst, issueId, itemId, signal) {
    try {
      const data = await getJson(inst, `/issues/${issueId}/checklists.json`, { signal });
      const list = Array.isArray(data?.checklists) ? data.checklists : [];
      const found = list.find((item) => item?.id === itemId);
      if (found) return found.is_done === true;
    } catch { /* 继续尝试 issue include */ }
    try {
      const data = await getJson(inst, `/issues/${issueId}.json`, { signal, query: { include: 'checklists' } });
      const list = Array.isArray(data?.issue?.checklists) ? data.issue.checklists : [];
      const found = list.find((item) => item?.id === itemId);
      if (found) return found.is_done === true;
    } catch { /* ignore */ }
    return null;
  }

  /** 切换检查清单项（兼容多种 Redmine Checklists 插件端点，并回读确认）。 */
  async function checklistToggle(args, ctx, inst) {
    const issueId = requirePositiveInt(args?.issue_id, 'issue_id');
    const itemId = requirePositiveInt(args?.item_id, 'item_id');
    if (typeof args?.done !== 'boolean') throw new Error('[redmine] checklist_toggle 需要布尔 done');
    const done = args.done;
    const subject = typeof args?.subject === 'string' ? args.subject.trim() : '';
    const checklistPayload = { is_done: done };
    const issueItemPayload = { id: itemId, is_done: done };
    if (subject !== '') {
      checklistPayload.subject = subject;
      issueItemPayload.subject = subject;
    }
    const attempts = [
      () => sendJson(inst, 'PUT', `/checklists/${itemId}.json`, { checklist: checklistPayload }, { signal: ctx?.signal }),
      () => sendForm(inst, 'PUT', `/checklists/done/${itemId}`, `is_done=${done}`, { signal: ctx?.signal }),
      () => sendForm(inst, 'PUT', `/checklists/${itemId}/done`, `is_done=${done}`, { signal: ctx?.signal }),
      () => sendJson(inst, 'PUT', `/issues/${issueId}.json`, { issue: { checklists_attributes: [issueItemPayload] } }, { signal: ctx?.signal }),
    ];
    let lastError;
    let anyOk = false;
    let mismatch = false;
    for (const attempt of attempts) {
      try {
        await attempt();
      } catch (error) {
        if (error instanceof OfficeHttpError && error.status === 401) throw error;
        lastError = error;
        continue;
      }
      anyOk = true;
      const actual = await readChecklistDone(inst, issueId, itemId, ctx?.signal);
      if (actual === null || actual === done) {
        return result('redmine', 'checklist_toggle', {
          summary: `已${done ? '勾选' : '取消勾选'}检查项 #${itemId}（工单 #${issueId}）`,
          lines: [`- 工单=#${issueId} 检查项=#${itemId}${subject ? ` 标题=${subject}` : ''} done=${done}`],
          items: [{ instance: inst.name, issue_id: issueId, item_id: itemId, done, subject }],
        });
      }
      mismatch = true;
    }
    if (mismatch || anyOk) throw new Error('[redmine] 检查项未能写入服务器，请检查插件权限或服务端接口');
    throw lastError ?? new Error('[redmine] 检查项更新失败');
  }

  const description = [
    `查询并操作 Redmine（默认实例：${defaultInstance.baseUrl}，可用实例：${instances.map((item) => item.name).join(' / ')}）的工单、Wiki、工时与搜索；支持评论、编辑/新建工单/子任务、登记/编辑/删除工时、上传附件、Wiki 编辑、工单关联与检查清单。`,
    'Redmine 是唯一开放写入的平台；其他四个平台仍强制只读。写操作会真实修改线上数据，请确认目标与参数；删除工时前请确认记录编号。',
    '参数 action 必填，取值与语义：',
    'current_user=当前 API Key 对应的用户；',
    'projects=项目列表（分页 limit≤100、offset）；',
    'issues=issue 列表（默认查询全部状态 status_id=*，可按 project/tracker_id/status_id/assigned_to_id/author_id/watcher_id/subject/fixed_version_id 过滤，分页 limit≤100）；',
    'issue=单个 issue 详情（issue_id 必填，含最近评论；full=true 时返回编辑表单所需的 ID、完整描述、关联、附件、检查项）；',
    'wiki=项目 wiki 页面正文（project 必填；wiki_page 省略时返回目录；中文标题自动 URL 编码；full=true 返回编辑用完整正文）；',
    'time_entries=工时记录（默认 user_id=me；from/to 为 YYYY-MM-DD，区间含边界；分页）；',
    'weekly_time=本周工时（读取）：默认统计本周一～周日，可传 from/to（YYYY-MM-DD，最多 31 天）与 instance=all；按天汇总（meta.days）并返回 issue 标题、项目、活动与备注；',
    'search=全局搜索（query 必填，可用 scope 限定范围）；',
    'my_issues=我的问题：role=all 时同时返回「指派给我 / 我关注（watcher）/ 我报告的问题（author）」三类（role 可选 all/assigned/watched/reported；state 默认 open；可按 status_id/fixed_version_id/project/subject/since/from/to 过滤；reported 默认按 id/created_on/updated_on 倒序；include_notes=true 时拉取前 10 条最新讨论；支持 instance=all 聚合）；',
    'my_updates=最近有更新的我的问题（默认 since=24h、include_notes=true，其余参数同 my_issues）；',
    'filter_options=筛选选项：返回状态列表与目标版本列表（可传 projects=项目id/identifier 列表；instance=all 可聚合）；',
    'instances=列出已配置的 Redmine 实例（不返回 apiKey；probe=true 时逐个探测）；',
    'write_options=写表单选项：项目、跟踪器、状态、优先级、工时活动，以及指定 project_id 的版本、类别、成员与自定义字段；',
    'issue_create=新建工单/子任务（project_id、subject 必填；可传 description/tracker_id/status_id/priority_id/assigned_to_id/category_id/fixed_version_id/parent_issue_id/start_date/due_date/estimated_hours/done_ratio/is_private/custom_fields/uploads）；',
    'issue_update=编辑工单（issue_id 必填；可传任意可编辑字段与 notes/private_notes/uploads；传 expected_updated_on 时若服务端 updated_on 已变化则拒绝，避免覆盖他人修改）；',
    'issue_comment=给工单追加评论/附件（issue_id、notes 或 uploads 至少一个；private_notes 可选）；',
    'time_entry_create=登记工时（issue_id 或 project_id、hours、activity_id 必填；spent_on 默认今天；comments 可选）；',
    'time_entry_update=编辑工时（time_entry_id、hours、activity_id 必填；可改 issue_id/project_id/spent_on/comments）；',
    'time_entry_delete=删除工时（time_entry_id 必填；不可恢复）；',
    'wiki_update=新建/更新 Wiki（project、wiki_page、text 必填；version 做乐观锁；comments/uploads 可选）；',
    'attachment_upload=上传附件（filename 与 content_base64 或 file_path 二选一，最大 50 MiB；返回 token，用作 uploads:[{token,filename}]）；',
    'relation_create=创建工单关联（issue_id、target_issue_id 必填；relation_type 默认 relates）；',
    'checklist_toggle=切换检查项（issue_id、item_id、done 必填；兼容多种 Redmine Checklists 插件端点）；',
    '所有 action 都可用 instance 参数选择实例（省略=默认实例；my_issues/my_updates/filter_options/weekly_time 支持 instance=all）。',
    '返回 {platform, action, summary?, counts?, lines?, items?, total?, note?, meta?}，lines 为中文紧凑行。',
  ].join('');

  return [officeTool({
    name: 'office_redmine',
    description,
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: [
          'current_user', 'projects', 'issues', 'issue', 'wiki', 'time_entries', 'weekly_time', 'search',
          'my_issues', 'my_updates', 'filter_options', 'instances', 'write_options',
          'issue_create', 'issue_update', 'issue_comment',
          'time_entry_create', 'time_entry_update', 'time_entry_delete',
          'wiki_update', 'attachment_upload', 'relation_create', 'checklist_toggle',
        ],
        description: '要执行的操作：current_user / projects / issues / issue / wiki / time_entries / weekly_time / search / my_issues / my_updates / filter_options / instances / write_options / issue_create / issue_update / issue_comment / time_entry_create / time_entry_update / time_entry_delete / wiki_update / attachment_upload / relation_create / checklist_toggle',
      },
      issue_id: {
        type: 'integer',
        description: 'issue 编号；action=issue / issue_update / issue_comment / relation_create / checklist_toggle 必填，如 157945',
      },
      time_entry_id: {
        type: 'integer',
        description: '工时记录编号；action=time_entry_update / time_entry_delete 必填',
      },
      full: {
        type: 'boolean',
        description: 'action=issue 或 wiki 用：true 返回编辑表单所需的完整内容（issue：完整描述上限 50000 字符、关联、附件、检查项；wiki：完整正文上限 500000 字符）；普通读取仍按默认长度截断',
      },
      project_id: {
        type: 'string',
        description: '项目 id 或 identifier；action=issue_create 必填；write_options 可选（返回该项目的版本/类别/成员/自定义字段）',
      },
      instance: {
        type: 'string',
        description: 'Redmine 实例名（用 action=instances 查看）；省略=默认实例；my_issues / my_updates / filter_options / weekly_time 可传 "all" 聚合全部实例；其余 action 仅支持单个实例',
      },
      role: {
        type: 'string',
        enum: ['all', 'assigned', 'watched', 'reported'],
        description: 'my_issues / my_updates 用：all=指派给我+我关注+我报告的问题（默认），assigned=指派给我，watched=我关注（watcher），reported=我报告的问题（author_id=me）',
      },
      state: {
        type: 'string',
        description: 'my_issues / my_updates 用：open=未关闭（默认），closed=已关闭，all=全部；也可传 status_id 覆盖',
      },
      fixed_version_id: {
        type: 'string',
        description: '目标版本（Redmine fixed_version）过滤，可传版本 id、"*"=任意版本、"none"/"!*"=未设置；写入时传数字 id，0 或空串表示清空（issue_update）',
      },
      projects: {
        type: 'string',
        description: 'filter_options 用：项目 id/identifier 列表（逗号分隔，如 "13,32"）；省略时从我的问题 top10 推断项目',
      },
      since: {
        type: 'string',
        description: 'my_issues / my_updates 用：只返回该时间后更新的 issue；支持相对时长 30m/24h/3d/2w 或 YYYY-MM-DD/ISO8601；my_updates 默认 24h',
      },
      include_notes: {
        type: 'boolean',
        description: 'my_issues / my_updates 用：是否为前 10 条 issue 拉取最新讨论/评论（my_issues 默认 false，my_updates 默认 true）',
      },
      probe: {
        type: 'boolean',
        description: 'instances 用：是否逐个实例调用 current_user 探测连通性与凭据（默认 false）',
      },
      project: {
        type: 'string',
        description: '项目标识：identifier（如 auto、dbackup2）或数字 id；action=wiki 必填 identifier，action=issues/time_entries 可选',
      },
      wiki_page: {
        type: 'string',
        description: 'wiki 页面标题（如「自动化测试_Quick_Start」，中文自动编码）；action=wiki 省略则返回目录；action=wiki_update 必填',
      },
      status_id: {
        type: 'string',
        description: 'issue 状态：读取过滤时支持 open/closed/* 或数字 id；issue_create / issue_update 写操作传数字 id（新建可省略）',
      },
      tracker_id: { type: 'integer', description: '跟踪器 id（如 Bug=1、Test=5）；用于 issues 过滤与 issue_create / issue_update' },
      priority_id: { type: 'integer', description: '优先级 id；用于 issue_create / issue_update' },
      category_id: { type: 'string', description: '项目类别 id；用于 issue_create / issue_update，0 或空串表示清空' },
      parent_issue_id: { type: 'integer', description: '父工单 id（用于新建子任务或改父任务）；issue_update 传 0 表示清空' },
      assigned_to_id: { type: 'string', description: '指派人：读取过滤可传 "me" 或用户 id；写入传用户/组 id、"me"；issue_update 传 0 或空串清空' },
      author_id: { type: 'string', description: '作者过滤，可传 "me" 或用户 id；仅 action=issues' },
      subject: { type: 'string', description: 'issue 标题：读取时为关键字过滤；issue_create / issue_update 时为标题（新建必填）' },
      description: { type: 'string', description: '工单描述（Markdown/Textile 原文）；用于 issue_create / issue_update；issue_update 传空串可清空' },
      watcher_id: { type: 'string', description: '关注者过滤，可传 "me" 或用户 id；仅 action=issues' },
      sort: { type: 'string', description: '排序，如 "updated_on:desc"、"spent_on:desc"；默认按更新时间/工时日期倒序' },
      user_id: { type: 'string', description: '工时记录的用户，"me"（默认，API Key 本人）或数字 id；仅 action=time_entries' },
      from: { type: 'string', description: '开始日期 YYYY-MM-DD（含）；用于 time_entries/weekly_time（spent_on）与 my_issues/my_updates（updated_on）' },
      to: { type: 'string', description: '结束日期 YYYY-MM-DD（含）；用于 time_entries/weekly_time（spent_on）与 my_issues/my_updates（updated_on）' },
      query: { type: 'string', description: '搜索关键字；action=search 时必填' },
      scope: {
        type: 'string',
        description: '搜索范围，可传 issues/wiki/projects 等 Redmine scope；action=search 可选',
      },
      limit: { type: 'integer', description: '每页条数，默认 20，最大 100' },
      offset: { type: 'integer', description: '分页偏移，默认 0；按 limit 递增翻页' },
      notes: { type: 'string', description: '工单评论/备注；issue_comment 需要 notes 或 uploads 至少一个；issue_update 可附带' },
      private_notes: { type: 'boolean', description: '评论是否私密；用于 issue_comment / issue_update' },
      expected_updated_on: { type: 'string', description: 'issue_update 乐观锁：传入读取到的 updated_on；服务端已变化时拒绝并返回冲突（不覆盖他人修改）' },
      activity_id: { type: 'integer', description: '工时活动 id（从 write_options 的 activities 获取）；time_entry_create / time_entry_update 必填' },
      hours: { type: 'string', description: '工时，支持 "1.5"、"1:30"、"2h"、"1.5小时"；必须大于 0 且不超过 1000；time_entry_create / time_entry_update 必填' },
      spent_on: { type: 'string', description: '工时日期 YYYY-MM-DD；time_entry_create 省略为今天，time_entry_update 省略为不改' },
      comments: { type: 'string', description: '工时备注或 Wiki 修改说明；用于 time_entry_create / time_entry_update / wiki_update' },
      uploads: {
        type: 'array',
        description: '已上传附件数组 [{token, filename, content_type?}]；先用 attachment_upload 获取 token；可用于 issue_create / issue_update / issue_comment / wiki_update',
        items: {
          type: 'object',
          properties: {
            token: { type: 'string' },
            filename: { type: 'string' },
            content_type: { type: 'string' },
          },
          required: ['token', 'filename'],
        },
      },
      custom_fields: {
        type: 'array',
        description: '自定义字段 [{id, value}]；value 可以是字符串/数字/数组；用于 issue_create / issue_update',
        items: {
          type: 'object',
          properties: { id: { type: 'integer' }, value: {} },
          required: ['id', 'value'],
        },
      },
      start_date: { type: 'string', description: '开始日期 YYYY-MM-DD；用于 issue_create / issue_update；issue_update 传空串清空' },
      due_date: { type: 'string', description: '截止日期 YYYY-MM-DD；用于 issue_create / issue_update；issue_update 传空串清空' },
      estimated_hours: { type: 'number', description: '预估工时（小时）；用于 issue_create / issue_update；issue_update 传 0 或空表示清空' },
      done_ratio: { type: 'integer', description: '完成度 0～100；用于 issue_create / issue_update' },
      is_private: { type: 'boolean', description: '工单是否私密；用于 issue_create / issue_update' },
      text: { type: 'string', description: 'Wiki 页面正文原文（Textile）；wiki_update 必填（可为空字符串）' },
      version: { type: 'integer', description: 'Wiki 版本号；wiki_update 传入时做乐观锁，冲突返回 409 可读错误' },
      target_issue_id: { type: 'integer', description: '关联目标工单 id；relation_create 必填' },
      relation_type: {
        type: 'string',
        enum: ['relates', 'duplicates', 'duplicated', 'blocks', 'blocked', 'precedes', 'follows', 'copied_to', 'copied_from'],
        description: '工单关联类型；relation_create 可选，默认 relates',
      },
      item_id: { type: 'integer', description: '检查项 id；checklist_toggle 必填' },
      done: { type: 'boolean', description: '检查项目标状态；checklist_toggle 必填' },
      filename: { type: 'string', description: '附件文件名；attachment_upload 使用 file_path 时可省略（取 basename）' },
      content_base64: { type: 'string', description: '附件内容 base64（也可带 data: 前缀）；attachment_upload 与 file_path 二选一；最大 50 MiB' },
      file_path: { type: 'string', description: '本机附件路径；attachment_upload 用，直接从 Host 文件系统读取（最大 50 MiB）；与 content_base64 二选一' },
      content_type: { type: 'string', description: '附件 MIME 类型；省略时按扩展名推断' },
    },
    execute: dispatch({
      current_user: withInstance(currentUser),
      projects: withInstance(projects),
      issues: withInstance(issues),
      issue: withInstance(issue),
      wiki: withInstance(wiki),
      time_entries: withInstance(timeEntries),
      weekly_time: weeklyTime,
      search: withInstance(search),
      my_issues: myIssues,
      my_updates: myUpdates,
      filter_options: filterOptions,
      instances: instancesList,
      write_options: withInstance(writeOptions),
      issue_create: withInstance(issueCreate),
      issue_update: withInstance(issueUpdate),
      issue_comment: withInstance(issueComment),
      time_entry_create: withInstance(timeEntryCreate),
      time_entry_update: withInstance(timeEntryUpdate),
      time_entry_delete: withInstance(timeEntryDelete),
      wiki_update: withInstance(wikiUpdate),
      attachment_upload: withInstance(attachmentUpload),
      relation_create: withInstance(relationCreate),
      checklist_toggle: withInstance(checklistToggle),
    }, 'redmine'),
    isConcurrencySafe: (args) => !REDMINE_WRITE_ACTIONS.has(args?.action),
    callTitle: (args) => `Redmine: ${args?.action ?? 'query'}`,
    callKind: (args) => {
      if (args?.action === 'time_entry_delete') return 'delete';
      return REDMINE_WRITE_ACTIONS.has(args?.action) ? 'edit' : 'fetch';
    },
  })];
}
