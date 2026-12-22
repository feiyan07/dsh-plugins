/**
 * Redmine 平台工具（owner: 平台实现 A）。
 *
 * 工具名固定为 `office_redmine`，只读：项目 / issue / wiki / 工时 / 全局搜索。
 * 认证方式：请求头 `X-Redmine-API-Key`。
 *
 * 实测坑位（见 docs/CONTRACT.md 与 productivity/redmine-access skill）：
 * - issue 列表默认只返回 open 状态，必须显式传 `status_id=*` 才能查全部；
 * - 分页 limit 最大 100；
 * - wiki 页面标题含中文时必须 encodeURIComponent；
 * - 工时区间用 Redmine 的 `spent_on=><from|to` 语法。
 */

import { officeTool, dispatch, result, pick, formatTime } from '../lib/format.js';
import { request, buildQuery, truncate, OfficeHttpError } from '../lib/http.js';

/** Redmine 单页最大条数。 */
const MAX_LIMIT = 100;
/** wiki 正文最多回传字符数，避免工具结果膨胀。 */
const WIKI_TEXT_LIMIT = 8000;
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
  async function getJson(instance, path, { signal, query } = {}) {
    if (!instance.baseUrl || !instance.apiKey) {
      throw new Error(
        '[redmine] 尚未配置登录凭据（baseUrl/apiKey）。请在办公看板的“初始化/凭据设置”中填写；'
        + '或在插件 config.redmine / 环境变量 OFFICE_REDMINE_API_KEY 中提供。',
      );
    }
    const url = `${instance.baseUrl}${path}${buildQuery(query ?? {})}`;
    const headers = { 'X-Redmine-API-Key': instance.apiKey, Accept: 'application/json' };
    const { data } = await request(url, { headers, signal, timeoutMs: 45000 });
    return data;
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
    // 单独请求 issue 与 journals：某些 Redmine 对 include 参数较慢，失败时降级为不带 journals。
    let data;
    try {
      data = await getJson(inst, `/issues/${issueId}.json`, {
        signal: ctx?.signal,
        query: { include: 'journals' },
      });
    } catch (error) {
      if (!(error instanceof OfficeHttpError) || ![400, 404, 422].includes(error.status)) throw error;
      data = await getJson(inst, `/issues/${issueId}.json`, { signal: ctx?.signal });
    }
    const detail = data?.issue ?? {};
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
    const items = [{
      ...fields,
      instance: inst.name,
      web_url: `${inst.baseUrl}/issues/${detail.id ?? issueId}`,
      project: detail.project?.name,
      project_id: detail.project?.id,
      tracker: detail.tracker?.name,
      status: detail.status?.name,
      status_id: detail.status?.id,
      is_closed: detail.status?.is_closed,
      priority: detail.priority?.name,
      author: detail.author?.name,
      assigned_to: detail.assigned_to?.name,
      fixed_version: detail.fixed_version?.name,
      description: truncate(description, 4000),
      journals_count: journals.length,
      notes,
    }];
    const lines = [
      `- #${detail.id ?? issueId} [${detail.status?.name ?? '?'}] ${detail.subject ?? ''}`,
      `- 项目=${detail.project?.name ?? '?'} 跟踪=${detail.tracker?.name ?? '?'} 优先级=${detail.priority?.name ?? '?'}`,
      `- 作者=${detail.author?.name ?? '?'} 指派=${detail.assigned_to?.name ?? '未指派'} 进度=${detail.done_ratio ?? 0}%`,
      `- 创建=${formatTime(detail.created_on) ?? '-'} 更新=${formatTime(detail.updated_on) ?? '-'} 关闭=${formatTime(detail.closed_on) ?? '-'}`,
      `- 评论 ${journals.length} 条${notes.length > 0 ? `（最近 ${notes.length} 条附后）` : ''}`,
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
    return result('redmine', 'issue', {
      summary: `#${detail.id ?? issueId} ${truncate(String(detail.subject ?? ''), 60)}`,
      lines,
      items,
      note: description.length > 4000 ? `描述已截断为 4000 字符（原文 ${description.length} 字符）。` : undefined,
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
    return result('redmine', 'wiki', {
      summary: `${project} / ${wikiPage.title ?? page}（v${wikiPage.version ?? '?'}）`,
      lines: [
        `- 标题=${wikiPage.title ?? page}${parent ? ` 父=${parent}` : ''} 版本=${wikiPage.version ?? '?'}`,
        `- 作者=${wikiPage.author?.name ?? '?'} 创建=${formatTime(wikiPage.created_on) ?? '-'} 更新=${formatTime(wikiPage.updated_on) ?? '-'}`,
        '',
        truncate(text, WIKI_TEXT_LIMIT),
      ],
      items: [{
        instance: inst.name,
        title: wikiPage.title ?? page,
        parent: parent ?? null,
        version: wikiPage.version,
        author: wikiPage.author?.name,
        created_on: wikiPage.created_on,
        updated_on: wikiPage.updated_on,
        text: truncate(text, WIKI_TEXT_LIMIT),
        text_length: text.length,
      }],
      note: text.length > WIKI_TEXT_LIMIT
        ? `正文已截断为 ${WIKI_TEXT_LIMIT} 字符（原文 ${text.length} 字符）。`
        : undefined,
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

  const description = [
    `只读查询 Redmine（默认实例：${defaultInstance.baseUrl}，可用实例：${instances.map((item) => item.name).join(' / ')}）的项目、issue、wiki、工时与全局搜索；`
    + '并提供「我的问题 / 关注问题 / 最近更新」个人视图（类似 Redmine Notification 浏览器插件），支持多实例集中管理。',
    '参数 action 必填，取值与语义：',
    'current_user=当前 API Key 对应的用户；',
    'projects=项目列表（分页 limit≤100、offset）；',
    'issues=issue 列表（默认查询全部状态 status_id=*，可按 project/tracker_id/status_id/assigned_to_id/author_id/watcher_id/subject/fixed_version_id 过滤，分页 limit≤100）；',
    'issue=单个 issue 详情（issue_id 必填，含最近评论 journals）；',
    'wiki=项目 wiki 页面正文（project 必填；wiki_page 省略时返回 wiki 目录；中文标题自动 URL 编码）；',
    'time_entries=工时记录（默认 user_id=me；from/to 为 YYYY-MM-DD，区间含边界；分页）；',
    'weekly_time=本周工时（只读）：默认统计本周一～周日，可传 from/to（YYYY-MM-DD，最多 31 天）与 instance=all；'
    + '按天汇总（meta.days）并返回 issue 标题、项目、活动与备注；不提供编辑/删除；',
    'search=全局搜索（query 必填，可用 scope 限定范围）；',
    'my_issues=我的问题：role=all 时同时返回「指派给我 / 我关注（watcher）/ 我报告的问题（author）」三类（role 可选 all/assigned/watched/reported；state 默认 open；'
    + '可按 status_id/fixed_version_id/project/subject/since/from/to 过滤；reported（我报告的问题，author_id=me）默认按 id/created_on/updated_on 倒序；'
    + 'include_notes=true 时拉取前 10 条的最新讨论/评论；支持 instance=all 聚合全部实例）；',
    'my_updates=最近有更新的我的问题（默认 since=24h、include_notes=true，其余参数同 my_issues；用于「有更新提醒」场景）；',
    'filter_options=筛选选项：返回状态列表与目标版本列表（可传 projects=项目id/identifier 列表；省略时从我的问题 top10 推断项目；instance=all 可聚合）；',
    'instances=列出已配置的 Redmine 实例（不返回 apiKey；probe=true 时逐个探测当前用户与连通性）。',
    '所有 action 都可用 instance 参数选择实例（省略=默认实例；my_issues/my_updates/filter_options/weekly_time 支持 instance=all）。',
    '所有查询只读；返回 {platform, action, summary?, counts?, lines?, items?, total?, note?, meta?}，lines 为中文紧凑行。',
  ].join('');

  return [officeTool({
    name: 'office_redmine',
    description,
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['current_user', 'projects', 'issues', 'issue', 'wiki', 'time_entries', 'weekly_time', 'search', 'my_issues', 'my_updates', 'filter_options', 'instances'],
        description: '要执行的操作：current_user / projects / issues / issue / wiki / time_entries / weekly_time / search / my_issues / my_updates / filter_options / instances',
      },
      issue_id: {
        type: 'integer',
        description: 'issue 编号；仅 action=issue 时必填，如 157945',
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
        description: '目标版本（Redmine fixed_version）过滤，可传版本 id（如 412）、"*"=任意版本、"none"/"!*"=未设置目标版本；用于 issues / my_issues / my_updates',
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
        description: '项目标识：identifier（如 auto、dbackup2）或数字 id（如 32）；action=wiki 时必填 identifier，action=issues/time_entries 时可选',
      },
      wiki_page: {
        type: 'string',
        description: 'wiki 页面标题（如「自动化测试_Quick_Start」，中文自动编码）；仅 action=wiki，省略则返回 wiki 目录 index',
      },
      status_id: {
        type: 'string',
        description: 'issue 状态过滤；issues 默认 "*" 表示全部状态，my_issues 默认 open；支持 open/closed/* 或数字 id（来自 filter_options）；不要省略时 Redmine 只返回 open',
      },
      tracker_id: { type: 'integer', description: 'issue 跟踪器 id 过滤（如 Bug=1、Test=5）；仅 action=issues' },
      assigned_to_id: { type: 'string', description: '指派人过滤，可传 "me" 或用户 id；仅 action=issues' },
      author_id: { type: 'string', description: '作者过滤，可传 "me" 或用户 id；仅 action=issues' },
      subject: { type: 'string', description: 'issue 标题关键字过滤；用于 issues / my_issues / my_updates' },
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
    }, 'redmine'),
    isConcurrencySafe: () => true,
    callTitle: (args) => `Redmine: ${args?.action ?? 'query'}`,
  })];
}
