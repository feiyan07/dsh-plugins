/**
 * GitLab 平台工具（office_gitlab）。
 *
 * 只读查询公司 GitLab（https://gitlab.scutech.com）的项目、分支、提交、文件、
 * Issue、Merge Request、Pipeline/Job 与全局搜索。
 *
 * 认证：Personal Access Token（PRIVATE-TOKEN 头）。token 解析优先级：
 *   1) createGitlabTools(config).token（来自插件 patch config）
 *   2) 环境变量 OFFICE_GITLAB_TOKEN / GITLAB_TOKEN
 *   3) tokenFile 文件（config.gitlab.tokenFile 或 OFFICE_GITLAB_TOKEN_FILE，一行 token；不再内置默认路径）
 * 无 token 时只对公开项目生效，私有接口返回 401 并给出配置提示。
 *
 * @param {{baseUrl?: string, token?: string, tokenFile?: string, timeoutMs?: number}} config
 * @returns {object[]}
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

import {
  compactJson,
  dispatch,
  formatTime,
  officeTool,
  pick,
  result,
} from '../lib/format.js';
import { buildQuery, OfficeHttpError, request, truncate } from '../lib/http.js';

const PLATFORM = 'gitlab';
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 20;

/**
 * 展开 `~` 并解析相对路径。
 * @param {string} path
 * @returns {string}
 */
function expandPath(path) {
  if (!path) return '';
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  return isAbsolute(path) ? path : resolve(path);
}

/**
 * 读取 token 文件（不存在或为空时返回空串）。
 * @param {string} path
 * @returns {string}
 */
function readTokenFile(path) {
  try {
    const file = expandPath(path);
    if (!file || !existsSync(file)) return '';
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

/**
 * 把原始错误统一转换成模型可读的中文 Error（带 HTTP 状态码与提示）。
 * @param {string} action
 * @param {any} error
 * @returns {Error}
 */
function toOfficeError(action, error) {
  if (error instanceof OfficeHttpError) {
    const statusPart = error.status === undefined ? '网络错误/超时' : `HTTP ${error.status}`;
    let hint = '';
    if (error.status === 401) {
      hint = '：GitLab 需要有效 token（请在办公看板“初始化/凭据设置”中填写，或设置 config.gitlab.token / OFFICE_GITLAB_TOKEN / config.gitlab.tokenFile）；'
        + '未配置 token 时只能访问公开项目';
    } else if (error.status === 403) hint = '：当前账号或 token 无该资源权限';
    else if (error.status === 404) hint = '：项目/资源不存在，或 token 无权访问';
    else if (error.status === 429) hint = '：触发 GitLab 限流，请稍后重试或降低 limit';
    else if (error.status >= 500) hint = '：GitLab 服务器内部错误';
    const detail = error.body ? `（${truncate(error.body, 300)}）` : '';
    return new Error(`[gitlab] ${action} 请求失败（${statusPart}）${hint}${detail}`);
  }
  if (error instanceof Error) {
    if (error.message.startsWith('[gitlab]')) return error;
    return new Error(`[gitlab] ${action} 失败：${error.message}`);
  }
  return new Error(`[gitlab] ${action} 失败：${String(error)}`);
}

/**
 * 取整数并限制到合理区间。
 * @param {any} value
 * @param {number} fallback
 * @param {number} max
 * @returns {number}
 */
function clampInt(value, fallback, max) {
  const num = Number.parseInt(value, 10);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(num, max);
}

/**
 * 分页参数：page 从 1 开始，limit 默认 20、最大 100。
 * @param {any} args
 * @returns {{page:number, limit:number, query:Record<string,any>}}
 */
function pageArgs(args = {}) {
  const limit = Math.max(1, clampInt(args.limit, DEFAULT_LIMIT, MAX_LIMIT));
  const page = Math.max(1, clampInt(args.page, 1, 10000));
  return {
    page,
    limit,
    query: { per_page: limit, page },
  };
}

/**
 * 从响应头推断总数（GitLab 返回 x-total / x-total-pages）。
 * @param {Headers} headers
 * @returns {number|undefined}
 */
function headerTotal(headers) {
  const raw = headers?.get?.('x-total');
  if (!raw) return undefined;
  const num = Number.parseInt(raw, 10);
  return Number.isFinite(num) ? num : undefined;
}

/**
 * 生成翻页提示。
 * @param {number|undefined} total
 * @param {{page:number, limit:number}} paging
 * @returns {string|undefined}
 */
function pageNote(total, paging) {
  if (!Number.isInteger(total)) return undefined;
  const more = paging.page * paging.limit < total;
  return `共 ${total} 条，当前第 ${paging.page} 页（每页 ${paging.limit}）${more ? '；用 page 参数继续翻页' : ''}`;
}

/**
 * 把项目参数转换成 URL 路径片段：纯数字按 id，其余按完整路径 URL 编码。
 * @param {any} project
 * @returns {string}
 */
function projectPath(project) {
  const text = String(project ?? '').trim();
  if (text === '') throw new Error('该操作需要 project（项目 id，或 group/name 形式的完整路径）');
  if (/^\d+$/.test(text)) return text;
  if (/^https?:\/\//i.test(text)) {
    const withoutScheme = text.replace(/^https?:\/\//i, '').replace(/[?#].*$/, '');
    const segments = withoutScheme.split('/').filter(Boolean);
    const projectSegment = segments.length > 1 ? segments.slice(1).join('/') : segments[0] ?? '';
    return encodeURIComponent(projectSegment.replace(/\.git$/, ''));
  }
  return encodeURIComponent(text.replace(/^\/+|\/+$/g, '').replace(/\.git$/, ''));
}

/**
 * 把用户/时间/状态参数整理成 GitLab 查询串。
 * @param {Record<string, any>} source
 * @returns {Record<string, any>}
 */
function filterArgs(source = {}) {
  const out = {};
  if (source.search) out.search = String(source.search);
  if (source.state) out.state = String(source.state);
  if (source.labels) out.labels = String(source.labels);
  if (source.author) out.author_username = String(source.author);
  if (source.assignee) out.assignee_username = String(source.assignee);
  if (source.ref) out.ref_name = String(source.ref);
  if (source.since) out.since = String(source.since);
  if (source.until) out.until = String(source.until);
  if (source.status) out.status = String(source.status);
  if (source.order_by) out.order_by = String(source.order_by);
  if (source.sort) out.sort = String(source.sort);
  if (source.reviewer) out.reviewer_username = String(source.reviewer);
  if (source.updated_after) out.updated_after = String(source.updated_after);
  if (source.updated_before) out.updated_before = String(source.updated_before);
  return out;
}

/**
 * 并发受限的 map：按 concurrency 分批执行，保留顺序。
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

/** 角色中文标签。 */
const ROLE_LABELS = {
  assigned: '指派给我',
  reviewer: '待我 Review',
  author: '我创建的',
};

/** GitLab todo action_name 的中文标签。 */
const TODO_ACTION_LABELS = {
  assigned: '指派给我',
  mentioned: '提到了我',
  build_failed: '构建失败',
  marked: '被标记',
  approval_required: '需要审批',
  unmergeable: '无法合并',
  directly_addressed: '直接提及我',
  review_submitted: '已提交 Review',
};

/**
 * 从 MR 数据推断项目路径。
 * @param {any} item
 * @returns {string}
 */
function mrProjectPath(item) {
  const full = item?.references?.full;
  if (typeof full === 'string' && full.includes('!')) {
    return full.slice(0, full.lastIndexOf('!'));
  }
  try {
    const url = new URL(String(item?.web_url ?? ''));
    const match = url.pathname.split('/-/merge_requests/')[0];
    if (match) return decodeURIComponent(match.replace(/^\/+/, ''));
  } catch {
    // ignore
  }
  return item?.project_id !== undefined ? `project:${item.project_id}` : '?';
}

/**
 * 从 MR 数据构造短引用（如 !4650 或 Leming/autotest!4650）。
 * @param {any} item
 * @returns {string}
 */
function mrRef(item) {
  return `!${item?.iid ?? '?'}`;
}

/**
 * 创建 GitLab 工具。
 * @param {{baseUrl?: string, token?: string, tokenFile?: string, timeoutMs?: number}} config
 * @returns {object[]}
 */
export function createGitlabTools(config = {}) {
  const baseUrl = String(config.baseUrl ?? 'https://gitlab.scutech.com').replace(/\/+$/, '');
  const apiRoot = `${baseUrl}/api/v4`;
  const tokenFile = String(config.tokenFile ?? '').trim();
  const timeoutMs = Number.isFinite(config.timeoutMs) ? config.timeoutMs : 30000;

  /** 每次请求时解析 token，允许运行中补写 token 文件后即时生效。 */
  function resolveToken() {
    const direct = String(config.token ?? '').trim();
    if (direct) return direct;
    const envToken = String(process.env.OFFICE_GITLAB_TOKEN ?? process.env.GITLAB_TOKEN ?? '').trim();
    if (envToken) return envToken;
    return tokenFile === '' ? '' : readTokenFile(tokenFile);
  }

  /**
   * 发 GitLab API 请求。
   * @param {string} action
   * @param {string} path
   * @param {object} [options]
   * @param {Record<string, any>} [options.query]
   * @param {'json'|'text'} [options.expect]
   * @param {AbortSignal} [options.signal]
   * @returns {Promise<{status:number, headers:Headers, data:any, text:string}>}
   */
  async function api(action, path, options = {}) {
    const token = resolveToken();
    const headers = { Accept: 'application/json' };
    if (token) headers['PRIVATE-TOKEN'] = token;
    const query = buildQuery(options.query ?? {});
    const url = `${apiRoot}${path}${query}`;
    try {
      return await request(url, {
        headers,
        expect: options.expect ?? 'json',
        timeoutMs,
        signal: options.signal,
      });
    } catch (error) {
      throw toOfficeError(action, error);
    }
  }

  /** 当前用户缓存（用于 reviewer 查询）。 */
  let meCache = null;
  /** 项目 id 解析缓存（用于 project 过滤）。 */
  const projectIdCache = new Map();

  /**
   * 取当前 token 用户（缓存 5 分钟）。
   * @param {any} ctx
   * @returns {Promise<{id:number, username:string}>}
   */
  async function fetchMe(ctx) {
    if (meCache !== null && Date.now() - meCache.at < 300_000) return meCache.user;
    const token = resolveToken();
    if (!token) {
      throw new Error(
        '[gitlab] 尚未配置 GitLab token。请在办公看板的“初始化/凭据设置”中填写；'
        + (tokenFile ? `或把 token 写入 ${expandPath(tokenFile)}（一行），` : '')
        + '或设置环境变量 OFFICE_GITLAB_TOKEN / 插件 config.gitlab.token。token 在 GitLab 个人设置 → Access Tokens 创建。',
      );
    }
    const { data } = await api('current_user', '/user', { signal: ctx?.signal });
    const user = { id: data?.id, username: data?.username, name: data?.name };
    meCache = { at: Date.now(), user };
    return user;
  }

  /**
   * 把项目 id 或路径解析为数字 id（用于全局 MR 接口的 project_id 过滤）。
   * @param {string} project
   * @param {any} ctx
   * @returns {Promise<number>}
   */
  async function resolveProjectId(project, ctx) {
    const text = String(project ?? '').trim();
    if (/^\d+$/.test(text)) return Number.parseInt(text, 10);
    if (projectIdCache.has(text)) return projectIdCache.get(text);
    const id = projectPath(text);
    const { data } = await api('my_merge_requests', `/projects/${id}`, { signal: ctx?.signal });
    const value = data?.id;
    if (Number.isInteger(value)) projectIdCache.set(text, value);
    return value;
  }

  /**
   * 统计一个 MR 的讨论/未解决评论。
   * @param {number|string} projectId
   * @param {number} iid
   * @param {any} ctx
   * @param {{maxPages?: number, preview?: number}} [options]
   * @returns {Promise<{unresolved:number, resolvable:number, totalNotes:number, previews:any[], truncated:boolean}>}
   */
  async function collectDiscussions(projectId, iid, ctx, options = {}) {
    const maxPages = Math.max(1, Number(options.maxPages ?? 2));
    const previewLimit = Math.max(0, Number(options.preview ?? 0));
    let page = 1;
    let unresolved = 0;
    let resolvable = 0;
    let totalNotes = 0;
    let truncated = false;
    const previews = [];
    while (page <= maxPages) {
      const { data } = await api('merge_request_discussions',
        `/projects/${projectId}/merge_requests/${iid}/discussions`,
        { query: { per_page: 100, page }, signal: ctx?.signal });
      const list = Array.isArray(data) ? data : [];
      for (const discussion of list) {
        for (const note of discussion.notes ?? []) {
          totalNotes += 1;
          if (note.resolvable === true) {
            resolvable += 1;
            if (note.resolved !== true) {
              unresolved += 1;
              if (previews.length < previewLimit) {
                previews.push({
                  id: note.id,
                  author: note.author?.username,
                  created_at: note.created_at,
                  body: truncate(String(note.body ?? '').replace(/\s+/g, ' '), 240),
                  position: note.position?.new_path ?? note.position?.old_path ?? undefined,
                });
              }
            }
          }
        }
      }
      if (list.length < 100) break;
      if (page === maxPages) {
        truncated = true;
        break;
      }
      page += 1;
    }
    return { unresolved, resolvable, totalNotes, previews, truncated };
  }

  /**
   * 为一个 MR 补充 pipeline / 未解决评论 / 冲突等状态（只读）。
   * @param {any} item 全局 MR 列表项
   * @param {any} ctx
   * @returns {Promise<any>}
   */
  async function enrichMergeRequest(item, ctx) {
    const projectId = item.project_id;
    const iid = item.iid;
    const [detailResult, discussionsResult] = await Promise.allSettled([
      api('my_merge_requests', `/projects/${projectId}/merge_requests/${iid}`, { signal: ctx?.signal }),
      collectDiscussions(projectId, iid, ctx, { maxPages: 2 }),
    ]);
    const detail = detailResult.status === 'fulfilled' ? (detailResult.value.data ?? {}) : {};
    const discussions = discussionsResult.status === 'fulfilled'
      ? discussionsResult.value
      : { unresolved: null, resolvable: null, totalNotes: 0, previews: [], truncated: false };
    const pipeline = detail.head_pipeline ?? null;
    const hasConflicts = detail.has_conflicts ?? item.has_conflicts ?? null;
    const blockingResolved = detail.blocking_discussions_resolved ?? item.blocking_discussions_resolved ?? null;
    return {
      pipeline_id: pipeline?.id ?? null,
      pipeline_status: pipeline?.status ?? null,
      pipeline_url: pipeline?.web_url ?? null,
      unresolved_discussions: discussions.unresolved,
      resolvable_discussions: discussions.resolvable,
      discussions_truncated: discussions.truncated === true,
      has_conflicts: hasConflicts,
      blocking_discussions_resolved: blockingResolved,
      detailed_merge_status: detail.detailed_merge_status ?? item.detailed_merge_status ?? null,
      merge_status: detail.merge_status ?? item.merge_status ?? null,
      changes_count: detail.changes_count ?? item.changes_count ?? null,
      ...(detailResult.status === 'rejected'
        ? { enrich_error: truncate(String(detailResult.reason?.message ?? detailResult.reason), 160) }
        : {}),
    };
  }

  /**
   * 依据 MR 状态给出需要关注的提示。
   * @param {any} item
   * @returns {string[]}
   */
  function attentionReasons(item) {
    const reasons = [];
    if (Array.isArray(item.roles) && item.roles.includes('reviewer')) reasons.push('待我 Review');
    if (Array.isArray(item.roles) && item.roles.includes('assigned')) reasons.push('指派给我');
    if (item.pipeline_status === 'failed') reasons.push('Pipeline 失败');
    else if (['running', 'pending', 'created', 'waiting_for_resource', 'preparing'].includes(item.pipeline_status)) reasons.push(`Pipeline ${item.pipeline_status}`);
    if (item.has_conflicts === true) reasons.push('合并冲突');
    if (Number.isInteger(item.unresolved_discussions) && item.unresolved_discussions > 0) {
      reasons.push(`未解决评论 ${item.unresolved_discussions}`);
    } else if (item.blocking_discussions_resolved === false) {
      reasons.push('讨论未解决');
    }
    if (item.draft === true) reasons.push('草稿');
    return reasons;
  }

  async function currentUser(args, ctx) {
    const token = resolveToken();
    if (!token) {
      throw new Error(
        '[gitlab] current_user 失败：尚未配置 GitLab token。请在办公看板的“初始化/凭据设置”中填写；'
        + (tokenFile ? `或把 token 写入 ${expandPath(tokenFile)}（一行），` : '')
        + '或设置环境变量 OFFICE_GITLAB_TOKEN / 插件 config.gitlab.token。token 在 GitLab 个人设置 → Access Tokens 创建。',
      );
    }
    const { data } = await api('current_user', '/user', { signal: ctx?.signal });
    const user = data ?? {};
    return result(PLATFORM, 'current_user', {
      summary: `${user.username}（${user.name}）id=${user.id}`,
      lines: [
        `- id=${user.id} username=${user.username} 姓名=${user.name} 邮箱=${user.email ?? '-'}`,
        `- 状态=${user.state ?? '-'} 管理员=${user.is_admin === true} 最后活动=${formatTime(user.last_activity_on) ?? '-'}`,
      ],
      items: [pick(user, {
        id: null, username: null, name: null, email: null, state: null, web_url: null,
      })],
    });
  }

  async function projects(args, ctx) {
    const paging = pageArgs(args);
    const query = {
      ...paging.query,
      order_by: args.order_by ?? 'last_activity_at',
      sort: args.sort ?? 'desc',
      membership: args.membership === false ? undefined : 'true',
      simple: 'true',
    };
    if (args.search) query.search = String(args.search);
    const { data, headers } = await api('projects', '/projects', { query, signal: ctx?.signal });
    const list = Array.isArray(data) ? data : [];
    const total = headerTotal(headers);
    return result(PLATFORM, 'projects', {
      summary: `项目 ${list.length} 个`,
      lines: list.map((item) => `- ${item.path_with_namespace}（id=${item.id}）`),
      items: list.map((item) => pick(item, {
        id: null, name: null, path_with_namespace: null, default_branch: null,
        visibility: null, last_activity_at: null, web_url: null,
      })),
      total,
      note: pageNote(total, paging),
    });
  }

  async function project(args, ctx) {
    const id = projectPath(args.project);
    const { data } = await api('project', `/projects/${id}`, { signal: ctx?.signal });
    const info = data ?? {};
    return result(PLATFORM, 'project', {
      summary: `${info.path_with_namespace}（id=${info.id}）`,
      lines: [
        `- 名称=${info.name} 路径=${info.path_with_namespace} id=${info.id}`,
        `- 默认分支=${info.default_branch ?? '-'} 可见性=${info.visibility ?? '-'}`,
        `- 负责人=${info.owner?.username ?? info.namespace?.name ?? '-'} 最后活动=${formatTime(info.last_activity_at) ?? '-'}`,
        `- 地址=${info.web_url ?? '-'}`,
      ],
      items: [info],
    });
  }

  async function branches(args, ctx) {
    const id = projectPath(args.project);
    const paging = pageArgs(args);
    const query = { ...paging.query };
    if (args.search) query.search = String(args.search);
    const { data, headers } = await api('branches', `/projects/${id}/repository/branches`, {
      query, signal: ctx?.signal,
    });
    const list = Array.isArray(data) ? data : [];
    const total = headerTotal(headers);
    return result(PLATFORM, 'branches', {
      summary: `分支 ${list.length} 个`,
      lines: list.map((item) => {
        const commit = item.commit ?? {};
        return `- ${item.name}${item.default ? '（默认）' : ''} | ${formatTime(commit.committed_date) ?? '-'} | ${String(commit.title ?? '').slice(0, 60)}`;
      }),
      items: list.map((item) => ({
        name: item.name,
        default: item.default === true,
        merged: item.merged === true,
        protected: item.protected === true,
        last_commit: (item.commit?.title ?? ''),
        last_commit_at: item.commit?.committed_date ?? null,
        author: item.commit?.author_name ?? null,
      })),
      total,
      note: pageNote(total, paging),
    });
  }

  async function commits(args, ctx) {
    const id = projectPath(args.project);
    const paging = pageArgs(args);
    const query = { ...paging.query, ...filterArgs(args) };
    if (args.author) query.author = String(args.author);
    const { data, headers } = await api('commits', `/projects/${id}/repository/commits`, {
      query, signal: ctx?.signal,
    });
    const list = Array.isArray(data) ? data : [];
    const total = headerTotal(headers);
    return result(PLATFORM, 'commits', {
      summary: `提交 ${list.length} 条`,
      lines: list.map((item) => {
        const subject = String(item.title ?? item.message ?? '').split('\n')[0];
        return `- ${item.short_id} | ${formatTime(item.committed_date ?? item.created_at) ?? '-'} | ${item.author_name ?? '-'} | ${subject.slice(0, 70)}`;
      }),
      items: list.map((item) => pick(item, {
        id: null, short_id: null, title: null, author_name: null,
        committed_date: 'committed_date', created_at: null, web_url: null,
      })),
      total,
      note: pageNote(total, paging),
    });
  }

  async function file(args, ctx) {
    const id = projectPath(args.project);
    const path = String(args.path ?? '').trim();
    if (path === '') throw new Error('该操作需要 path（仓库内文件路径，如 README.md）');
    const ref = args.ref ? String(args.ref) : undefined;
    const { text } = await api('file', `/projects/${id}/repository/files/${encodeURIComponent(path)}/raw`, {
      query: { ref },
      expect: 'text',
      signal: ctx?.signal,
    });
    const max = 20000;
    const body = text.length > max ? `${text.slice(0, max)}\n…（已截断，共 ${text.length} 字符）` : text;
    return result(PLATFORM, 'file', {
      summary: `${path}${ref ? ` @ ${ref}` : ''}（${text.length} 字符）`,
      lines: body.split('\n').slice(0, 200),
      items: [{ project: args.project, path, ref: ref ?? null, size: text.length }],
      note: text.length > max ? `文件内容已截断到 ${max} 字符` : undefined,
    });
  }

  async function issues(args, ctx) {
    const id = projectPath(args.project);
    const paging = pageArgs(args);
    const query = { ...paging.query, ...filterArgs(args) };
    const { data, headers } = await api('issues', `/projects/${id}/issues`, { query, signal: ctx?.signal });
    const list = Array.isArray(data) ? data : [];
    const total = headerTotal(headers);
    return result(PLATFORM, 'issues', {
      summary: `Issue ${list.length} 条`,
      lines: list.map((item) => `- #${item.iid} [${item.state}] ${String(item.title ?? '').slice(0, 70)} | 指派=${item.assignees?.map((a) => a.username).join(',') || '-'} | 更新=${formatTime(item.updated_at) ?? '-'}`),
      items: list.map((item) => pick(item, {
        iid: null, title: null, state: null, labels: null,
        author: 'author.username', updated_at: null, web_url: null,
      })),
      total,
      note: pageNote(total, paging),
    });
  }

  async function issue(args, ctx) {
    const id = projectPath(args.project);
    const iid = Number.parseInt(args.iid, 10);
    if (!Number.isInteger(iid) || iid <= 0) throw new Error('该操作需要 iid（Issue 编号，正整数）');
    const { data } = await api('issue', `/projects/${id}/issues/${iid}`, { signal: ctx?.signal });
    const item = data ?? {};
    const description = String(item.description ?? '');
    return result(PLATFORM, 'issue', {
      summary: `#${item.iid} [${item.state}] ${item.title}`,
      lines: [
        `- #${item.iid} [${item.state}] ${item.title}`,
        `- 作者=${item.author?.username ?? '-'} 指派=${item.assignees?.map((a) => a.username).join(',') || '-'} 里程碑=${item.milestone?.title ?? '-'}`,
        `- 标签=${(item.labels ?? []).join(',') || '-'} 更新=${formatTime(item.updated_at) ?? '-'}`,
        `- 地址=${item.web_url ?? '-'}`,
        ...(description ? ['', truncate(description, 2000)] : []),
      ],
      items: [pick(item, { iid: null, title: null, state: null, web_url: null })]
        .map((row) => ({ ...row, description: truncate(description, 2000) })),
    });
  }

  async function mergeRequests(args, ctx) {
    const id = projectPath(args.project);
    const paging = pageArgs(args);
    const query = { ...paging.query, ...filterArgs(args) };
    const { data, headers } = await api('merge_requests', `/projects/${id}/merge_requests`, {
      query, signal: ctx?.signal,
    });
    const list = Array.isArray(data) ? data : [];
    const total = headerTotal(headers);
    return result(PLATFORM, 'merge_requests', {
      summary: `Merge Request ${list.length} 条`,
      lines: list.map((item) => `- !${item.iid} [${item.state}] ${String(item.title ?? '').slice(0, 70)} | ${item.source_branch ?? '-'}→${item.target_branch ?? '-'} | 作者=${item.author?.username ?? '-'} | 更新=${formatTime(item.updated_at) ?? '-'}`),
      items: list.map((item) => pick(item, {
        iid: null, title: null, state: null, source_branch: null,
        target_branch: null, author: 'author.username', updated_at: null, web_url: null,
      })),
      total,
      note: pageNote(total, paging),
    });
  }

  async function mergeRequest(args, ctx) {
    const id = projectPath(args.project);
    const iid = Number.parseInt(args.iid, 10);
    if (!Number.isInteger(iid) || iid <= 0) throw new Error('该操作需要 iid（Merge Request 编号，正整数）');
    const { data } = await api('merge_request', `/projects/${id}/merge_requests/${iid}`, {
      signal: ctx?.signal,
    });
    const item = data ?? {};
    let discussions = { unresolved: null, resolvable: null, totalNotes: 0, previews: [], truncated: false };
    try {
      discussions = await collectDiscussions(item.project_id ?? id, iid, ctx, { maxPages: 3, preview: 5 });
    } catch (error) {
      // 讨论接口无权限/失败时不影响 MR 详情本身
      discussions = { unresolved: null, resolvable: null, totalNotes: 0, previews: [], truncated: false, error: String(error?.message ?? error) };
    }
    const pipeline = item.head_pipeline ?? null;
    const enriched = {
      ...item,
      pipeline_status: pipeline?.status ?? null,
      pipeline_id: pipeline?.id ?? null,
      unresolved_discussions: discussions.unresolved,
      resolvable_discussions: discussions.resolvable,
      discussions_truncated: discussions.truncated,
      unresolved_preview: discussions.previews,
    };
    const lines = [
      `- !${item.iid} [${item.state}] ${item.title}`,
      `- ${item.source_branch ?? '-'} → ${item.target_branch ?? '-'} | 作者=${item.author?.username ?? '-'}`,
      `- 合并状态=${item.merge_status ?? '-'} 详细状态=${item.detailed_merge_status ?? '-'} 草稿=${item.draft === true} 冲突=${item.has_conflicts === true}`,
      `- 阻塞讨论是否已解决=${item.blocking_discussions_resolved === true ? '是' : item.blocking_discussions_resolved === false ? '否' : '-'}`,
      `- Pipeline=${pipeline ? `#${pipeline.id} [${pipeline.status}]` : '无'}`,
      `- 未解决评论=${discussions.unresolved ?? '未知'}（可解决=${discussions.resolvable ?? '未知'}${discussions.truncated ? '，仅统计前 300 条讨论' : ''}）`,
      `- 变更文件=${item.changes_count ?? '-'} 提交=${item.commits_count ?? '-'}`,
      `- 创建=${formatTime(item.created_at) ?? '-'} 更新=${formatTime(item.updated_at) ?? '-'}`,
      `- 地址=${item.web_url ?? '-'}`,
    ];
    if (discussions.previews.length > 0) {
      lines.push('', `未解决评论（前 ${discussions.previews.length} 条）：`);
      for (const note of discussions.previews) {
        const where = note.position ? ` @${note.position}` : '';
        lines.push(`- ${formatTime(note.created_at) ?? '-'} ${note.author ?? '?'}${where}：${note.body}`);
      }
    }
    return result(PLATFORM, 'merge_request', {
      summary: `!${item.iid} [${item.state}] ${item.title}`,
      lines,
      items: [enriched],
      note: discussions.truncated ? '讨论数量超过 300 条，未解决评论数仅基于前 300 条讨论统计。' : undefined,
    });
  }

  /**
   * 「我的 MR」聚合：指派给我 / 我作为 Reviewer / 作者是我，并补充 Pipeline、
   * 未解决评论、合并冲突与待办未读数（对应 GitLab Notification 浏览器插件的核心视图）。
   * @param {any} args
   * @param {any} ctx
   */
  async function myMergeRequests(args, ctx) {
    const role = String(args.role ?? 'all').trim();
    if (!['all', 'assigned', 'reviewer', 'author'].includes(role)) {
      throw new Error('role 仅支持 all / assigned / reviewer / author');
    }
    const roles = role === 'all' ? ['assigned', 'reviewer', 'author'] : [role];
    const paging = pageArgs(args);
    const offset = (paging.page - 1) * paging.limit;
    const limit = Math.min(50, paging.limit);
    const state = String(args.state ?? 'opened').trim() || 'opened';
    const window = Math.min(100, offset + limit);
    let me = null;
    if (roles.includes('reviewer')) me = await fetchMe(ctx);

    const queryBase = {
      state,
      order_by: args.order_by ?? 'updated_at',
      sort: args.sort ?? 'desc',
      per_page: window,
      page: 1,
    };
    if (args.labels) queryBase.labels = String(args.labels);
    if (args.updated_after) queryBase.updated_after = String(args.updated_after);
    if (args.updated_before) queryBase.updated_before = String(args.updated_before);
    if (args.project) {
      const projectId = await resolveProjectId(args.project, ctx);
      if (projectId !== undefined) queryBase.project_id = projectId;
    }

    const counts = {};
    const merged = new Map();
    for (const currentRole of roles) {
      const query = { ...queryBase };
      if (currentRole === 'assigned') query.scope = 'assigned_to_me';
      else if (currentRole === 'author') query.scope = 'created_by_me';
      else if (currentRole === 'reviewer') query.reviewer_username = me.username;
      const { data, headers } = await api('my_merge_requests', '/merge_requests', {
        query,
        signal: ctx?.signal,
      });
      const list = Array.isArray(data) ? data : [];
      counts[currentRole] = headerTotal(headers) ?? list.length;
      for (const item of list) {
        const key = `${item.project_id}:${item.iid}`;
        const existing = merged.get(key);
        if (existing) {
          if (!existing.roles.includes(currentRole)) existing.roles.push(currentRole);
        } else {
          merged.set(key, { ...item, roles: [currentRole] });
        }
      }
    }

    let list = [...merged.values()].sort((a, b) => {
      const ta = Date.parse(a.updated_at ?? '') || 0;
      const tb = Date.parse(b.updated_at ?? '') || 0;
      return tb - ta;
    });
    const totalMatched = roles.reduce((sum, name) => sum + (counts[name] ?? 0), 0);
    list = list.slice(offset, offset + limit);

    let enriched = 0;
    const enrich = args.enrich !== false;
    if (enrich) {
      const enrichLimit = Math.min(list.length, 20);
      const enrichedItems = await mapLimit(list.slice(0, enrichLimit), 4, async (item) => {
        try {
          const extra = await enrichMergeRequest(item, ctx);
          return { ...item, ...extra };
        } catch (error) {
          return { ...item, enrich_error: truncate(String(error?.message ?? error), 160) };
        }
      });
      list = [...enrichedItems, ...list.slice(enrichLimit)];
      enriched = enrichLimit;
    }

    let pendingTodos;
    if (args.include_todos !== false) {
      try {
        const { data, headers } = await api('todos', '/todos', {
          query: { state: 'pending', per_page: 1 },
          signal: ctx?.signal,
        });
        pendingTodos = headerTotal(headers) ?? (Array.isArray(data) ? data.length : undefined);
      } catch {
        pendingTodos = undefined;
      }
    }
    if (Number.isInteger(pendingTodos)) counts.todos_pending = pendingTodos;

    const items = list.map((item) => {
      const base = pick(item, {
        project_id: null,
        iid: null,
        title: null,
        state: null,
        draft: null,
        source_branch: null,
        target_branch: null,
        updated_at: null,
        created_at: null,
        web_url: null,
        user_notes_count: null,
        has_conflicts: null,
        blocking_discussions_resolved: null,
        detailed_merge_status: null,
        merge_status: null,
      });
      return {
        ...base,
        project: mrProjectPath(item),
        ref: mrRef(item),
        author: item.author?.username,
        assignees: (item.assignees ?? []).map((user) => user.username),
        reviewers: (item.reviewers ?? []).map((user) => user.username),
        roles: item.roles,
        pipeline_status: item.pipeline_status ?? null,
        pipeline_id: item.pipeline_id ?? null,
        unresolved_discussions: item.unresolved_discussions ?? null,
        resolvable_discussions: item.resolvable_discussions ?? null,
        discussions_truncated: item.discussions_truncated === true,
        changes_count: item.changes_count ?? null,
        needs_attention: attentionReasons(item),
        ...(item.enrich_error !== undefined ? { enrich_error: item.enrich_error } : {}),
      };
    });

    const roleSummary = roles.map((name) => `${ROLE_LABELS[name]} ${counts[name] ?? 0}`).join(' / ');
    const todoPart = Number.isInteger(pendingTodos) ? `；待办未读 ${pendingTodos}` : '';
    const lines = list.map((item) => {
      const rolesText = item.roles.map((name) => ROLE_LABELS[name] ?? name).join('+');
      const attention = attentionReasons(item);
      const bits = [
        `${mrRef(item)} [${mrProjectPath(item)}] ${truncate(String(item.title ?? ''), 70)}`,
        `角色=${rolesText}`,
        `作者=${item.author?.username ?? '-'}`,
        `Pipeline=${item.pipeline_status ?? '-'}`,
        `未解决=${item.unresolved_discussions ?? '?'}`,
        `冲突=${item.has_conflicts === true ? '是' : item.has_conflicts === false ? '否' : '?'}`,
        `更新=${formatTime(item.updated_at) ?? '-'}`,
      ];
      if (attention.length > 0) bits.push(`关注=${attention.join('、')}`);
      return `- ${bits.join(' | ')}`;
    });
    const notes = [];
    if (totalMatched > list.length) {
      notes.push(`按角色统计共 ${totalMatched} 条（不同角色可能重叠），当前显示 ${list.length} 条；用 role 缩小范围或 page 翻页。`);
    }
    if (enrich && list.length > enriched) {
      notes.push(`仅前 ${enriched} 条补充了 Pipeline / 未解决评论 / 冲突状态。`);
    }
    if (enrich && list.length > 0) {
      notes.push('未解决评论按每个 MR 前 2 页（最多 200 条讨论）统计。');
    }
    notes.push('本工具只读：待办只能查看，标记已读/完成需在 GitLab 页面操作。');

    return result(PLATFORM, 'my_merge_requests', {
      summary: `${roleSummary}${todoPart}；显示 ${items.length} 条`,
      counts,
      lines,
      items,
      total: totalMatched,
      note: notes.join(' '),
    });
  }

  /**
   * GitLab 待办（通知/未读）列表：待处理、已完成或全部。
   * @param {any} args
   * @param {any} ctx
   */
  async function todos(args, ctx) {
    const paging = pageArgs(args);
    const state = String(args.state ?? 'pending').trim() || 'pending';
    if (!['pending', 'done', 'all'].includes(state)) {
      throw new Error('todos 的 state 仅支持 pending / done / all');
    }
    const query = { state, ...paging.query };
    if (args.target_type) query.type = String(args.target_type);
    if (args.project) {
      const projectId = await resolveProjectId(args.project, ctx);
      if (projectId !== undefined) query.project_id = projectId;
    }
    const { data, headers } = await api('todos', '/todos', { query, signal: ctx?.signal });
    const list = Array.isArray(data) ? data : [];
    const total = headerTotal(headers);
    const items = list.map((todo) => ({
      id: todo.id,
      action: todo.action_name,
      action_label: TODO_ACTION_LABELS[todo.action_name] ?? todo.action_name,
      state: todo.state,
      target_type: todo.target_type,
      project: todo.project?.path_with_namespace,
      target_iid: todo.target?.iid,
      target_title: todo.target?.title,
      target_url: todo.target_url,
      author: todo.author?.username,
      body: typeof todo.body === 'string' ? truncate(todo.body, 200) : undefined,
      created_at: todo.created_at,
    }));
    const stateLabel = { pending: '待处理', done: '已完成', all: '全部' }[state] ?? state;
    const lines = items.map((todo) => {
      const ref = todo.target_type === 'MergeRequest' ? `!${todo.target_iid ?? '?'}`
        : todo.target_type === 'Issue' ? `#${todo.target_iid ?? '?'}`
          : (todo.target_title ?? '');
      const title = todo.target_title ? ` ${truncate(String(todo.target_title), 70)}` : '';
      return `- [${todo.action_label}] ${todo.project ?? '?'} ${ref}${title} | 触发者=${todo.author ?? '-'} | ${formatTime(todo.created_at) ?? '-'}`;
    });
    return result(PLATFORM, 'todos', {
      summary: `${stateLabel}待办 ${items.length} 条`,
      lines,
      items,
      total,
      note: '待办列表即 GitLab 的通知/未读中心；接口只读，无法在此标记已读或完成，请在 GitLab 中处理。'
        + (Number.isInteger(total) && paging.page * paging.limit < total ? ` 还有更多，用 page 翻页（共 ${total} 条）。` : ''),
    });
  }

  async function pipelines(args, ctx) {
    const id = projectPath(args.project);
    const paging = pageArgs(args);
    const query = { ...paging.query, ...filterArgs(args) };
    const { data, headers } = await api('pipelines', `/projects/${id}/pipelines`, {
      query, signal: ctx?.signal,
    });
    const list = Array.isArray(data) ? data : [];
    const total = headerTotal(headers);
    return result(PLATFORM, 'pipelines', {
      summary: `Pipeline ${list.length} 条`,
      lines: list.map((item) => `- #${item.id} [${item.status}] ref=${item.ref ?? '-'} sha=${String(item.sha ?? '').slice(0, 8)} | 创建=${formatTime(item.created_at) ?? '-'}`),
      items: list.map((item) => pick(item, {
        id: null, status: null, ref: null, sha: null, created_at: null, web_url: null,
      })),
      total,
      note: pageNote(total, paging),
    });
  }

  async function pipeline(args, ctx) {
    const id = projectPath(args.project);
    const pipelineId = Number.parseInt(args.pipeline_id, 10);
    if (!Number.isInteger(pipelineId) || pipelineId <= 0) {
      throw new Error('该操作需要 pipeline_id（正整数，可从 pipelines 结果获取）');
    }
    const { data } = await api('pipeline', `/projects/${id}/pipelines/${pipelineId}`, {
      signal: ctx?.signal,
    });
    const detail = data ?? {};
    let jobs = [];
    try {
      const jobsResponse = await api('pipeline', `/projects/${id}/pipelines/${pipelineId}/jobs`, {
        query: { per_page: 50 },
        signal: ctx?.signal,
      });
      jobs = Array.isArray(jobsResponse.data) ? jobsResponse.data : [];
    } catch {
      jobs = [];
    }
    return result(PLATFORM, 'pipeline', {
      summary: `Pipeline #${detail.id} [${detail.status}]`,
      lines: [
        `- #${detail.id} [${detail.status}] ref=${detail.ref ?? '-'} sha=${String(detail.sha ?? '').slice(0, 8)}`,
        `- 创建=${formatTime(detail.created_at) ?? '-'} 耗时=${detail.duration == null ? '-' : `${Number(detail.duration).toFixed(1)}s`}`,
        `- 地址=${detail.web_url ?? '-'}`,
        ...(jobs.length > 0
          ? ['', `Jobs（${jobs.length}）：`, ...jobs.slice(0, 30).map((job) => `- ${job.name} [${job.status}] stage=${job.stage ?? '-'} 耗时=${job.duration == null ? '-' : `${Number(job.duration).toFixed(1)}s`}`)]
          : ['', 'Jobs：（接口未返回或无权限）']),
      ],
      items: [{ ...detail, jobs: jobs.map((job) => pick(job, { id: null, name: null, status: null, stage: null, duration: null })) }],
    });
  }

  async function jobs(args, ctx) {
    const id = projectPath(args.project);
    const paging = pageArgs(args);
    const query = { ...paging.query };
    if (args.scope) query.scope = String(args.scope);
    const { data, headers } = await api('jobs', `/projects/${id}/jobs`, { query, signal: ctx?.signal });
    const list = Array.isArray(data) ? data : [];
    const total = headerTotal(headers);
    return result(PLATFORM, 'jobs', {
      summary: `Job ${list.length} 条`,
      lines: list.map((item) => `- #${item.id} ${item.name} [${item.status}] stage=${item.stage ?? '-'} ref=${item.ref ?? '-'} | ${formatTime(item.created_at) ?? '-'}`),
      items: list.map((item) => pick(item, {
        id: null, name: null, status: null, stage: null, ref: null, created_at: null,
      })),
      total,
      note: pageNote(total, paging),
    });
  }

  async function search(args, ctx) {
    const queryText = String(args.query ?? args.search ?? '').trim();
    if (queryText === '') throw new Error('该操作需要 query（搜索关键字）');
    const scope = String(args.scope ?? 'projects');
    const paging = pageArgs(args);
    const query = { ...paging.query, scope, search: queryText };
    const { data, headers } = await api('search', '/search', { query, signal: ctx?.signal });
    const list = Array.isArray(data) ? data : [];
    const total = headerTotal(headers);
    return result(PLATFORM, 'search', {
      summary: `搜索「${queryText}」（scope=${scope}）命中 ${list.length} 条`,
      lines: list.map((item) => {
        const label = item.path_with_namespace ?? item.web_url ?? `${item.project_id ?? ''}${item.iid ? `#${item.iid}` : ''}`;
        const title = item.title ?? item.name ?? item.filename ?? '';
        return `- ${label}${title ? ` | ${String(title).slice(0, 70)}` : ''}`;
      }),
      items: list.map((item) => pick(item, {
        id: null, iid: null, name: null, title: null, path_with_namespace: null,
        project_id: null, web_url: null,
      })),
      total,
      note: pageNote(total, paging),
    });
  }

  return [officeTool({
    name: 'office_gitlab',
    description: [
      '只读查询公司 GitLab（https://gitlab.scutech.com）的项目、分支、提交、文件、Issue、Merge Request、Pipeline/Job 与全局搜索；'
      + '并提供「我的 MR / 未读待办」个人视图（类似 GitLab Notification 浏览器插件）。',
      '参数 action 必填，取值与语义：',
      'current_user=当前 token 对应用户；',
      'projects=我参与的项目列表（可按 search 过滤，分页）；',
      'project=单个项目详情（project 必填）；',
      'branches=项目分支（project 必填，可按 search 过滤）；',
      'commits=项目提交（project 必填，可按 ref/since/until/author 过滤）；',
      'file=仓库文件内容（project + path 必填，可选 ref，默认默认分支；内容截断到 2 万字符）；',
      'issues=项目 Issue 列表（project 必填，可按 state/labels/search/author/assignee 过滤）；',
      'issue=单条 Issue 详情（project + iid 必填）；',
      'merge_requests=项目 MR 列表（project 必填，可按 state/labels/search/author 过滤，state 支持 opened/closed/merged/all）；',
      'merge_request=单条 MR 详情（project + iid 必填；含 Pipeline 状态、未解决评论与合并冲突）；',
      'my_merge_requests=我的 MR 聚合：role=all 时同时返回「指派给我 / 待我 Review / 我创建的」三类，'
      + '每条附带 Pipeline 状态、未解决评论数、合并冲突、详细合并状态与关注原因（role 可选 all/assigned/reviewer/author；'
      + 'state 默认 opened；可按 project/labels/updated_after/updated_before 过滤；enrich=false 可跳过逐条补充）；'
      + '结果含 counts 统计与待办未读数；',
      'todos=GitLab 待办/通知列表（state 默认 pending，可 pending/done/all；可用 target_type 过滤类型如 MergeRequest/Issue；分页）；',
      'pipelines=项目 Pipeline 列表（project 必填，可按 status/ref 过滤）；',
      'pipeline=Pipeline 详情 + 最近 50 个 Job（project + pipeline_id 必填）；',
      'jobs=项目 Job 列表（project 必填，可选 scope）；',
      'search=全局搜索（query 必填，scope 支持 projects/issues/merge_requests/commits/blobs/users 等）。',
      '认证使用 Personal Access Token（PRIVATE-TOKEN）；未配置 token 时只能读取公开项目，私有资源会返回 401 提示。',
      '所有能力只读；返回 {platform, action, summary?, lines?, items?, total?, note?}，lines 为中文紧凑行。',
    ].join(''),
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: [
          'current_user', 'projects', 'project', 'branches', 'commits', 'file',
          'issues', 'issue', 'merge_requests', 'merge_request',
          'pipelines', 'pipeline', 'jobs', 'search',
          'my_merge_requests', 'todos',
        ],
        description: '要执行的操作：current_user / projects / project / branches / commits / file / issues / issue / merge_requests / merge_request / pipelines / pipeline / jobs / search / my_merge_requests / todos',
      },
      project: {
        type: 'string',
        description: '项目 id（如 1234）或 group/name 完整路径（如 scutech/autotest，也接受项目 URL）；除 current_user/projects/search/my_merge_requests/todos 外多数 action 必填；my_merge_requests/todos 中作为可选过滤条件',
      },
      iid: {
        type: 'integer',
        description: '项目内编号：action=issue 或 merge_request 时必填，如 134773',
      },
      pipeline_id: {
        type: 'integer',
        description: 'Pipeline id；仅 action=pipeline 时必填，可从 pipelines 结果获取',
      },
      ref: {
        type: 'string',
        description: '分支/标签名；action=file 时可选（默认默认分支），action=commits/pipelines 时作为过滤条件',
      },
      path: {
        type: 'string',
        description: '仓库内文件路径（如 README.md、src/main.js）；仅 action=file 时必填',
      },
      search: {
        type: 'string',
        description: '关键字过滤：projects/branches/issues/merge_requests 等列表 action 可用',
      },
      query: {
        type: 'string',
        description: '搜索关键字；action=search 时必填',
      },
      scope: {
        type: 'string',
        description: 'action=search 的搜索范围，默认 projects；也可 issues / merge_requests / commits / blobs / users，action=jobs 时可传 Job scope',
      },
      state: {
        type: 'string',
        description: '状态过滤：issues 用 opened/closed/all，merge_requests/my_merge_requests 用 opened/closed/merged/all（my_merge_requests 默认 opened），todos 用 pending/done/all（默认 pending）',
      },
      labels: {
        type: 'string',
        description: '标签过滤（逗号分隔），用于 issues / merge_requests',
      },
      author: {
        type: 'string',
        description: '作者用户名过滤，用于 commits / issues / merge_requests',
      },
      assignee: {
        type: 'string',
        description: '指派人用户名过滤，用于 issues / merge_requests',
      },
      reviewer: {
        type: 'string',
        description: 'Reviewer 用户名过滤，用于 merge_requests',
      },
      role: {
        type: 'string',
        enum: ['all', 'assigned', 'reviewer', 'author'],
        description: 'my_merge_requests 用：all=三类合并（默认），assigned=指派给我，reviewer=我作为 Reviewer，author=我创建的',
      },
      updated_after: {
        type: 'string',
        description: 'my_merge_requests 用：只返回该时间之后更新的 MR（ISO8601，如 2026-12-01T00:00:00Z）',
      },
      updated_before: {
        type: 'string',
        description: 'my_merge_requests 用：只返回该时间之前更新的 MR（ISO8601）',
      },
      enrich: {
        type: 'boolean',
        description: 'my_merge_requests 用：是否逐条补充 Pipeline/未解决评论/冲突（默认 true；每 MR 额外 2 个只读请求，最多补充前 20 条）',
      },
      include_todos: {
        type: 'boolean',
        description: 'my_merge_requests 用：是否附带待办未读数（默认 true）',
      },
      target_type: {
        type: 'string',
        description: 'todos 用：待办目标类型过滤，如 MergeRequest / Issue / Commit',
      },
      since: {
        type: 'string',
        description: '起始时间（YYYY-MM-DD 或 ISO8601），用于 commits',
      },
      until: {
        type: 'string',
        description: '结束时间（YYYY-MM-DD 或 ISO8601），用于 commits',
      },
      status: {
        type: 'string',
        description: 'Pipeline 状态过滤（created/pending/running/success/failed/canceled/skipped），用于 pipelines',
      },
      order_by: {
        type: 'string',
        description: '排序字段，用于 projects，默认 last_activity_at',
      },
      sort: {
        type: 'string',
        description: '排序方向 asc/desc，默认 desc',
      },
      page: { type: 'integer', description: '页码，从 1 开始，默认 1' },
      limit: { type: 'integer', description: `每页条数，默认 ${DEFAULT_LIMIT}，最大 ${MAX_LIMIT}` },
    },
    async execute(args, ctx) {
      try {
        return await dispatch({
          current_user: currentUser,
          projects,
          project,
          branches,
          commits,
          file,
          issues,
          issue,
          merge_requests: mergeRequests,
          merge_request: mergeRequest,
          pipelines,
          pipeline,
          jobs,
          search,
          my_merge_requests: myMergeRequests,
          todos,
        }, PLATFORM)(args, ctx);
      } catch (error) {
        throw toOfficeError(args?.action ?? 'query', error);
      }
    },
    isConcurrencySafe: () => true,
    callTitle: (args) => {
      const target = args?.project ? ` ${args.project}` : '';
      const iid = args?.iid ? ` #${args.iid}` : '';
      return `GitLab: ${args?.action ?? 'query'}${target}${iid}`;
    },
  })];
}
