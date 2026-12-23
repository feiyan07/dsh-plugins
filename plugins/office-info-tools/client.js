/**
 * Office workbench — right-sidebar page tab.
 *
 * A personal dashboard for GitLab and Redmine, backed by the Host half's own
 * HTTP route (`POST /office-info/api/<platform>`). GitLab stays read-only;
 * Redmine supports controlled writes (issues, comments, time entries, wiki,
 * attachments, relations, checklists). It registers one page tab type into
 * DSH's right sidebar, renders its body/title through the keyed
 * sidebar.right.pane.tab seats, and owns all teardown.
 *
 * Refresh is explicit (pull model).
 */
window.__ModuleLoader__.load({
  id: '@local/office-info-tools',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useState } = React;

    const PACKAGE = '@local/office-info-tools';
    const TAB_ID = PACKAGE + ':workbench';
    const KIND = TAB_ID;
    const NS = 'officeInfoWorkbench';
    const API = 'office-info/api';

    const ZH = {
      tabTitle: '办公看板',
      guideDesc: '查看我的 GitLab MR/待办与 Redmine 问题/工时；支持写入 Redmine',
      refresh: '刷新',
      refreshing: '刷新中…',
      refreshAll: '全部刷新',
      open: '打开办公看板',
      gitlab: 'GitLab',
      redmine: 'Redmine',
      myMrs: '我的合并请求',
      todos: '待办 / 未读',
      myIssues: '我的 Redmine 问题',
      myUpdates: '最近更新',
      roleAll: '全部',
      roleAssigned: '指派给我',
      roleReviewer: '待我 Review',
      roleAuthor: '我创建的',
      roleWatched: '我关注',
      roleReported: '我报告的问题',
      countReported: '我报告',
      tracker: '类型',
      created: '创建',
      spentHours: '工时',
      statusFilter: '状态',
      versionFilter: '目标版本',
      statusOpen: '未关闭',
      statusAll: '全部状态',
      statusClosed: '已关闭',
      versionAll: '全部版本',
      versionNone: '未设置目标版本',
      filtering: '筛选中…',
      filterOptionsError: '筛选选项加载失败（仍可按未关闭/全部/已关闭筛选）',
      stateOpened: '进行中',
      stateOpen: '未关闭',
      stateClosed: '已关闭',
      stateAll: '全部',
      since24h: '24 小时',
      since7d: '7 天',
      loading: '加载中…',
      empty: '暂无数据',
      error: '加载失败',
      retry: '重试',
      total: '共 {n} 条',
      unread: '待办未读 {n}',
      pipeline: 'Pipeline',
      unresolved: '未解决',
      conflicts: '冲突',
      yes: '是',
      no: '否',
      unknown: '未知',
      updated: '更新',
      by: '作者',
      assignee: '指派',
      project: '项目',
      attention: '关注',
      notes: '评论',
      newNotes: '新评论',
      openLink: '打开',
      noInstance: '未配置实例',
      summary: '概览',
      lastRefresh: '上次刷新',
      never: '尚未刷新',
      hint: '看板：GitLab 仍只读；Redmine 支持工单/评论/工时/Wiki/附件写入。标记待办已读请到 GitLab 页面操作。',
      hintShort: 'GitLab 只读 · Redmine 可写',
      hintLong: '看板：GitLab 仍只读；Redmine 支持工单/评论/工时/Wiki/附件写入。标记待办已读请到 GitLab 页面操作。',
      countAssigned: '指派给我',
      countReviewer: '待 Review',
      countAuthor: '我创建',
      countWatched: '我关注',
      countPending: '待办未读',
      mrAttention: '需关注',
      autoRefresh: '自动刷新',
      intervalLabel: '自动刷新间隔',
      minuteN: '{n} 分钟',
      nextRefresh: '下次约 {time}',
      desktopNotify: '桌面通知',
      notifyDenied: '桌面通知未授权，仅显示看板内提醒',
      notifyUnsupported: '当前环境不支持系统通知，仅显示看板内提醒',
      notifyOn: '桌面通知已开启',
      notifyNeedsAuto: '需先开启自动刷新',
      autoRefreshTipShort: '页面打开期间生效',
      autoRefreshTip: '页面打开期间生效；有新 MR/待办/讨论时提醒',
      newEventsCount: '新动态 {n} 条',
      newEvents: '新动态',
      dismiss: '知道了',
      moreEvents: '还有 {n} 条未显示',
      badgePending: '待办未读 {n}',
      notifyTitle: '办公看板有新动态',
      notifyMore: '…共 {n} 条',
      mrNew: '新 MR：{ref} {project} {title}',
      mrUpdated: 'MR 有新讨论：{ref} {project} {title}{detail}',
      todoNew: '新待办：{label} {project} {target} {title}',
      issueNew: '新 Redmine 问题：#{id} {subject}',
      issueUpdated: 'Redmine 讨论更新：#{id} {subject}{detail}',
      notesChange: '评论 {prev}→{now}',
      unresolvedChange: '未解决 {prev}→{now}',
      newNotesCount: '新评论 {n}',
      weekTimeTitle: '本周工时',
      weekTimeTotal: '合计',
      weekTimeRange: '统计范围：{from} ~ {to}',
      weekTimeDaySummary: '{count} 条 · {hours} h',
      weekTimeEmpty: '本周暂无工时记录',
      weekTimeNoEntries: '当天没有工时记录',
      weekTimeError: '工时加载失败',
      weekTimePartial: '部分工时数据未加载：{detail}',
      weekTimeEditableBadge: '可写',
      weekTimeHint: '点击日期查看当日明细；展开后可登记、编辑或删除',
      weekTimeTotalPartial: '合计（部分）',
      weekTimeSubjectPartial: 'issue 标题未加载（工时合计完整）：{detail}',
      weekTimeRefreshFailed: '工时刷新失败，显示上次数据',
      weekTimeToday: '今天',
      weekTimeTruncated: '部分实例工时记录过多，统计可能不完整。',
      weekdayMon: '周一',
      weekdayTue: '周二',
      weekdayWed: '周三',
      weekdayThu: '周四',
      weekdayFri: '周五',
      weekdaySat: '周六',
      weekdaySun: '周日',
      save: '保存',
      saving: '保存中…',
      cancel: '取消',
      close: '关闭',
      delete: '删除',
      deleting: '删除中…',
      edit: '编辑',
      add: '新增',
      confirm: '确认',
      required: '必填',
      optional: '可选',
      instance: '实例',
      writeActions: '写操作',
      writeNewIssue: '新建工单',
      writeSubtask: '子任务',
      writeComment: '评论',
      writeEdit: '编辑',
      writeWiki: 'Wiki 编辑',
      writeMore: '关联/清单',
      writeHint: '写操作会直接修改 Redmine；删除不可恢复。GitLab / License / MeterSphere / OpenStack 仍为只读。',
      writeSuccess: '操作成功',
      writeNoChanges: '没有需要保存的变更',
      writeRequired: '请填写{field}',
      writeFailed: '操作失败',
      writeReadOnlyOther: 'GitLab / License / MeterSphere / OpenStack 仍为只读',
      fieldProject: '项目',
      fieldTracker: '跟踪器',
      fieldCategory: '类别',
      fieldSubject: '标题',
      fieldDescription: '描述',
      fieldStatus: '状态',
      fieldPriority: '优先级',
      fieldAssignee: '指派给',
      fieldUnassigned: '未指派',
      fieldParent: '父工单',
      fieldStartDate: '开始日期',
      fieldDueDate: '截止日期',
      fieldEstimate: '预估工时',
      fieldProgress: '完成度（%）',
      fieldPrivate: '私密工单',
      fieldNotes: '评论',
      fieldComments: '备注',
      fieldPrivateNotes: '私密评论',
      fieldCustomFields: '自定义字段 JSON',
      fieldCustomFieldsHint: '例如 {"37":"高"}；留空表示不修改',
      fieldAttachments: '附件',
      fieldActivity: '活动',
      fieldHours: '工时',
      fieldSpentOn: '日期',
      fieldWikiProject: '项目',
      fieldWikiPage: '页面标题',
      fieldWikiText: '正文',
      fieldWikiComments: '修改说明',
      fieldRelationType: '关联类型',
      fieldTargetIssue: '目标工单号',
      fieldChecklistItem: '检查项',
      issueCreateTitle: '新建工单',
      issueSubtaskTitle: '新建子任务（父工单 #{id}）',
      issueEditTitle: '编辑工单 #{id}',
      issueDetailTitle: '工单详情 #{id}',
      issueOpenDetail: '查看工单详情并编辑',
      issueOpenExternal: '在 Redmine 打开',
      issueDetailEdit: '编辑工单',
      issueDetailNoDescription: '暂无描述',
      issueDetailRelations: '关联',
      issueDetailChildren: '子任务',
      issueDetailCustomFields: '自定义字段',
      issueCommentTitle: '评论工单 #{id}',
      issueCreateSubmit: '创建工单',
      issueUpdateSubmit: '保存修改',
      issueCommentSubmit: '发表评论',
      issueCreateSuccess: '已创建工单 #{id}',
      issueUpdateSuccess: '已更新工单 #{id}',
      issueCommentSuccess: '已评论工单 #{id}',
      issueCommentRequired: '请输入评论内容或添加附件',
      wikiExistsHint: '页面已存在；请先点击「加载页面」再编辑，以免覆盖。',
      relationSelf: '不能关联工单自身',
      issueConflictHint: '工单已被他人更新；请关闭后刷新看板再重试。',
      issueDescriptionTooLong: '描述超过编辑上限，已禁用描述修改；请到 Redmine 编辑。',
      issueCustomFieldsInvalid: '自定义字段 JSON 无效',
      issueParentPlaceholder: '父工单号（可选）',
      issueLookupPlaceholder: '输入工单号，如 166602',
      issueLookupBusy: '识别中…',
      issueLookupDone: '已识别：#{id} {subject}',
      issueLookupMissing: '未找到工单 #{id}',
      issueLookupInvalid: '请输入有效的工单号',
      issueLookup: '识别',
      timeAddTitle: '登记工时',
      timeEditTitle: '编辑工时 #{id}',
      timeAddSubmit: '登记工时',
      timeEditSubmit: '保存工时',
      timeAddSuccess: '已登记工时 {hours} h',
      timeEditSuccess: '已更新工时 {hours} h',
      timeDeleteSuccess: '已删除工时记录',
      timeDeleteConfirm: '确认删除这条工时记录？',
      timeDeleteBusy: '删除中…',
      timeProjectPlaceholder: '留空则按工单所属项目',
      timeActivityPlaceholder: '选择活动',
      timeRequiredIssueOrProject: '请输入工单号或选择项目',
      timeHoursInvalid: '工时格式应为 1.5 或 1:30，必须大于 0 且不超过 1000',
      timeDateInvalid: '日期格式应为 YYYY-MM-DD',
      timeActivitiesLoadFailed: '活动列表加载失败',
      timeIssue: '关联工单',
      timeIssueRequired: '请输入工单号',
      timeIssueLookupBusy: '识别中…',
      wikiEditTitle: '编辑 Wiki',
      wikiLoad: '加载页面',
      wikiLoading: '加载中…',
      wikiLoaded: '已加载 v{version}',
      wikiLoadMissing: '未找到页面；填写正文后保存将创建新页面',
      wikiLoadHint: '填写标题后可点击「加载页面」读取现有内容；未加载时保存将作为新页面创建（若同名页面已存在会阻止覆盖）。',
      wikiLoadFailed: '加载 Wiki 失败',
      wikiPageRequired: '请填写项目与页面标题',
      wikiSaved: '已保存 Wiki',
      wikiTitleInputPlaceholder: '如 Home 或 自动化测试_Quick_Start',
      relationCreateTitle: '新增工单关联',
      relationCreateSubmit: '创建关联',
      relationCreateSuccess: '已创建关联',
      relationAndChecklistTitle: '关联与检查清单',
      relationType_relates: '相关',
      relationType_duplicates: '重复于',
      relationType_duplicated: '被重复',
      relationType_blocks: '阻塞',
      relationType_blocked: '被阻塞',
      relationType_precedes: '先于',
      relationType_follows: '后于',
      relationType_copied_to: '复制到',
      relationType_copied_from: '复制自',
      checklistTitle: '检查清单',
      checklistLoad: '加载检查项',
      checklistLoading: '加载中…',
      checklistEmpty: '该工单没有检查项',
      checklistLoaded: '已加载 {count} 个检查项',
      checklistToggleSuccess: '已更新检查项',
      checklistToggleFailed: '检查项更新失败',
      moreWriteHint: '选择要执行的写操作',
      attachmentAdd: '添加附件',
      attachmentUploading: '上传中…',
      attachmentRemove: '移除',
      attachmentTooLarge: '单个附件不能超过 50 MiB',
      attachmentUploadFailed: '附件上传失败',
      attachmentUploaded: '已上传 {name}',
      attachmentRequired: '请等待附件上传完成或移除未就绪附件',
      modalCloseAria: '关闭',
      writeClose: '关闭',
      writeCancel: '取消',
      setupChecking: '正在检查初始化状态…',
      setupTitle: '初始化登录信息',
      setupUpdateTitle: '更新登录信息',
      setupDesc: '首次使用请填写各平台登录凭据。凭据仅保存在本机 DSH 凭据存储，不写入插件包、配置文件或浏览器存储；留空的平台暂不启用。',
      setupUpdateDesc: '修改登录信息：留空的密钥字段保留已保存的值；勾选“清除此平台凭据”并保存才会删除该平台记录。',
      setupOpen: '凭据设置',
      setupSave: '保存并开始',
      setupSaving: '保存中…',
      setupCancel: '取消',
      setupConfigured: '已配置',
      setupConfiguredExternal: '由环境变量/config 配置',
      setupKeepExternalPlaceholder: '由环境变量/config 提供（留空沿用）',
      setupNotConfigured: '未启用',
      setupKeepPlaceholder: '已配置（留空保持不变）',
      setupOptional: '留空则暂不启用',
      setupClear: '清除此平台凭据',
      setupClearHint: '勾选后保存会删除该平台的已保存凭据',
      setupBaseUrl: '站点地址',
      setupApiKey: 'API Key',
      setupToken: 'Personal Access Token',
      setupAccessKey: 'Access Key',
      setupSecretKey: 'Secret Key',
      setupAuthUrl: '认证地址（Auth URL）',
      setupUsername: '用户名',
      setupPassword: '密码',
      setupProjectName: '项目名（Project）',
      setupStorageNote: '凭据保存在 DSH 凭据存储（scope=office-info-tools），不会写入插件目录、config 或浏览器 localStorage，也不会显示在界面或日志中。',
      setupNoStore: '当前 profile 未提供 DSH 凭据存储，无法保存凭据；请先启用 credentials 服务后重试。',
      setupSaved: '登录信息已保存，正在加载看板…',
      setupClearAllHint: '首次初始化至少填写一个平台；更新时可清除全部已保存记录，看板会回到未初始化状态。',
      updateCheck: '检查更新',
      updateChecking: '正在检查更新…',
      updateCheckingShort: '检查中…',
      updateApply: '立即升级',
      updateApplying: '正在升级，请稍候…',
      updateApplyingShort: '升级中…',
      updateApplyHint: '升级会通过 DSH 重新安装插件，期间看板短暂不可用；完成后页面会自动刷新。',
      updateAvailable: '发现新版本 v{version}（当前 v{current}）',
      updateUpToDate: '已是最新版本（v{version}）',
      updateNotes: '更新说明',
      updateApplied: '升级完成，正在切换到 v{version}…',
      updateRestartRequired: '升级完成，需要重启 DSH 后生效。',
      updateFailed: '在线升级失败',
      updateApplyFailed: '升级未成功，已保留或恢复旧版本。',
      updateVerifyFailed: '升级请求已返回，但未能确认新版本生效；请刷新页面后重试。',
      updateDismiss: '关闭',
      updateRetry: '重试',
      updateReload: '刷新页面',
      updateReleasePage: '查看发布页',
      updateReasonManagerUnavailable: '当前 profile 未提供 DSH pluginManager 服务，无法使用插件内在线升级。',
      updateReasonNotInstalled: '当前 profile 中未找到本插件，无法使用插件内在线升级。',
      updateReasonNotUpdatable: '当前不是从 GitHub（固定 commit）安装的，请按 README 从 GitHub 安装后再使用插件内在线升级。',
    };

    const EN = {
      tabTitle: 'Office Inbox',
      guideDesc: 'My GitLab MRs/todos and Redmine issues/time; Redmine can be edited',
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      refreshAll: 'Refresh all',
      open: 'Open Office Inbox',
      gitlab: 'GitLab',
      redmine: 'Redmine',
      myMrs: 'My Merge Requests',
      todos: 'To-dos / Unread',
      myIssues: 'My Redmine Issues',
      myUpdates: 'Recent Updates',
      roleAll: 'All',
      roleAssigned: 'Assigned to me',
      roleReviewer: 'Review requested',
      roleAuthor: 'Created by me',
      roleWatched: 'Watching',
      roleReported: 'Reported by me',
      countReported: 'Reported',
      tracker: 'Tracker',
      created: 'Created',
      spentHours: 'Spent',
      statusFilter: 'Status',
      versionFilter: 'Target version',
      statusOpen: 'Open',
      statusAll: 'All statuses',
      statusClosed: 'Closed',
      versionAll: 'All versions',
      versionNone: 'No target version',
      filtering: 'Filtering…',
      filterOptionsError: 'Failed to load filter options (Open / All / Closed still work)',
      stateOpened: 'Open',
      stateOpen: 'Open',
      stateClosed: 'Closed',
      stateAll: 'All',
      since24h: '24h',
      since7d: '7d',
      loading: 'Loading…',
      empty: 'No items',
      error: 'Failed to load',
      retry: 'Retry',
      total: '{n} items',
      unread: '{n} unread todos',
      pipeline: 'Pipeline',
      unresolved: 'Unresolved',
      conflicts: 'Conflicts',
      yes: 'Yes',
      no: 'No',
      unknown: '?',
      updated: 'Updated',
      by: 'Author',
      assignee: 'Assignee',
      project: 'Project',
      attention: 'Attention',
      notes: 'Notes',
      newNotes: 'New notes',
      openLink: 'Open',
      noInstance: 'No instance configured',
      summary: 'Summary',
      lastRefresh: 'Last refresh',
      never: 'Not refreshed yet',
      hint: 'GitLab remains read-only; Redmine supports issue, comment, time, wiki and attachment writes. Mark todos as done in GitLab.',
      hintShort: 'GitLab read-only · Redmine writable',
      hintLong: 'GitLab remains read-only; Redmine supports issue, comment, time, wiki and attachment writes. Mark todos as done in GitLab.',
      countAssigned: 'Assigned',
      countReviewer: 'Review',
      countAuthor: 'Authored',
      countWatched: 'Watched',
      countPending: 'Unread todos',
      mrAttention: 'Needs attention',
      autoRefresh: 'Auto refresh',
      intervalLabel: 'Auto-refresh interval',
      minuteN: '{n} min',
      nextRefresh: 'Next ~{time}',
      desktopNotify: 'Desktop notifications',
      notifyDenied: 'Desktop notifications not permitted; in-app alerts only',
      notifyUnsupported: 'System notifications unavailable here; in-app alerts only',
      notifyOn: 'Desktop notifications on',
      notifyNeedsAuto: 'Turn on auto refresh first',
      autoRefreshTipShort: 'Active while page is open',
      autoRefreshTip: 'Active while page is open; alerts on new MRs/todos/discussions',
      newEventsCount: '{n} new updates',
      newEvents: 'New updates',
      dismiss: 'Dismiss',
      moreEvents: '{n} more not shown',
      badgePending: '{n} unread todos',
      notifyTitle: 'Office Inbox — new updates',
      notifyMore: '…{n} total',
      mrNew: 'New MR: {ref} {project} {title}',
      mrUpdated: 'MR discussion updated: {ref} {project} {title}{detail}',
      todoNew: 'New todo: {label} {project} {target} {title}',
      issueNew: 'New Redmine issue: #{id} {subject}',
      issueUpdated: 'Redmine discussion updated: #{id} {subject}{detail}',
      notesChange: 'notes {prev}→{now}',
      unresolvedChange: 'unresolved {prev}→{now}',
      newNotesCount: '{n} new notes',
      weekTimeTitle: 'This week’s hours',
      weekTimeTotal: 'Total',
      weekTimeRange: 'Range: {from} ~ {to}',
      weekTimeDaySummary: '{count} entries · {hours} h',
      weekTimeEmpty: 'No time entries this week',
      weekTimeNoEntries: 'No time entries for this day',
      weekTimeError: 'Could not load time entries',
      weekTimePartial: 'Some time data did not load: {detail}',
      weekTimeEditableBadge: 'Writable',
      weekTimeHint: 'Select a day to see details; add, edit or delete entries',
      weekTimeTotalPartial: 'Total (partial)',
      weekTimeSubjectPartial: 'Issue titles did not load (hours are complete): {detail}',
      weekTimeRefreshFailed: 'Time refresh failed; showing previous data',
      weekTimeToday: 'Today',
      weekTimeTruncated: 'Some instances returned too many entries; totals may be incomplete.',
      weekdayMon: 'Mon',
      weekdayTue: 'Tue',
      weekdayWed: 'Wed',
      weekdayThu: 'Thu',
      weekdayFri: 'Fri',
      weekdaySat: 'Sat',
      weekdaySun: 'Sun',
      save: 'Save',
      saving: 'Saving…',
      cancel: 'Cancel',
      close: 'Close',
      delete: 'Delete',
      deleting: 'Deleting…',
      edit: 'Edit',
      add: 'Add',
      confirm: 'Confirm',
      required: 'Required',
      optional: 'Optional',
      instance: 'Instance',
      writeActions: 'Write actions',
      writeNewIssue: 'New issue',
      writeSubtask: 'Subtask',
      writeComment: 'Comment',
      writeEdit: 'Edit',
      writeWiki: 'Edit wiki',
      writeMore: 'Relations & checklists',
      writeHint: 'Writes modify Redmine directly; deletions cannot be undone. GitLab / License / MeterSphere / OpenStack remain read-only.',
      writeSuccess: 'Done',
      writeNoChanges: 'No changes to save',
      writeRequired: '{field} is required',
      writeFailed: 'Operation failed',
      writeReadOnlyOther: 'GitLab / License / MeterSphere / OpenStack remain read-only',
      fieldProject: 'Project',
      fieldTracker: 'Tracker',
      fieldCategory: 'Category',
      fieldSubject: 'Subject',
      fieldDescription: 'Description',
      fieldStatus: 'Status',
      fieldPriority: 'Priority',
      fieldAssignee: 'Assignee',
      fieldUnassigned: 'Unassigned',
      fieldParent: 'Parent issue',
      fieldStartDate: 'Start date',
      fieldDueDate: 'Due date',
      fieldEstimate: 'Estimated hours',
      fieldProgress: 'Progress (%)',
      fieldPrivate: 'Private issue',
      fieldNotes: 'Comment',
      fieldComments: 'Comments',
      fieldPrivateNotes: 'Private note',
      fieldCustomFields: 'Custom fields JSON',
      fieldCustomFieldsHint: 'e.g. {"37":"High"}; leave blank to leave unchanged',
      fieldAttachments: 'Attachments',
      fieldActivity: 'Activity',
      fieldHours: 'Hours',
      fieldSpentOn: 'Date',
      fieldWikiProject: 'Project',
      fieldWikiPage: 'Page title',
      fieldWikiText: 'Content',
      fieldWikiComments: 'Change note',
      fieldRelationType: 'Relation type',
      fieldTargetIssue: 'Target issue',
      fieldChecklistItem: 'Checklist item',
      issueCreateTitle: 'New issue',
      issueSubtaskTitle: 'New subtask of #{id}',
      issueEditTitle: 'Edit issue #{id}',
      issueDetailTitle: 'Issue details #{id}',
      issueOpenDetail: 'View issue details and edit',
      issueOpenExternal: 'Open in Redmine',
      issueDetailEdit: 'Edit issue',
      issueDetailNoDescription: 'No description',
      issueDetailRelations: 'Relations',
      issueDetailChildren: 'Subtasks',
      issueDetailCustomFields: 'Custom fields',
      issueCommentTitle: 'Comment on issue #{id}',
      issueCreateSubmit: 'Create issue',
      issueUpdateSubmit: 'Save changes',
      issueCommentSubmit: 'Post comment',
      issueCreateSuccess: 'Created issue #{id}',
      issueUpdateSuccess: 'Updated issue #{id}',
      issueCommentSuccess: 'Commented on issue #{id}',
      issueCommentRequired: 'Enter a comment or attach a file',
      wikiExistsHint: 'The page exists; click “Load page” before editing to avoid overwriting it.',
      relationSelf: 'An issue cannot be related to itself',
      issueConflictHint: 'The issue was changed by someone else. Close, refresh the board, then retry.',
      issueDescriptionTooLong: 'The description exceeds the edit limit, so editing it is disabled. Edit it in Redmine.',
      issueCustomFieldsInvalid: 'Invalid custom fields JSON',
      issueParentPlaceholder: 'Parent issue number (optional)',
      issueLookupPlaceholder: 'Issue number, e.g. 166602',
      issueLookupBusy: 'Looking up…',
      issueLookupDone: 'Found: #{id} {subject}',
      issueLookupMissing: 'Issue #{id} not found',
      issueLookupInvalid: 'Enter a valid issue number',
      issueLookup: 'Look up',
      timeAddTitle: 'Log time',
      timeEditTitle: 'Edit time entry #{id}',
      timeAddSubmit: 'Log time',
      timeEditSubmit: 'Save time',
      timeAddSuccess: 'Logged {hours} h',
      timeEditSuccess: 'Updated time to {hours} h',
      timeDeleteSuccess: 'Time entry deleted',
      timeDeleteConfirm: 'Delete this time entry?',
      timeDeleteBusy: 'Deleting…',
      timeProjectPlaceholder: 'Blank uses the issue project',
      timeActivityPlaceholder: 'Select activity',
      timeRequiredIssueOrProject: 'Enter an issue number or choose a project',
      timeHoursInvalid: 'Use 1.5 or 1:30; hours must be > 0 and <= 1000',
      timeDateInvalid: 'Date must be YYYY-MM-DD',
      timeActivitiesLoadFailed: 'Could not load activities',
      timeIssue: 'Issue',
      timeIssueRequired: 'Enter an issue number',
      timeIssueLookupBusy: 'Looking up…',
      wikiEditTitle: 'Edit wiki',
      wikiLoad: 'Load page',
      wikiLoading: 'Loading…',
      wikiLoaded: 'Loaded v{version}',
      wikiLoadMissing: 'Page not found; save to create it',
      wikiLoadHint: 'Enter a title and click “Load page” to read existing content; saving without loading creates a new page (an existing page with the same title will not be overwritten).',
      wikiLoadFailed: 'Failed to load wiki',
      wikiPageRequired: 'Project and page title are required',
      wikiSaved: 'Wiki saved',
      wikiTitleInputPlaceholder: 'e.g. Home',
      relationCreateTitle: 'Add relation',
      relationCreateSubmit: 'Create relation',
      relationCreateSuccess: 'Relation created',
      relationAndChecklistTitle: 'Relations & checklists',
      relationType_relates: 'Relates to',
      relationType_duplicates: 'Duplicates',
      relationType_duplicated: 'Duplicated by',
      relationType_blocks: 'Blocks',
      relationType_blocked: 'Blocked by',
      relationType_precedes: 'Precedes',
      relationType_follows: 'Follows',
      relationType_copied_to: 'Copied to',
      relationType_copied_from: 'Copied from',
      checklistTitle: 'Checklists',
      checklistLoad: 'Load checklist',
      checklistLoading: 'Loading…',
      checklistEmpty: 'No checklist items',
      checklistLoaded: 'Loaded {count} items',
      checklistToggleSuccess: 'Checklist item updated',
      checklistToggleFailed: 'Failed to update checklist item',
      moreWriteHint: 'Choose a write action',
      attachmentAdd: 'Add attachment',
      attachmentUploading: 'Uploading…',
      attachmentRemove: 'Remove',
      attachmentTooLarge: 'Each attachment must be at most 50 MiB',
      attachmentUploadFailed: 'Attachment upload failed',
      attachmentUploaded: 'Uploaded {name}',
      attachmentRequired: 'Wait for uploads to finish or remove incomplete attachments',
      modalCloseAria: 'Close',
      writeClose: 'Close',
      writeCancel: 'Cancel',
      setupChecking: 'Checking setup status…',
      setupTitle: 'Initial setup',
      setupUpdateTitle: 'Update sign-in details',
      setupDesc: 'Enter sign-in credentials for each platform. Credentials are stored only in the local DSH credential store, never in the plugin package, config, or browser storage. Leave a platform blank to keep it disabled.',
      setupUpdateDesc: 'Update sign-in details: blank secret fields keep the saved values; check “Clear this platform” and save to delete a platform record.',
      setupOpen: 'Credentials',
      setupSave: 'Save and start',
      setupSaving: 'Saving…',
      setupCancel: 'Cancel',
      setupConfigured: 'Configured',
      setupConfiguredExternal: 'Configured via env/config',
      setupKeepExternalPlaceholder: 'Provided by env/config (leave blank to keep)',
      setupNotConfigured: 'Disabled',
      setupKeepPlaceholder: 'Configured (leave blank to keep)',
      setupOptional: 'Leave blank to keep disabled',
      setupClear: 'Clear this platform',
      setupClearHint: 'Checking this and saving deletes the saved credentials for this platform',
      setupBaseUrl: 'Base URL',
      setupApiKey: 'API key',
      setupToken: 'Personal access token',
      setupAccessKey: 'Access key',
      setupSecretKey: 'Secret key',
      setupAuthUrl: 'Auth URL',
      setupUsername: 'Username',
      setupPassword: 'Password',
      setupProjectName: 'Project name',
      setupStorageNote: 'Credentials are stored in the DSH credential store (scope=office-info-tools), never in the plugin directory, config, or browser localStorage, and are not echoed in the UI or logs.',
      setupNoStore: 'This profile has no DSH credential store, so credentials cannot be saved; enable the credentials service and retry.',
      setupSaved: 'Sign-in details saved; loading dashboard…',
      setupClearAllHint: 'Initial setup needs at least one platform; clearing all saved records returns the dashboard to the uninitialized state.',
      updateCheck: 'Check for updates',
      updateChecking: 'Checking for updates…',
      updateCheckingShort: 'Checking…',
      updateApply: 'Update now',
      updateApplying: 'Updating, please wait…',
      updateApplyingShort: 'Updating…',
      updateApplyHint: 'Updating reinstalls the plugin through DSH, so the dashboard may be briefly unavailable; the page reloads when it finishes.',
      updateAvailable: 'Update available: v{version} (current v{current})',
      updateUpToDate: 'You are on the latest version (v{version})',
      updateNotes: 'Release notes',
      updateApplied: 'Update complete; switching to v{version}…',
      updateRestartRequired: 'Update complete; restart DSH to apply it.',
      updateFailed: 'Online update failed',
      updateApplyFailed: 'The update did not succeed; the previous version was kept or restored.',
      updateVerifyFailed: 'The update request returned, but the new version could not be confirmed; reload the page and retry.',
      updateDismiss: 'Dismiss',
      updateRetry: 'Retry',
      updateReload: 'Reload page',
      updateReleasePage: 'Release page',
      updateReasonManagerUnavailable: 'This profile does not provide the DSH pluginManager service, so in-plugin online updates are unavailable.',
      updateReasonNotInstalled: 'This plugin was not found in the current profile, so it cannot update itself online.',
      updateReasonNotUpdatable: 'This copy was not installed from GitHub at a pinned commit. Install it from GitHub as described in the README to enable in-plugin updates.',
    };

    const DICTS = { zh: ZH, en: EN };

    function dictOf(ctx) {
      try {
        const id = String(ctx?.locale?.getLocale?.()?.id ?? 'zh').toLowerCase();
        return id.startsWith('en') ? EN : ZH;
      } catch {
        return ZH;
      }
    }

    function formatTime(raw) {
      if (!raw) return '';
      const s = String(raw);
      // Keep it compact: YYYY-MM-DD HH:mm
      const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
      if (m) return m[1] + ' ' + m[2];
      return s.slice(0, 16);
    }

    /** 工时数字紧凑展示：12 → "12"，1.5 → "1.5"，0.25 → "0.25"。 */
    function formatHours(value) {
      const n = Number(value);
      if (!Number.isFinite(n)) return '0';
      return n.toFixed(2).replace(/\.?0+$/, '');
    }

    /** 本地日期 YYYY-MM-DD，用于标记“今天”（与 Host 的本地周范围保持一致）。 */
    function localDateString(date = new Date()) {
      const pad = (n) => String(n).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }

    function routeUrl(path) {
      const clean = String(path).replace(/^\/+/, '');
      try {
        const base = new URL(document.baseURI);
        base.search = '';
        base.hash = '';
        if (!base.pathname.endsWith('/')) base.pathname += '/';
        return new URL(clean, base.href).href;
      } catch {
        return '/' + clean;
      }
    }

    async function callHost(platform, args) {
      const response = await fetch(routeUrl(API + '/' + platform), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ args: args || {} }),
      });
      let body;
      try { body = await response.json(); } catch { throw new Error('HTTP ' + response.status); }
      if (!response.ok || !body || body.ok !== true) {
        const msg = body?.error?.message || body?.message || ('HTTP ' + response.status);
        throw new Error(msg);
      }
      return body.value;
    }

    /**
     * 解析工时输入（1.5 / 1:30 / 2h / 1.5小时）；返回 { hours } 或 { error }。
     */
    function parseHoursClient(raw) {
      let text = String(raw ?? '').trim().replace(/(小时|h)$/i, '').trim();
      if (text === '') return { error: true };
      let hours;
      if (text.includes(':')) {
        const parts = text.split(':');
        if (parts.length !== 2) return { error: true };
        const h = Number(parts[0].trim());
        const m = Number(parts[1].trim());
        if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0 || m >= 60) return { error: true };
        hours = h + m / 60;
      } else {
        hours = Number(text);
        if (!Number.isFinite(hours)) return { error: true };
      }
      if (hours <= 0 || hours > 1000) return { error: true };
      return { hours: Math.round(hours * 100) / 100 };
    }

    const writeInputStyle = {
      border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 6, padding: '5px 8px',
      background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)',
      fontSize: 12, width: '100%', boxSizing: 'border-box', fontFamily: 'inherit',
    };
    const writeTextareaStyle = {
      ...writeInputStyle, minHeight: 92, resize: 'vertical', lineHeight: 1.55,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    };
    const writeLabelStyle = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--dsw-alias-label-secondary)', minWidth: 0 };
    const writeRowStyle = { display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-start' };
    const writeColStyle = { display: 'flex', flexDirection: 'column', gap: 10, flex: '1 1 150px', minWidth: 140 };

    function Field({ label, required, hint, children }) {
      return h('label', { style: writeLabelStyle },
        h('span', { style: { fontWeight: 500 } },
          label,
          required ? h('span', { style: { color: 'var(--dsw-alias-state-error-primary)', marginLeft: 2 } }, '*') : null,
        ),
        children,
        hint ? h('span', { style: { fontSize: 10, lineHeight: 1.4, color: 'var(--dsw-alias-label-secondary)' } }, hint) : null,
      );
    }

    function Modal({ t, title, onClose, children, footer, width = 560 }) {
      useEffect(() => {
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined;
        const onKey = (event) => {
          if (event.key === 'Escape') onClose?.();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [onClose]);
      return h('div', {
        role: 'presentation',
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose?.(); },
        style: {
          position: 'fixed', inset: 0, zIndex: 2147483000, background: 'rgba(15, 23, 42, 0.46)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14,
        },
      },
        h('div', {
          role: 'dialog', 'aria-modal': 'true', 'aria-label': title,
          onMouseDown: (event) => event.stopPropagation(),
          style: {
            width: 'min(94vw, ' + width + 'px)', maxHeight: '90vh', overflow: 'auto',
            background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
            border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 12,
            boxShadow: '0 18px 50px rgba(15, 23, 42, 0.32)', padding: 14,
            display: 'flex', flexDirection: 'column', gap: 10,
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
            h('div', { style: { fontSize: 14, fontWeight: 600, lineHeight: 1.4 } }, title),
            h('button', {
              type: 'button', onClick: onClose, 'aria-label': t('modalCloseAria'),
              style: {
                border: '1px solid var(--dsw-alias-border-l1)', background: 'transparent', color: 'var(--dsw-alias-label-secondary)',
                borderRadius: 8, width: 26, height: 26, cursor: 'pointer', fontSize: 16, lineHeight: '20px', padding: 0,
              },
            }, '×'),
          ),
          children,
          footer ? h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap', paddingTop: 2 } }, footer) : null,
        ),
      );
    }

    /** 通过 Host 原始上传路由把文件发到 Redmine，返回 {token, filename, content_type}。 */
    async function uploadRedmineAttachment(instance, file) {
      const params = new URLSearchParams({ filename: file?.name || 'attachment' });
      if (instance) params.set('instance', instance);
      const response = await fetch(routeUrl(API + '/redmine-upload?' + params.toString()), {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: file,
      });
      let body;
      try { body = await response.json(); } catch { throw new Error('HTTP ' + response.status); }
      if (!response.ok || !body || body.ok !== true) {
        throw new Error(body?.error?.message || body?.message || ('HTTP ' + response.status));
      }
      const upload = body.value?.meta?.upload ?? body.value?.items?.[0];
      if (!upload?.token) throw new Error('服务器未返回上传 token');
      return upload;
    }

    let redmineInstancesCache = { at: 0, data: null };
    async function loadRedmineInstances() {
      if (redmineInstancesCache.data && Date.now() - redmineInstancesCache.at < 5 * 60 * 1000) return redmineInstancesCache.data;
      const result = await callHost('redmine', { action: 'instances' });
      const items = (Array.isArray(result?.items) ? result.items : []).filter((item) => item.configured !== false);
      redmineInstancesCache = { at: Date.now(), data: items };
      return items;
    }

    /** 加载某实例的全局写选项（项目/活动等）；用于工时与关联表单。 */
    async function loadWriteOptions(instance, projectId) {
      const args = { action: 'write_options' };
      if (instance) args.instance = instance;
      if (projectId !== undefined && projectId !== null && String(projectId) !== '') args.project_id = String(projectId);
      return callHost('redmine', args);
    }

    const SETTINGS_KEY = 'qhhnki-hwdl-cbedjrvpr.m15.settings';
    const SEEN_KEY = 'tdqtsi-cuxa-sqzfjmdfa.ftcs.y7.seen';
    const EVENTS_KEY = 'wqjfxv-bpze-msrffqudv.druo.h7.ekkk';
    const INTERVALS = [1, 5, 10, 15];

    function readStorage(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        return JSON.parse(raw);
      } catch {
        return fallback;
      }
    }

    function writeStorage(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        /* storage unavailable: keep in memory only */
      }
    }

    function normalizeSettings(raw) {
      const value = raw && typeof raw === 'object' ? raw : {};
      const interval = INTERVALS.includes(Number(value.intervalMin)) ? Number(value.intervalMin) : 5;
      return {
        autoRefresh: value.autoRefresh === true,
        intervalMin: interval,
        desktopNotify: value.desktopNotify === true,
      };
    }

    function freshSeen() {
      return { version: 1, seeded: false, seededGitlab: false, seededRedmine: false, gitlabSeededAt: 0, redmineSeededAt: 0, mrs: {}, todos: {}, issues: {} };
    }

    function loadSeen() {
      const raw = readStorage(SEEN_KEY, null);
      if (!raw || raw.version !== 1) return freshSeen();
      const seeded = raw.seeded === true;
      return {
        version: 1,
        seeded,
        seededGitlab: raw.seededGitlab === true || seeded,
        seededRedmine: raw.seededRedmine === true || seeded,
        gitlabSeededAt: Number(raw.gitlabSeededAt) || 0,
        redmineSeededAt: Number(raw.redmineSeededAt) || 0,
        mrs: raw.mrs && typeof raw.mrs === 'object' ? raw.mrs : {},
        todos: raw.todos && typeof raw.todos === 'object' ? raw.todos : {},
        issues: raw.issues && typeof raw.issues === 'object' ? raw.issues : {},
      };
    }

    function pruneMap(map, max) {
      const keys = Object.keys(map);
      if (keys.length <= max) return map;
      const out = {};
      for (const key of keys.slice(keys.length - max)) out[key] = map[key];
      return out;
    }

    function notificationPermission() {
      try {
        return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
      } catch {
        return 'unsupported';
      }
    }

    function translateWith(dict, key, params) {
      let text = dict?.[key] ?? ZH[key] ?? key;
      if (params) {
        for (const [name, value] of Object.entries(params)) text = text.replace('{' + name + '}', String(value));
      }
      return text;
    }

    function formatEvent(event, t) {
      if (!event) return '';
      if (event.kind === 'mr_new') {
        return t('mrNew', { ref: event.ref || '', project: event.project || '', title: event.title || '' });
      }
      if (event.kind === 'mr_update') {
        const bits = [];
        if (Number.isInteger(event.notes) && Number.isInteger(event.prevNotes) && event.notes > event.prevNotes) {
          bits.push(t('notesChange', { prev: event.prevNotes, now: event.notes }));
        }
        if (Number.isInteger(event.unresolved) && Number.isInteger(event.prevUnresolved) && event.unresolved > event.prevUnresolved) {
          bits.push(t('unresolvedChange', { prev: event.prevUnresolved, now: event.unresolved }));
        }
        return t('mrUpdated', {
          ref: event.ref || '',
          project: event.project || '',
          title: event.title || '',
          detail: bits.length ? '（' + bits.join('，') + '）' : '',
        });
      }
      if (event.kind === 'todo_new') {
        return t('todoNew', {
          label: event.label || '', project: event.project || '', target: event.target || '', title: event.title || '',
        });
      }
      if (event.kind === 'issue_new') {
        return t('issueNew', { id: event.issueId, subject: event.subject || '' });
      }
      if (event.kind === 'issue_update') {
        let detail = '';
        if (Number.isInteger(event.prevNotes) && Number.isInteger(event.notes) && event.notes > event.prevNotes) {
          detail = '（' + t('notesChange', { prev: event.prevNotes, now: event.notes }) + '）';
        } else if (Number.isInteger(event.newNotes) && event.newNotes > 0) {
          detail = '（' + t('newNotesCount', { n: event.newNotes }) + '）';
        }
        return t('issueUpdated', { id: event.issueId, subject: event.subject || '', detail });
      }
      return event.text || '';
    }

    /**
     * Diff the latest overview against the persisted baseline. First successful
     * poll only seeds the baseline; later polls emit events for new MRs, new
     * to-dos, new Redmine issues, and discussions that gained notes.
     */
    function computeEvents(seen, data) {
      const events = [];

      if (data?.gitlab?.ok === true) {
        const gitlabSeeded = seen.seededGitlab === true || seen.seeded === true;
        const gitlabSeededAt = Number(seen.gitlabSeededAt) || 0;
        const complete = !data.gitlab.todosError;
        const nextMrs = {};
        for (const item of Array.isArray(data.gitlab.mergeRequests) ? data.gitlab.mergeRequests : []) {
          const key = `${item.project_id ?? item.project ?? ''}:${item.iid ?? item.ref ?? ''}`;
          const previous = seen.mrs?.[key];
          const notesNumber = item.user_notes_count == null ? NaN : Number(item.user_notes_count);
          const unresolvedNumber = item.unresolved_discussions == null ? NaN : Number(item.unresolved_discussions);
          const current = {
            updated_at: item.updated_at ?? '',
            user_notes_count: Number.isFinite(notesNumber) ? notesNumber : (previous?.user_notes_count ?? 0),
            unresolved: Number.isFinite(unresolvedNumber) ? unresolvedNumber : (previous?.unresolved ?? 0),
            title: item.title ?? '',
            ref: item.ref ?? ('!' + (item.iid ?? '?')),
            project: item.project ?? '',
            url: item.web_url ?? '',
          };
          nextMrs[key] = current;
          if (gitlabSeeded) {
            if (!previous) {
              // Unseen old MRs are silently seeded (history is preserved below, so
              // this only happens for an item that has never been in the list);
              // claim "new" only when it was created after the baseline was taken.
              const created = Date.parse(item.created_at ?? '') || 0;
              if (gitlabSeededAt > 0 && created >= gitlabSeededAt) {
                events.push({ id: `mr-new:${key}:${current.updated_at}`, kind: 'mr_new', ref: current.ref, project: current.project, title: current.title, url: current.url });
              }
            } else {
              const notesUp = current.user_notes_count > previous.user_notes_count;
              const unresolvedUp = current.unresolved > previous.unresolved;
              if (notesUp || unresolvedUp) {
                events.push({
                  id: `mr-update:${key}:${current.updated_at}:${current.user_notes_count}:${current.unresolved}`,
                  kind: 'mr_update', ref: current.ref, project: current.project, title: current.title,
                  prevNotes: previous.user_notes_count, notes: current.user_notes_count,
                  prevUnresolved: previous.unresolved, unresolved: current.unresolved,
                  url: current.url,
                });
              }
            }
          }
        }
        // Keep history (not just the current top-10) so an item dropping out and
        // re-entering the list is still compared against its last known state.
        seen.mrs = pruneMap({ ...(seen.mrs || {}), ...nextMrs }, 300);

        const todoList = data.gitlab.todosError ? null : (Array.isArray(data.gitlab.todos) ? data.gitlab.todos : []);
        const nextTodos = {};
        for (const todo of todoList ?? []) {
          const key = String(todo.id);
          nextTodos[key] = { created_at: todo.created_at ?? '' };
          if (gitlabSeeded && !seen.todos?.[key]) {
            const created = Date.parse(todo.created_at ?? '') || 0;
            if (gitlabSeededAt > 0 && created >= gitlabSeededAt) {
              const target = todo.target_type === 'MergeRequest'
                ? `!${todo.target_iid ?? '?'}`
                : (todo.target_type === 'Issue' ? `#${todo.target_iid ?? '?'}` : '');
              events.push({
                id: `todo-new:${key}`, kind: 'todo_new',
                label: todo.action_label ?? todo.action ?? '',
                project: todo.project ?? '', target, title: todo.target_title ?? '',
                url: todo.target_url ?? '',
              });
            }
          }
        }
        if (todoList !== null) seen.todos = pruneMap({ ...(seen.todos || {}), ...nextTodos }, 300);

        // A partial first poll must not mark this platform as seeded: otherwise the
        // next successful poll would report every pre-existing item as new.
        if (complete) {
          seen.seededGitlab = true;
          if (gitlabSeededAt === 0) seen.gitlabSeededAt = Date.now();
        }
      }

      if (data?.redmine?.ok === true) {
        const redmineSeeded = seen.seededRedmine === true || seen.seeded === true;
        const redmineSeededAt = Number(seen.redmineSeededAt) || 0;
        const complete = !data.redmine.issuesError && !data.redmine.updatesError;
        const baseByName = new Map();
        for (const inst of Array.isArray(data.redmine.instances) ? data.redmine.instances : []) {
          if (inst && typeof inst.name === 'string') baseByName.set(inst.name, inst.baseUrl ?? '');
        }
        const map = new Map();
        for (const item of Array.isArray(data.redmine.issues) ? data.redmine.issues : []) {
          if (item && item.id !== undefined) map.set(`${item.instance ?? 'default'}\u0000${item.id}`, item);
        }
        for (const item of Array.isArray(data.redmine.updates) ? data.redmine.updates : []) {
          if (item && item.id !== undefined) {
            const key = `${item.instance ?? 'default'}\u0000${item.id}`;
            const existing = map.get(key);
            const existingHasNotes = existing?.discussion && Number.isInteger(existing.discussion.notes_count);
            const candidateHasNotes = item.discussion && Number.isInteger(item.discussion.notes_count);
            if (existing === undefined || (!existingHasNotes && candidateHasNotes)) map.set(key, item);
          }
        }
        const nextIssues = {};
        for (const [key, item] of map.entries()) {
          const discussion = item.discussion && typeof item.discussion === 'object' ? item.discussion : {};
          const previous = seen.issues?.[key];
          const notesCount = Number.isInteger(discussion.notes_count)
            ? discussion.notes_count
            : (Number.isInteger(previous?.notes_count) ? previous.notes_count : null);
          const instance = item.instance ?? 'default';
          const baseUrl = baseByName.get(instance) ?? '';
          const url = baseUrl !== '' ? baseUrl.replace(/\/+$/, '') + '/issues/' + item.id : '';
          const current = {
            updated_on: item.updated_on ?? '',
            notes_count: notesCount,
            new_notes_count: Number(discussion.new_notes_count ?? 0),
            subject: item.subject ?? '',
            url,
          };
          nextIssues[key] = current;
          if (redmineSeeded) {
            if (!previous) {
              // New issue only when created after the baseline; an old issue
              // entering the top-10 is silent unless it carries fresh notes.
              const created = Date.parse(item.created_on ?? '') || 0;
              const isNew = redmineSeededAt > 0 && created >= redmineSeededAt;
              if (isNew) {
                events.push({ id: `issue-new:${key}:${current.updated_on}`, kind: 'issue_new', issueId: item.id, instance, subject: current.subject, url });
              } else if (current.new_notes_count > 0) {
                events.push({
                  id: `issue-update:${key}:${current.updated_on}:${notesCount ?? ''}`,
                  kind: 'issue_update', issueId: item.id, instance, subject: current.subject,
                  prevNotes: null, notes: notesCount, newNotes: current.new_notes_count, url,
                });
              }
            } else {
              const notesAvailable = notesCount !== null && previous.notes_count !== null && previous.notes_count !== undefined;
              const notesUp = notesAvailable && notesCount > previous.notes_count;
              const updatedChanged = current.updated_on !== '' && previous.updated_on !== '' && current.updated_on !== previous.updated_on;
              const freshNotes = current.new_notes_count > 0;
              // Only claim a discussion update when the note count grew, or when
              // the previous count is unknown but the issue has fresh notes.
              if (notesUp || (!notesAvailable && updatedChanged && freshNotes)) {
                events.push({
                  id: `issue-update:${key}:${current.updated_on}:${notesCount ?? ''}`,
                  kind: 'issue_update', issueId: item.id, instance, subject: current.subject,
                  prevNotes: previous.notes_count ?? null, notes: notesCount,
                  newNotes: current.new_notes_count, url,
                });
              }
            }
          }
        }
        seen.issues = pruneMap({ ...(seen.issues || {}), ...nextIssues }, 500);
        if (complete) {
          seen.seededRedmine = true;
          if (redmineSeededAt === 0) seen.redmineSeededAt = Date.now();
        }
      }

      if (seen.seededGitlab === true && seen.seededRedmine === true) seen.seeded = true;

      const ids = new Set();
      const out = [];
      for (const event of events) {
        if (ids.has(event.id)) continue;
        ids.add(event.id);
        out.push(event);
      }
      return out;
    }

    function createWorkbench() {
      let ctxRef = null;
      let settings = normalizeSettings(readStorage(SETTINGS_KEY, null));
      const seen = loadSeen();
      let timer = null;
      let inFlight = null;

      const storedEvents = readStorage(EVENTS_KEY, []);
      let state = {
        data: null,
        loading: false,
        refreshing: false,
        error: null,
        lastFetchedAt: null,
        pendingTodos: null,
        newEvents: Array.isArray(storedEvents) ? storedEvents.filter((event) => event && typeof event.id === 'string').slice(0, 30) : [],
        settings,
        notifyPermission: notificationPermission(),
        nextRefreshAt: null,
        tick: 0,
      };

      const listeners = new Set();

      function emit(patch) {
        state = { ...state, ...patch };
        for (const fn of [...listeners]) {
          try { fn(state); } catch { /* listener failure must not break polling */ }
        }
      }

      function subscribe(fn) {
        listeners.add(fn);
        try { fn(state); } catch { /* ignore */ }
        return () => { listeners.delete(fn); };
      }

      function getState() { return state; }

      function mergeEvents(existing, fresh) {
        const byId = new Map();
        for (const event of fresh) byId.set(event.id, event);
        for (const event of existing) if (!byId.has(event.id)) byId.set(event.id, event);
        return [...byId.values()].slice(0, 30);
      }

      function notify(events) {
        if (settings.desktopNotify !== true) return;
        if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
        try {
          const t = (key, params) => translateWith(dictOf(ctxRef), key, params);
          const body = events.slice(0, 4).map((event) => formatEvent(event, t)).join('\n')
            + (events.length > 4 ? '\n' + t('notifyMore', { n: events.length }) : '');
          const note = new Notification(t('notifyTitle'), {
            body, tag: 'office-info-workbench', renotify: true,
          });
          note.onclick = () => {
            try {
              if (typeof window !== 'undefined' && typeof window.focus === 'function') window.focus();
              if (ctxRef) openOfficeTab(ctxRef);
              note.close();
            } catch { /* best effort */ }
          };
        } catch {
          /* Notification constructor can throw in unsupported contexts */
        }
      }

      function startTimer() {
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
        if (settings.autoRefresh === true) {
          const ms = Math.max(1, settings.intervalMin) * 60000;
          timer = setInterval(() => {
            emit({ nextRefreshAt: Date.now() + ms });
            poll('timer').catch(() => {});
          }, ms);
          if (timer && typeof timer === 'object' && typeof timer.unref === 'function') timer.unref();
          emit({ nextRefreshAt: Date.now() + ms });
        } else {
          emit({ nextRefreshAt: null });
        }
      }

      async function poll(reason) {
        if (inFlight) return inFlight;
        inFlight = (async () => {
          emit({ loading: state.data === null, refreshing: state.data !== null, error: null });
          try {
            const data = await callHost('overview', { since: '7d', instance: 'all' });
            const events = computeEvents(seen, data);
            writeStorage(SEEN_KEY, seen);
            const partialErrors = [];
            if (data?.gitlab?.ok === false) partialErrors.push('GitLab: ' + (data.gitlab.error || '未知错误'));
            if (data?.gitlab?.todosError) partialErrors.push('GitLab 待办: ' + data.gitlab.todosError);
            if (data?.redmine?.ok === false) partialErrors.push('Redmine: ' + (data.redmine.error || '未知错误'));
            if (data?.redmine?.issuesError) partialErrors.push('Redmine 问题: ' + data.redmine.issuesError);
            if (data?.redmine?.updatesError) partialErrors.push('Redmine 更新: ' + data.redmine.updatesError);
            if (data?.gitlab?.ok !== true && data?.redmine?.ok !== true) {
              throw new Error(partialErrors.join('；') || '加载失败');
            }
            const merged = events.length > 0 ? mergeEvents(state.newEvents, events) : state.newEvents;
            if (events.length > 0) writeStorage(EVENTS_KEY, merged);
            const pending = Number.isInteger(data?.gitlab?.counts?.todos_pending)
              ? data.gitlab.counts.todos_pending
              : state.pendingTodos;
            emit({
              data,
              loading: false,
              refreshing: false,
              error: partialErrors.length > 0 ? partialErrors.join('；') : null,
              lastFetchedAt: data?.fetchedAt ?? new Date().toISOString(),
              pendingTodos: pending,
              newEvents: merged,
              notifyPermission: notificationPermission(),
              tick: state.tick + 1,
            });
            if (events.length > 0) notify(events);
            return data;
          } catch (error) {
            emit({
              loading: false,
              refreshing: false,
              error: error?.message || String(error),
              tick: state.tick + 1,
            });
            throw error;
          } finally {
            inFlight = null;
          }
        })();
        return inFlight;
      }

      async function requestNotifyPermission() {
        if (typeof Notification === 'undefined') {
          emit({ notifyPermission: 'unsupported' });
          return false;
        }
        if (Notification.permission === 'granted') {
          emit({ notifyPermission: 'granted' });
          return true;
        }
        if (Notification.permission === 'denied') {
          emit({ notifyPermission: 'denied' });
          return false;
        }
        try {
          const result = await Notification.requestPermission();
          emit({ notifyPermission: result });
          return result === 'granted';
        } catch {
          emit({ notifyPermission: 'denied' });
          return false;
        }
      }

      function updateSettings(patch) {
        const mergedPatch = { ...patch };
        if (mergedPatch.autoRefresh === false) mergedPatch.desktopNotify = false;
        const next = normalizeSettings({ ...settings, ...mergedPatch });
        settings = next;
        writeStorage(SETTINGS_KEY, settings);
        emit({ settings, notifyPermission: notificationPermission() });
        if (patch.autoRefresh !== undefined || patch.intervalMin !== undefined) {
          startTimer();
          if (next.autoRefresh === true && patch.autoRefresh === true) poll('enable').catch(() => {});
        }
      }

      async function setDesktopNotify(enabled) {
        if (!enabled) {
          updateSettings({ desktopNotify: false });
          return;
        }
        if (settings.autoRefresh !== true) {
          updateSettings({ desktopNotify: false });
          return;
        }
        const granted = await requestNotifyPermission();
        updateSettings({ desktopNotify: granted });
      }

      function clearEvents() {
        writeStorage(EVENTS_KEY, []);
        emit({ newEvents: [] });
      }

      function refreshNow() {
        return poll('manual');
      }

      function attach(ctx) {
        ctxRef = ctx;
        const permission = notificationPermission();
        if (settings.desktopNotify === true && (permission !== 'granted' || settings.autoRefresh !== true)) {
          settings = { ...settings, desktopNotify: false };
          writeStorage(SETTINGS_KEY, settings);
        }
        state = { ...state, settings, notifyPermission: permission };
        startTimer();
        if (settings.autoRefresh === true) poll('start').catch(() => {});
        return () => {
          if (timer) {
            clearInterval(timer);
            timer = null;
          }
          ctxRef = null;
        };
      }

      return { subscribe, getState, updateSettings, setDesktopNotify, clearEvents, refreshNow, attach };
    }

    const workbench = createWorkbench();

    function useWorkbench() {
      const [state, setState] = useState(() => workbench.getState());
      useEffect(() => workbench.subscribe(setState), []);
      return state;
    }

    function Toggle({ checked, onChange, label, disabled, title }) {
      const [hover, setHover] = useState(false);
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked ? 'true' : 'false',
        'aria-label': label,
        title: title || label,
        disabled: disabled === true,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        onClick: () => { if (disabled !== true) onChange(!checked); },
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 6, padding: 0, border: 'none',
          background: 'transparent', cursor: disabled === true ? 'default' : 'pointer',
          color: 'var(--dsw-alias-label-primary)', fontSize: 12, opacity: disabled === true ? 0.55 : 1,
        },
      },
        h('span', {
          style: {
            width: 28, height: 16, borderRadius: 999, position: 'relative', display: 'inline-block',
            background: checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l2)',
            boxShadow: hover && disabled !== true ? '0 0 0 2px var(--dsw-alias-border-l1)' : 'none',
          },
        }, h('span', {
          style: {
            position: 'absolute', top: 2, left: checked ? 14 : 2, width: 12, height: 12,
            borderRadius: '50%', background: 'var(--dsw-alias-bg-base)',
          },
        })),
        h('span', null, label),
      );
    }

    function useLocale(ctx) {
      const locale = ctx?.locale;
      const [snap, setSnap] = useState(() => (locale?.getLocale ? locale.getLocale() : { id: 'zh' }));
      useEffect(() => {
        if (typeof locale?.subscribe !== 'function') return undefined;
        return locale.subscribe(() => {
          try { if (locale?.getLocale) setSnap(locale.getLocale()); } catch {}
        });
      }, [locale]);
      const lang = String(snap?.id ?? 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh';
      const dict = DICTS[lang] || ZH;
      const t = useCallback((key, params) => {
        let text = dict[key] ?? ZH[key] ?? key;
        if (params) for (const [k, v] of Object.entries(params)) text = text.replace('{' + k + '}', String(v));
        return text;
      }, [dict]);
      return { t, lang };
    }

    function Icon({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        'aria-hidden': true,
      },
        h('rect', { x: 3, y: 3, width: 8, height: 8, rx: 1.8 }),
        h('rect', { x: 13, y: 3, width: 8, height: 8, rx: 1.8 }),
        h('rect', { x: 3, y: 13, width: 8, height: 8, rx: 1.8 }),
        h('path', { d: 'M17 13v8M13 17h8' }),
      );
    }

    function toneColor(tone) {
      if (tone === 'ok' || tone === 'success') return 'var(--dsw-alias-state-success-primary)';
      if (tone === 'warn') return 'var(--dsw-alias-state-warn-primary)';
      if (tone === 'err' || tone === 'error' || tone === 'danger') return 'var(--dsw-alias-state-error-primary)';
      return 'var(--dsw-alias-label-secondary)';
    }

    function Badge({ text, tone, title }) {
      if (!text) return null;
      return h('span', {
        title: title || text,
        style: {
          display: 'inline-flex', alignItems: 'center', padding: '0 6px', minHeight: 18,
          borderRadius: 999, fontSize: 11, lineHeight: '18px', whiteSpace: 'nowrap',
          border: '1px solid var(--dsw-alias-border-l1)', color: toneColor(tone),
          background: 'transparent',
        },
      }, text);
    }

    function PillButton({ active, onClick, children, title }) {
      return h('button', {
        type: 'button', title: title, onClick,
        'aria-pressed': active ? 'true' : 'false',
        style: {
          border: '1px solid ' + (active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)'),
          background: active ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          color: active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
          borderRadius: 999, padding: '2px 10px', fontSize: 12, cursor: 'pointer', lineHeight: '18px',
        },
      }, children);
    }

    function SmallButton({ onClick, children, disabled, title }) {
      const [hover, setHover] = useState(false);
      return h('button', {
        type: 'button', title, disabled, onClick,
        onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false),
        style: {
          border: '1px solid var(--dsw-alias-border-l1)',
          background: hover && !disabled ? 'var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2))' : 'transparent',
          color: disabled ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-label-primary)',
          borderRadius: 8, padding: '4px 10px', fontSize: 12, cursor: disabled ? 'default' : 'pointer',
          opacity: disabled ? 0.6 : 1,
        },
      }, children);
    }

    function Section({ title, extra, children }) {
      return h('section', {
        style: {
          border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 12,
          background: 'var(--dsw-alias-bg-layer-1)', padding: 12, display: 'flex', flexDirection: 'column', gap: 10,
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
          h('div', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, title),
          extra || null,
        ),
        children,
      );
    }

    function Stat({ label, value, tone }) {
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 56 } },
        h('div', { style: { fontSize: 18, fontWeight: 600, color: toneColor(tone) } }, String(value ?? '-')),
        h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, label),
      );
    }

    function Line({ children }) {
      return h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6 } }, children);
    }

    function Link({ href, children }) {
      if (!href) return h('span', null, children);
      return h('a', {
        href, target: '_blank', rel: 'noopener noreferrer',
        style: { color: 'var(--dsw-alias-brand-primary)', textDecoration: 'none' },
        onClick: (e) => e.stopPropagation(),
      }, children);
    }

    /** 站内链接按钮：替代 Redmine 外链，点击进入详情而不跳转。 */
    const inlineLinkButtonStyle = {
      border: 'none', background: 'transparent', padding: 0, margin: 0, font: 'inherit',
      color: 'var(--dsw-alias-brand-primary)', cursor: 'pointer', textAlign: 'left',
      lineHeight: 'inherit', textDecoration: 'none', wordBreak: 'break-word',
    };

    const WEEKDAY_KEYS = ['weekdayMon', 'weekdayTue', 'weekdayWed', 'weekdayThu', 'weekdayFri', 'weekdaySat', 'weekdaySun'];
    const WEEK_TIME_DETAILS_ID = 'office-week-time-day-details';
    let weekTimeCache = null;

    function weekdayLabelOf(t, weekday) {
      const numeric = Number(weekday);
      const index = Number.isFinite(numeric) ? Math.max(0, Math.min(6, Math.trunc(numeric) - 1)) : 0;
      return t(WEEKDAY_KEYS[index] || WEEKDAY_KEYS[0]);
    }

    /** weekly_time 工具结果 → 看板展示模型。 */
    function normalizeWeekTime(raw) {
      if (!raw || typeof raw !== 'object') return null;
      const meta = raw.meta && typeof raw.meta === 'object' ? raw.meta : {};
      return {
        range: meta.range && typeof meta.range === 'object' ? meta.range : {},
        total_hours: Number(meta.total_hours) || 0,
        days: Array.isArray(meta.days) ? meta.days : [],
        instances: Array.isArray(meta.instances) ? meta.instances : [],
        errors: Array.isArray(meta.errors) ? meta.errors : [],
        subjectErrors: Array.isArray(meta.subject_errors) ? meta.subject_errors : [],
        truncated: meta.truncated === true,
        items: Array.isArray(raw.items) ? raw.items : [],
        note: raw.note ?? null,
      };
    }

    function WeekTimeEntry({ entry, t, showInstance, onEdit, onDelete, onIssueOpen }) {
      const [confirming, setConfirming] = useState(false);
      const [deleting, setDeleting] = useState(false);
      const [deleteError, setDeleteError] = useState(null);
      const comments = entry.comments ? String(entry.comments) : '';
      const subject = entry.issue_subject ? String(entry.issue_subject) : '';
      const hasIssue = entry.issue_id !== undefined && entry.issue_id !== null;
      const doDelete = async () => {
        if (deleting) return;
        setDeleting(true);
        setDeleteError(null);
        try {
          await onDelete?.(entry);
        } catch (error) {
          setDeleting(false);
          setConfirming(false);
          setDeleteError(String(error?.message ?? error));
        }
      };
      return h('div', {
        style: {
          padding: '7px 0', borderBottom: '1px solid var(--dsw-alias-border-l1)',
          display: 'flex', flexDirection: 'column', gap: 3,
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 6, flexWrap: 'wrap' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: '1 1 auto', minWidth: 0 } },
            h('span', { style: { fontSize: 12, fontWeight: 600 } }, formatHours(entry.hours) + ' h'),
            entry.activity ? h(Badge, { text: entry.activity }) : null,
            showInstance && entry.instance ? h(Badge, { text: entry.instance }) : null,
            entry.project ? h('span', {
              style: {
                fontSize: 11, color: 'var(--dsw-alias-label-secondary)',
                overflowWrap: 'anywhere', minWidth: 0,
              },
            }, entry.project) : null,
          ),
          h('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap', flex: 'none' } },
            h(SmallButton, { onClick: () => onEdit?.(entry), disabled: deleting || confirming, title: t('edit') }, t('edit')),
            h(SmallButton, {
              onClick: () => { setConfirming(true); setDeleteError(null); },
              disabled: deleting || confirming,
              title: t('delete'),
            }, t('delete')),
          ),
        ),
        hasIssue || subject ? h('div', { style: { fontSize: 12, lineHeight: 1.5, wordBreak: 'break-word' } },
          hasIssue
            ? (onIssueOpen
              ? h('button', {
                type: 'button', onClick: () => onIssueOpen(entry), title: t('issueOpenDetail'),
                style: inlineLinkButtonStyle,
              }, '#' + entry.issue_id)
              : h(Link, { href: entry.issue_url }, '#' + entry.issue_id))
            : null,
          subject ? (hasIssue ? ' ' : '') + subject : null,
        ) : null,
        comments ? h('div', {
          style: {
            fontSize: 11, lineHeight: 1.55, color: 'var(--dsw-alias-label-secondary)',
            whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          },
        }, comments) : null,
        confirming ? h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
            fontSize: 11, color: 'var(--dsw-alias-state-error-primary)', paddingTop: 2,
          },
        },
          h('span', null, t('timeDeleteConfirm')),
          h(SmallButton, { onClick: doDelete, disabled: deleting }, deleting ? t('timeDeleteBusy') : t('confirm')),
          h(SmallButton, { onClick: () => setConfirming(false), disabled: deleting }, t('cancel')),
        ) : null,
        deleteError ? h('div', {
          style: { fontSize: 11, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' },
        }, deleteError) : null,
      );
    }

    function WeekTimeDayButton({ day, t, today, selected, onToggle }) {
      const [hover, setHover] = useState(false);
      const count = Number(day.count) || 0;
      const hours = Number(day.total_hours) || 0;
      const weekday = weekdayLabelOf(t, day.weekday);
      const summary = t('weekTimeDaySummary', { count, hours: formatHours(hours) });
      const ariaLabel = [day.date, weekday, today ? t('weekTimeToday') : null, summary, t('weekTimeHint')]
        .filter(Boolean).join(' · ');
      return h('button', {
        type: 'button',
        'aria-expanded': selected ? 'true' : 'false',
        'aria-controls': selected ? WEEK_TIME_DETAILS_ID : undefined,
        'aria-label': ariaLabel,
        title: day.date + (today ? ' · ' + t('weekTimeToday') : '') + ' · ' + summary,
        onClick: () => onToggle(day.date),
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        onFocus: () => setHover(true),
        onBlur: () => setHover(false),
        style: {
          border: '1px solid ' + (selected ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)'),
          background: selected || hover || today ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          color: selected ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-primary)',
          borderRadius: 8, padding: '5px 2px', cursor: 'pointer',
          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1,
          minWidth: 0,
        },
      },
        h('span', {
          style: {
            display: 'inline-flex', alignItems: 'center', gap: 3,
            fontSize: 11, lineHeight: '15px',
            color: selected ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
          },
        },
          weekday,
          today ? h('span', {
            'aria-hidden': true,
            style: {
              width: 4, height: 4, borderRadius: '50%', display: 'inline-block',
              background: 'var(--dsw-alias-brand-primary)',
            },
          }) : null,
        ),
        h('span', {
          style: {
            fontSize: 12, lineHeight: '18px', fontWeight: 600, whiteSpace: 'nowrap',
            color: count > 0 ? 'inherit' : 'var(--dsw-alias-label-secondary)',
          },
        }, count > 0 ? formatHours(hours) + 'h' : '–'),
      );
    }

    function TimeEntryEditor({ t, entry, onClose, onSaved }) {
      const editing = Boolean(entry);
      const [instances, setInstances] = useState([]);
      const [instancesError, setInstancesError] = useState(null);
      const [options, setOptions] = useState({ activities: [], projects: [] });
      const [optionsLoading, setOptionsLoading] = useState(true);
      const [optionsError, setOptionsError] = useState(null);
      const [form, setForm] = useState(() => ({
        instance: entry?.instance || '',
        issueText: entry?.issue_id ? String(entry.issue_id) : '',
        issueSubject: entry?.issue_subject || '',
        projectId: entry?.project_id !== undefined && entry?.project_id !== null ? String(entry.project_id) : '',
        hours: editing ? formatHours(entry.hours) : '',
        spentOn: entry?.spent_on || localDateString(),
        activityId: entry?.activity_id !== undefined && entry?.activity_id !== null ? String(entry.activity_id) : '',
        comments: entry?.comments || '',
      }));
      const [lookup, setLookup] = useState({
        busy: false, error: null, subject: entry?.issue_subject || '', project: entry?.project || '',
      });
      const [error, setError] = useState(null);
      const [saving, setSaving] = useState(false);
      const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

      useEffect(() => {
        let cancelled = false;
        loadRedmineInstances().then((items) => {
          if (cancelled) return;
          setInstances(items);
          setForm((prev) => {
            if (prev.instance || items.length === 0) return prev;
            const preferred = items.find((item) => item.default) || items[0];
            return { ...prev, instance: preferred.name };
          });
        }).catch((loadError) => {
          if (!cancelled) setInstancesError(String(loadError?.message ?? loadError));
        });
        return () => { cancelled = true; };
      }, []);

      useEffect(() => {
        if (!form.instance) return undefined;
        let cancelled = false;
        setOptionsLoading(true);
        setOptionsError(null);
        loadWriteOptions(form.instance).then((result) => {
          if (cancelled) return;
          const meta = result?.meta ?? {};
          const activities = Array.isArray(meta.activities) ? meta.activities : [];
          const projects = Array.isArray(meta.projects) ? meta.projects : [];
          setOptions({ activities, projects });
          setForm((prev) => ({
            ...prev,
            activityId: prev.activityId || (activities[0] ? String(activities[0].id) : ''),
          }));
          setOptionsLoading(false);
        }).catch((loadError) => {
          if (cancelled) return;
          setOptionsError(String(loadError?.message ?? loadError));
          setOptionsLoading(false);
        });
        return () => { cancelled = true; };
      }, [form.instance]);

      const lookupIssue = async () => {
        const text = form.issueText.trim().replace(/^#/, '');
        if (text === '') {
          setLookup({ busy: false, error: null, subject: '', project: '' });
          return;
        }
        if (!/^\d+$/.test(text)) {
          setLookup({ busy: false, error: t('issueLookupInvalid'), subject: '', project: '' });
          return;
        }
        setLookup((prev) => ({ ...prev, busy: true, error: null }));
        try {
          const result = await callHost('redmine', { action: 'issue', issue_id: Number(text), instance: form.instance });
          const item = result?.items?.[0];
          if (!item) throw new Error(t('issueLookupMissing', { id: text }));
          setForm((prev) => ({
            ...prev,
            issueText: text,
            projectId: item.project_id !== undefined && item.project_id !== null ? String(item.project_id) : prev.projectId,
          }));
          setLookup({ busy: false, error: null, subject: item.subject || '', project: item.project || '' });
        } catch (lookupError) {
          const message = String(lookupError?.message ?? lookupError);
          setLookup({
            busy: false,
            error: /HTTP 404|未找到/.test(message) ? t('issueLookupMissing', { id: text }) : message,
            subject: '', project: '',
          });
        }
      };

      const submit = async () => {
        if (saving) return;
        setError(null);
        if (!form.instance) { setError(t('noInstance')); return; }
        const issueText = form.issueText.trim().replace(/^#/, '');
        let issueId;
        if (issueText !== '') {
          if (!/^\d+$/.test(issueText)) { setError(t('issueLookupInvalid')); return; }
          if (lookup.error) { setError(lookup.error); return; }
          issueId = Number(issueText);
        } else if (!form.projectId) {
          setError(t('timeRequiredIssueOrProject')); return;
        }
        const parsed = parseHoursClient(form.hours);
        if (parsed.error) { setError(t('timeHoursInvalid')); return; }
        if (!form.activityId) { setError(t('fieldActivity') + ' ' + t('required')); return; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(form.spentOn)) { setError(t('timeDateInvalid')); return; }
        const args = {
          action: editing ? 'time_entry_update' : 'time_entry_create',
          instance: form.instance,
          hours: form.hours,
          activity_id: Number(form.activityId),
          spent_on: form.spentOn,
          comments: form.comments,
        };
        if (editing) args.time_entry_id = entry.id;
        if (issueId !== undefined) {
          args.issue_id = issueId;
        } else {
          args.project_id = Number(form.projectId);
          if (editing) args.issue_id = 0;
        }
        setSaving(true);
        try {
          const result = await callHost('redmine', args);
          onSaved?.(result, editing ? 'edit' : 'add');
        } catch (saveError) {
          setError(String(saveError?.message ?? saveError));
          setSaving(false);
        }
      };

      const issueLocked = form.issueText.trim() !== '';
      const title = editing ? t('timeEditTitle', { id: entry.id }) : t('timeAddTitle');
      const footer = h(React.Fragment, null,
        h(SmallButton, { onClick: onClose, disabled: saving }, t('cancel')),
        h(SmallButton, { onClick: submit, disabled: saving || optionsLoading }, saving ? t('saving') : (editing ? t('timeEditSubmit') : t('timeAddSubmit'))),
      );
      const instanceSelect = h('select', {
        style: { ...writeInputStyle, opacity: editing ? 0.65 : 1 }, value: form.instance, disabled: editing,
        onChange: (event) => {
          const nextInstance = event.target.value;
          setField('instance', nextInstance);
          setField('activityId', '');
          if (!editing) {
            // 跨实例的工单/项目 ID 不通用；切换实例时清空已带入的工单与项目，避免提交错实例的数据。
            setField('issueText', '');
            setField('projectId', '');
            setLookup({ busy: false, error: null, subject: '', project: '' });
          }
        },
      }, ...(instances.length > 0 ? instances : [{ name: form.instance || 'default', default: true }]).map((item) =>
        h('option', { key: item.name, value: item.name }, item.name + (item.default ? ' (默认)' : ''))));
      return h(Modal, { t, title, onClose: saving ? () => {} : onClose, footer },
        instancesError ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-state-error-primary)' } }, instancesError) : null,
        error ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' } }, error) : null,
        h('div', { style: writeRowStyle },
          (instances.length > 1 || !form.instance) ? h('div', { style: writeColStyle },
            h(Field, { label: t('instance'), required: true }, instanceSelect)) : null,
          h('div', { style: writeColStyle },
            h(Field, { label: t('fieldHours'), required: true, hint: '1.5 / 1:30 / 2h' },
              h('input', {
                type: 'text', value: form.hours, placeholder: '1.5 或 1:30', style: writeInputStyle,
                onChange: (event) => setField('hours', event.target.value),
              }))),
          h('div', { style: writeColStyle },
            h(Field, { label: t('fieldSpentOn'), required: true },
              h('input', {
                type: 'date', value: form.spentOn, style: writeInputStyle,
                onChange: (event) => setField('spentOn', event.target.value),
              }))),
        ),
        h('div', { style: writeRowStyle },
          h('div', { style: writeColStyle },
            h(Field, { label: t('fieldActivity'), required: true },
              optionsLoading
                ? h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, t('loading'))
                : (options.activities.length > 0
                  ? h('select', {
                    style: writeInputStyle, value: form.activityId,
                    onChange: (event) => setField('activityId', event.target.value),
                  }, h('option', { value: '' }, t('timeActivityPlaceholder')),
                  ...options.activities.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name)))
                  : h('input', {
                    type: 'number', value: form.activityId, placeholder: 'activity id', style: writeInputStyle,
                    onChange: (event) => setField('activityId', event.target.value),
                  })))),
          h('div', { style: writeColStyle },
            h(Field, { label: t('project'), required: !issueLocked, hint: issueLocked ? t('timeProjectPlaceholder') : undefined },
              h('select', {
                style: { ...writeInputStyle, opacity: issueLocked ? 0.6 : 1 }, value: form.projectId, disabled: issueLocked,
                onChange: (event) => setField('projectId', event.target.value),
              }, h('option', { value: '' }, '—'),
              ...options.projects.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name + ' (' + item.id + ')'))))),
        ),
        h('div', { style: writeLabelStyle },
          h('span', { style: { fontWeight: 500 } }, t('timeIssue')),
          h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
            h('input', {
              type: 'text', value: form.issueText, placeholder: t('issueLookupPlaceholder'), style: writeInputStyle,
              onChange: (event) => { setField('issueText', event.target.value); setLookup({ busy: false, error: null, subject: '', project: '' }); },
              onBlur: () => { if (form.issueText.trim() !== '' && !lookup.subject && !lookup.busy && !lookup.error) lookupIssue(); },
            }),
            h(SmallButton, { onClick: lookupIssue, disabled: lookup.busy }, lookup.busy ? t('issueLookupBusy') : t('issueLookup')),
          ),
          h('span', { style: { fontSize: 10, lineHeight: 1.4, color: 'var(--dsw-alias-label-secondary)' } },
            lookup.error ? lookup.error : (lookup.subject ? t('issueLookupDone', { id: form.issueText.replace(/^#/, ''), subject: lookup.subject }) : t('timeProjectPlaceholder'))),
        ),
        h(Field, { label: t('fieldComments') },
          h('textarea', {
            value: form.comments, style: writeTextareaStyle, rows: 3,
            onChange: (event) => setField('comments', event.target.value),
          })),
        optionsError ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' } },
          t('timeActivitiesLoadFailed') + '：' + optionsError) : null,
        h('div', { style: { fontSize: 10, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' } }, t('writeHint')),
      );
    }

    function WeekTimeSection({ t, weekly, error, busy, onRefresh, onAdd, onEdit, onDelete, onIssueOpen }) {
      const [selectedDate, setSelectedDate] = useState(null);
      const days = Array.isArray(weekly?.days) ? weekly.days : [];
      const items = Array.isArray(weekly?.items) ? weekly.items : [];
      const range = weekly?.range ?? {};
      const total = Number(weekly?.total_hours) || 0;
      const showInstances = Array.isArray(weekly?.instances) && weekly.instances.length > 1;
      const instanceErrors = Array.isArray(weekly?.errors) ? weekly.errors : [];
      const subjectErrors = Array.isArray(weekly?.subjectErrors) ? weekly.subjectErrors : [];
      const truncated = weekly?.truncated === true;
      const incomplete = weekly !== null && (instanceErrors.length > 0 || truncated);
      const byDate = new Map();
      for (const item of items) {
        if (!item?.spent_on) continue;
        if (!byDate.has(item.spent_on)) byDate.set(item.spent_on, []);
        byDate.get(item.spent_on).push(item);
      }
      const selectedEntries = selectedDate ? (byDate.get(selectedDate) ?? []) : [];
      const selectedDay = selectedDate ? (days.find((day) => day.date === selectedDate) ?? null) : null;
      const today = localDateString();

      // 周范围切换（例如跨周边界）时收起旧选中日，避免明细与合计错位。
      useEffect(() => { setSelectedDate(null); }, [range.from]);

      const headerExtra = h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
        weekly ? h(React.Fragment, null,
          h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } },
            incomplete ? t('weekTimeTotalPartial') : t('weekTimeTotal')),
          h('span', { style: { fontSize: 13, fontWeight: 600 } }, formatHours(total) + ' h'),
        ) : null,
        h(SmallButton, { onClick: onAdd, disabled: !weekly }, t('timeAddTitle')),
        h(SmallButton, { onClick: onRefresh, disabled: busy }, busy ? t('refreshing') : t('refresh')),
      );

      const statusNodes = [];
      if (!weekly && busy) {
        statusNodes.push(h(Line, { key: 'week-loading' }, t('loading')));
      } else if (!weekly && error) {
        statusNodes.push(h('div', {
          key: 'week-error',
          style: {
            display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
            fontSize: 11, lineHeight: 1.6, color: 'var(--dsw-alias-state-error-primary)',
            wordBreak: 'break-word',
          },
        },
          h('span', { title: error }, t('weekTimeError')),
          h(SmallButton, { onClick: onRefresh }, t('retry')),
          h('span', {
            style: {
              flexBasis: '100%', fontSize: 10, lineHeight: 1.5,
              color: 'var(--dsw-alias-label-secondary)', wordBreak: 'break-word',
            },
          }, String(error).slice(0, 240)),
        ));
      } else if (!weekly) {
        statusNodes.push(h(Line, { key: 'week-empty' }, t('weekTimeEmpty')));
      }
      if (weekly && error) {
        statusNodes.push(h('div', {
          key: 'week-stale',
          style: {
            display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
            fontSize: 11, lineHeight: 1.6, color: 'var(--dsw-alias-state-warn-primary)',
            wordBreak: 'break-word',
          },
        },
          h('span', { title: error }, t('weekTimeRefreshFailed')),
          h(SmallButton, { onClick: onRefresh }, t('retry')),
          h('span', {
            style: {
              flexBasis: '100%', fontSize: 10, lineHeight: 1.5,
              color: 'var(--dsw-alias-label-secondary)', wordBreak: 'break-word',
            },
          }, String(error).slice(0, 240)),
        ));
      }
      if (weekly && instanceErrors.length > 0) {
        statusNodes.push(h('div', {
          key: 'week-partial',
          style: {
            fontSize: 11, lineHeight: 1.6, color: 'var(--dsw-alias-state-warn-primary)',
            wordBreak: 'break-word',
          },
        }, t('weekTimePartial', { detail: instanceErrors.join('；') })));
      }
      if (weekly && subjectErrors.length > 0) {
        statusNodes.push(h('div', {
          key: 'week-subject-partial',
          style: {
            fontSize: 11, lineHeight: 1.6, color: 'var(--dsw-alias-state-warn-primary)',
            wordBreak: 'break-word',
          },
        }, t('weekTimeSubjectPartial', { detail: subjectErrors.join('；') })));
      }
      if (weekly && truncated) {
        statusNodes.push(h('div', {
          key: 'week-truncated',
          style: { fontSize: 11, lineHeight: 1.6, color: 'var(--dsw-alias-state-warn-primary)' },
        }, t('weekTimeTruncated')));
      }

      const grid = days.length > 0 ? h('div', {
        style: { display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 3 },
      }, ...days.map((day) => h(WeekTimeDayButton, {
        key: day.date,
        day,
        t,
        today: day.date === today,
        selected: selectedDate === day.date,
        onToggle: (date) => setSelectedDate((prev) => (prev === date ? null : date)),
      }))) : null;

      const details = selectedDay ? h('div', {
        id: WEEK_TIME_DETAILS_ID,
        'aria-live': 'polite',
        style: {
          borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: 8,
          display: 'flex', flexDirection: 'column',
        },
      },
        h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', paddingBottom: 2 } },
          selectedDay.date + ' · ' + weekdayLabelOf(t, selectedDay.weekday) + ' · '
          + t('weekTimeDaySummary', {
            count: selectedEntries.length,
            hours: formatHours(Number(selectedDay.total_hours) || 0),
          })),
        selectedEntries.length === 0
          ? h(Line, null, t('weekTimeNoEntries'))
          : selectedEntries.map((entry, index) => h(WeekTimeEntry, {
            key: [entry.instance || '', entry.id ?? 'x', entry.spent_on || '', index].join('-'),
            entry, t, showInstance: showInstances, onEdit, onDelete, onIssueOpen,
          })),
      ) : null;

      return h(Section, {
        title: h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
          t('weekTimeTitle'),
          h(Badge, { text: t('weekTimeEditableBadge') })),
        extra: headerExtra,
      },
        weekly ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } },
          t('weekTimeRange', { from: range.from || '-', to: range.to || '-' })) : null,
        weekly ? h('div', {
          style: {
            display: 'flex', flexWrap: 'wrap', gap: '2px 10px',
            fontSize: 11, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)',
          },
        }, h('span', null, t('weekTimeHint'))) : null,
        statusNodes.length > 0 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } }, ...statusNodes) : null,
        weekly ? grid : null,
        weekly && items.length === 0 && !selectedDay ? h(Line, null, t('weekTimeEmpty')) : null,
        details,
      );
    }

    function WeekTimePanel({ t, tick, instance = 'all', onNotice, onIssueOpen }) {
      const [state, setState] = useState(() => ({
        data: weekTimeCache,
        loading: weekTimeCache === null,
        error: null,
      }));
      const [refreshToken, setRefreshToken] = useState(0);
      const [editor, setEditor] = useState(null);

      useEffect(() => {
        let cancelled = false;
        setState((prev) => ({ ...prev, loading: true, error: null }));
        callHost('redmine', { action: 'weekly_time', instance })
          .then((raw) => {
            if (cancelled) return;
            const data = normalizeWeekTime(raw);
            weekTimeCache = data;
            setState({ data, loading: false, error: null });
          })
          .catch((error) => {
            if (cancelled) return;
            setState((prev) => ({ ...prev, loading: false, error: String(error?.message ?? error) }));
          });
        return () => { cancelled = true; };
      }, [tick, refreshToken, instance]);

      const refresh = () => setRefreshToken((value) => value + 1);

      const deleteEntry = async (entry) => {
        await callHost('redmine', { action: 'time_entry_delete', instance: entry.instance, time_entry_id: entry.id });
        refresh();
        onNotice?.(t('timeDeleteSuccess'));
      };

      const handleSaved = (result, mode) => {
        setEditor(null);
        refresh();
        const hours = result?.items?.[0]?.hours;
        onNotice?.(mode === 'edit'
          ? t('timeEditSuccess', { hours: formatHours(hours) })
          : t('timeAddSuccess', { hours: formatHours(hours) }));
      };

      return h(React.Fragment, null,
        h(WeekTimeSection, {
          t,
          weekly: state.data,
          error: state.error,
          busy: state.loading,
          onRefresh: refresh,
          onAdd: () => setEditor({ entry: null }),
          onEdit: (entry) => setEditor({ entry }),
          onDelete: deleteEntry,
          onIssueOpen,
        }),
        editor ? h(TimeEntryEditor, {
          key: editor.entry ? 'edit-' + editor.entry.id : 'add',
          t,
          entry: editor.entry,
          onClose: () => setEditor(null),
          onSaved: handleSaved,
        }) : null,
      );
    }

    function useRedmineInstances(initialInstance) {
      const [instances, setInstances] = useState([]);
      const [instance, setInstance] = useState(initialInstance || '');
      const [error, setError] = useState(null);
      useEffect(() => {
        let cancelled = false;
        loadRedmineInstances().then((items) => {
          if (cancelled) return;
          setInstances(items);
          setInstance((prev) => prev || (items.find((item) => item.default) || items[0])?.name || '');
        }).catch((loadError) => {
          if (!cancelled) setError(String(loadError?.message ?? loadError));
        });
        return () => { cancelled = true; };
      }, []);
      return { instances, instance, setInstance, error };
    }

    function useIssueOptions(instance, projectId) {
      const [options, setOptions] = useState({ projects: [], trackers: [], statuses: [], priorities: [], activities: [] });
      const [project, setProject] = useState(null);
      const [loading, setLoading] = useState(Boolean(instance));
      const [error, setError] = useState(null);
      useEffect(() => {
        if (!instance) {
          setLoading(false);
          return undefined;
        }
        let cancelled = false;
        setLoading(true);
        setError(null);
        loadWriteOptions(instance, projectId).then((result) => {
          if (cancelled) return;
          const meta = result?.meta ?? {};
          setOptions({
            projects: Array.isArray(meta.projects) ? meta.projects : [],
            trackers: Array.isArray(meta.trackers) ? meta.trackers : [],
            statuses: Array.isArray(meta.statuses) ? meta.statuses : [],
            priorities: Array.isArray(meta.priorities) ? meta.priorities : [],
            activities: Array.isArray(meta.activities) ? meta.activities : [],
          });
          setProject(meta.project ?? null);
          setLoading(false);
        }).catch((loadError) => {
          if (!cancelled) {
            setError(String(loadError?.message ?? loadError));
            setLoading(false);
          }
        });
        return () => { cancelled = true; };
      }, [instance, projectId]);
      return { options, project, loading, error };
    }

    function AttachmentPicker({ t, instance, uploads, onChange, disabled }) {
      const [uploading, setUploading] = useState(false);
      const [error, setError] = useState(null);
      const list = Array.isArray(uploads) ? uploads : [];
      const handleFiles = async (event) => {
        const files = Array.from(event.target.files || []);
        event.target.value = '';
        if (files.length === 0) return;
        if (!instance) { setError(t('noInstance')); return; }
        setError(null);
        setUploading(true);
        const next = [...list];
        try {
          for (const file of files) {
            if (file.size > 50 * 1024 * 1024) throw new Error(t('attachmentTooLarge'));
            const uploaded = await uploadRedmineAttachment(instance, file);
            next.push(uploaded);
            onChange([...next]);
          }
        } catch (uploadError) {
          setError(t('attachmentUploadFailed') + '：' + String(uploadError?.message ?? uploadError));
        } finally {
          setUploading(false);
        }
      };
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          h('label', {
            style: {
              display: 'inline-flex', alignItems: 'center', padding: '3px 9px',
              border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 7,
              cursor: disabled || uploading ? 'default' : 'pointer', opacity: disabled || uploading ? 0.6 : 1,
              color: 'var(--dsw-alias-label-primary)', fontSize: 11,
            },
          },
            t('attachmentAdd'),
            h('input', {
              type: 'file', multiple: true, style: { display: 'none' },
              disabled: disabled || uploading, onChange: handleFiles,
            }),
          ),
          uploading ? h('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, t('attachmentUploading')) : null,
        ),
        error ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' } }, error) : null,
        list.length > 0 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
          ...list.map((item, index) => h('div', {
            key: (item.token || '') + '-' + index,
            style: { display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'space-between', color: 'var(--dsw-alias-label-secondary)' },
          },
            h('span', { style: { overflowWrap: 'anywhere' } }, item.filename || 'attachment'),
            h('button', {
              type: 'button', disabled: uploading,
              onClick: () => onChange(list.filter((_, i) => i !== index)),
              style: { border: 'none', background: 'transparent', color: 'var(--dsw-alias-state-error-primary)', cursor: 'pointer', fontSize: 11, padding: 0 },
            }, t('attachmentRemove')),
          ))) : null,
        !instance ? h('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, t('noInstance')) : null,
      );
    }

    function uploadsForTool(uploads) {
      return (Array.isArray(uploads) ? uploads : []).map((item) => ({
        token: item.token,
        filename: item.filename,
        ...(item.content_type ? { content_type: item.content_type } : {}),
      })).filter((item) => item.token && item.filename);
    }

    function customFieldsToText(fields) {
      const out = {};
      for (const field of Array.isArray(fields) ? fields : []) {
        if (field && field.id !== undefined) out[String(field.id)] = field.value;
      }
      return Object.keys(out).length > 0 ? JSON.stringify(out, null, 2) : '';
    }

    function parseCustomFieldsText(text) {
      const raw = String(text ?? '').trim();
      if (raw === '') return { ok: true, value: undefined, map: {} };
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return { ok: false };
      }
      if (parsed === null) return { ok: true, value: undefined, map: {} };
      if (Array.isArray(parsed)) {
        const map = {};
        for (const item of parsed) {
          if (!item || typeof item !== 'object') return { ok: false };
          map[String(item.id)] = item.value;
        }
        return { ok: true, value: parsed, map };
      }
      if (typeof parsed === 'object') return { ok: true, value: parsed, map: parsed };
      return { ok: false };
    }

    function canonicalObjectText(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value ?? null);
      const out = {};
      for (const key of Object.keys(value).sort()) out[key] = value[key];
      return JSON.stringify(out);
    }

    function IssueCreateDialog({ t, parent, onClose, onDone }) {
      const { instances, instance, setInstance, error: instancesError } = useRedmineInstances(parent?.instance);
      const [projectId, setProjectId] = useState(parent?.project_id ? String(parent.project_id) : '');
      const { options, project, loading: optionsLoading, error: optionsError } = useIssueOptions(instance, projectId);
      const [form, setForm] = useState({
        subject: '', description: '', trackerId: '', statusId: '', priorityId: '', assignedToId: '',
        categoryId: '', versionId: '', parentIssueId: parent ? String(parent.id) : '',
        startDate: '', dueDate: '', estimatedHours: '', doneRatio: '', isPrivate: false, customFields: '',
        uploads: [],
      });
      const [error, setError] = useState(null);
      const [saving, setSaving] = useState(false);
      const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

      useEffect(() => {
        if (!projectId && options.projects.length > 0) setProjectId(String(options.projects[0].id));
      }, [options.projects, projectId]);

      useEffect(() => {
        setForm((prev) => {
          const next = { ...prev };
          if (!next.statusId && options.statuses.length > 0) {
            const preferred = options.statuses.find((item) => String(item.name).toLowerCase() === 'new')
              || options.statuses.find((item) => item.id === 1)
              || options.statuses.find((item) => item.is_closed !== true)
              || options.statuses[0];
            next.statusId = String(preferred.id);
          }
          if (!next.priorityId && options.priorities.length > 0) {
            const preferred = options.priorities.find((item) => String(item.name).toLowerCase() === 'normal')
              || options.priorities[0];
            next.priorityId = String(preferred.id);
          }
          const trackerList = project?.trackers?.length ? project.trackers : options.trackers;
          if (trackerList.length > 0 && !trackerList.some((item) => String(item.id) === String(next.trackerId))) {
            next.trackerId = String(trackerList[0].id);
          }
          if (project) {
            if (next.categoryId && !project.categories?.some((item) => String(item.id) === String(next.categoryId))) next.categoryId = '';
            if (next.versionId && !project.versions?.some((item) => String(item.id) === String(next.versionId))) next.versionId = '';
            if (next.assignedToId && !project.members?.some((item) => String(item.id) === String(next.assignedToId))) next.assignedToId = '';
          }
          return next;
        });
      }, [options.statuses, options.priorities, options.trackers, project]);

      const submit = async () => {
        if (saving) return;
        setError(null);
        if (!instance) { setError(t('noInstance')); return; }
        if (!projectId) { setError(t('writeRequired', { field: t('fieldProject') })); return; }
        const subject = form.subject.trim();
        if (subject === '') { setError(t('writeRequired', { field: t('fieldSubject') })); return; }
        if (!form.trackerId) { setError(t('writeRequired', { field: t('fieldTracker') })); return; }
        const custom = parseCustomFieldsText(form.customFields);
        if (!custom.ok) { setError(t('issueCustomFieldsInvalid')); return; }
        let estimate;
        if (form.estimatedHours.trim() !== '') {
          estimate = Number(form.estimatedHours);
          if (!Number.isFinite(estimate) || estimate < 0) { setError(t('fieldEstimate')); return; }
        }
        let progress;
        if (form.doneRatio.trim() !== '') {
          progress = Number(form.doneRatio);
          if (!Number.isInteger(progress) || progress < 0 || progress > 100) { setError(t('fieldProgress')); return; }
        }
        let parentIssueId;
        if (form.parentIssueId.trim() !== '') {
          const value = String(form.parentIssueId).trim().replace(/^#/, '');
          if (!/^\d+$/.test(value) || Number(value) <= 0) { setError(t('writeRequired', { field: t('fieldParent') })); return; }
          parentIssueId = Number(value);
        }
        const args = {
          action: 'issue_create', instance, project_id: projectId, subject,
          description: form.description, tracker_id: Number(form.trackerId), is_private: form.isPrivate === true,
        };
        if (form.statusId) args.status_id = Number(form.statusId);
        if (form.priorityId) args.priority_id = Number(form.priorityId);
        if (form.assignedToId) args.assigned_to_id = Number(form.assignedToId);
        if (form.categoryId) args.category_id = Number(form.categoryId);
        if (form.versionId) args.fixed_version_id = Number(form.versionId);
        if (parentIssueId !== undefined) args.parent_issue_id = parentIssueId;
        if (form.startDate) args.start_date = form.startDate;
        if (form.dueDate) args.due_date = form.dueDate;
        if (estimate !== undefined) args.estimated_hours = estimate;
        if (progress !== undefined) args.done_ratio = progress;
        if (custom.value !== undefined) args.custom_fields = custom.value;
        const uploads = uploadsForTool(form.uploads);
        if (uploads.length > 0) args.uploads = uploads;
        setSaving(true);
        try {
          const result = await callHost('redmine', args);
          onDone?.(result);
        } catch (saveError) {
          setError(String(saveError?.message ?? saveError));
          setSaving(false);
        }
      };

      const trackerList = project?.trackers?.length ? project.trackers : options.trackers;
      const members = project?.members ?? [];
      const categories = project?.categories ?? [];
      const versions = project?.versions ?? [];
      const title = parent ? t('issueSubtaskTitle', { id: parent.id }) : t('issueCreateTitle');
      const footer = h(React.Fragment, null,
        h(SmallButton, { onClick: onClose, disabled: saving }, t('cancel')),
        h(SmallButton, { onClick: submit, disabled: saving || optionsLoading }, saving ? t('saving') : t('issueCreateSubmit')),
      );
      const instanceSelect = h('select', {
        style: { ...writeInputStyle, opacity: parent ? 0.65 : 1 }, value: instance, disabled: Boolean(parent),
        onChange: (event) => {
          setInstance(event.target.value);
          setProjectId('');
          setForm((prev) => ({
            ...prev, trackerId: '', statusId: '', priorityId: '', assignedToId: '', categoryId: '', versionId: '', uploads: [],
          }));
        },
      }, ...(instances.length > 0 ? instances : [{ name: instance || 'default', default: true }]).map((item) =>
        h('option', { key: item.name, value: item.name }, item.name + (item.default ? ' (默认)' : ''))));
      return h(Modal, { t, title, onClose: saving ? () => {} : onClose, footer, width: 660 },
        instancesError ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-state-error-primary)' } }, instancesError) : null,
        error ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' } }, error) : null,
        h('div', { style: writeRowStyle },
          instances.length > 1 ? h('div', { style: writeColStyle }, h(Field, { label: t('instance'), required: true }, instanceSelect)) : null,
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldProject'), required: true },
            h('select', {
              style: writeInputStyle, value: projectId,
              onChange: (event) => {
                setProjectId(event.target.value);
                setForm((prev) => ({ ...prev, categoryId: '', versionId: '', assignedToId: '' }));
              },
            }, h('option', { value: '' }, '—'), ...options.projects.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name + ' (' + item.id + ')'))))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldTracker'), required: true },
            h('select', { style: writeInputStyle, value: form.trackerId, onChange: (event) => setField('trackerId', event.target.value) },
              h('option', { value: '' }, '—'), ...trackerList.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name))))),
        ),
        h(Field, { label: t('fieldSubject'), required: true },
          h('input', { type: 'text', value: form.subject, style: writeInputStyle, onChange: (event) => setField('subject', event.target.value) })),
        h(Field, { label: t('fieldDescription') },
          h('textarea', { value: form.description, style: writeTextareaStyle, rows: 5, onChange: (event) => setField('description', event.target.value) })),
        h('div', { style: writeRowStyle },
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldStatus') },
            h('select', { style: writeInputStyle, value: form.statusId, onChange: (event) => setField('statusId', event.target.value) },
              h('option', { value: '' }, '—'), ...options.statuses.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name))))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldPriority') },
            h('select', { style: writeInputStyle, value: form.priorityId, onChange: (event) => setField('priorityId', event.target.value) },
              h('option', { value: '' }, '—'), ...priorityList.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name))))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldAssignee') },
            h('select', { style: writeInputStyle, value: form.assignedToId, onChange: (event) => setField('assignedToId', event.target.value) },
              h('option', { value: '' }, t('fieldUnassigned')), ...members.map((item) => h('option', { key: (item.type || 'u') + item.id, value: String(item.id) }, item.name + (item.type === 'group' ? ' (组)' : '')))))),
        ),
        h('div', { style: writeRowStyle },
          categories.length > 0 ? h('div', { style: writeColStyle }, h(Field, { label: t('fieldCategory') }, h('select', { style: writeInputStyle, value: form.categoryId, onChange: (event) => setField('categoryId', event.target.value) }, h('option', { value: '' }, '—'), ...categories.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name))))) : null,
          versions.length > 0 ? h('div', { style: writeColStyle }, h(Field, { label: t('versionFilter') }, h('select', { style: writeInputStyle, value: form.versionId, onChange: (event) => setField('versionId', event.target.value) }, h('option', { value: '' }, '—'), ...versions.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name))))) : null,
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldParent') }, h('input', { type: 'text', value: form.parentIssueId, placeholder: t('issueParentPlaceholder'), style: writeInputStyle, onChange: (event) => setField('parentIssueId', event.target.value) }))),
        ),
        h('div', { style: writeRowStyle },
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldStartDate') }, h('input', { type: 'date', value: form.startDate, style: writeInputStyle, onChange: (event) => setField('startDate', event.target.value) }))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldDueDate') }, h('input', { type: 'date', value: form.dueDate, style: writeInputStyle, onChange: (event) => setField('dueDate', event.target.value) }))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldEstimate') }, h('input', { type: 'number', min: 0, step: '0.01', value: form.estimatedHours, style: writeInputStyle, onChange: (event) => setField('estimatedHours', event.target.value) }))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldProgress') }, h('input', { type: 'number', min: 0, max: 100, step: 1, value: form.doneRatio, style: writeInputStyle, onChange: (event) => setField('doneRatio', event.target.value) }))),
        ),
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--dsw-alias-label-primary)' } },
          h('input', { type: 'checkbox', checked: form.isPrivate === true, onChange: (event) => setField('isPrivate', event.target.checked) }),
          t('fieldPrivate')),
        h(Field, { label: t('fieldCustomFields'), hint: t('fieldCustomFieldsHint') },
          h('textarea', { value: form.customFields, style: { ...writeTextareaStyle, minHeight: 52, fontSize: 11 }, rows: 2, onChange: (event) => setField('customFields', event.target.value) })),
        h('div', null,
          h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginBottom: 4 } }, t('fieldAttachments')),
          h(AttachmentPicker, { t, instance, uploads: form.uploads, onChange: (uploads) => setField('uploads', uploads), disabled: saving || optionsLoading })),
        optionsError ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-state-error-primary)' } }, optionsError) : null,
        h('div', { style: { fontSize: 10, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' } }, t('writeHint')),
      );
    }

    function IssueDetailDialog({ t, item, onClose, onEdit, onOpenIssue }) {
      const [state, setState] = useState({ loading: true, error: null, issue: null });
      const [reloadToken, setReloadToken] = useState(0);

      useEffect(() => {
        let cancelled = false;
        setState({ loading: true, error: null, issue: null });
        callHost('redmine', { action: 'issue', issue_id: item.id, full: true, instance: item.instance })
          .then((res) => {
            if (cancelled) return;
            const issue = res?.items?.[0];
            if (!issue) throw new Error(t('issueLookupMissing', { id: item.id }));
            setState({ loading: false, error: null, issue });
          })
          .catch((loadError) => {
            if (!cancelled) setState({ loading: false, error: String(loadError?.message ?? loadError), issue: null });
          });
        return () => { cancelled = true; };
      }, [item.id, item.instance, reloadToken]);

      const issue = state.issue;
      const title = t('issueDetailTitle', { id: item.id });
      const footer = h(SmallButton, { onClick: onClose }, t('close'));

      if (state.loading) {
        return h(Modal, { t, title, onClose, footer, width: 760 }, h(Line, null, t('loading')));
      }
      if (state.error || !issue) {
        return h(Modal, { t, title, onClose, footer, width: 760 },
          h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' } },
            t('error') + ': ' + (state.error || t('issueLookupMissing', { id: item.id }))),
          h('div', null, h(SmallButton, { onClick: () => setReloadToken((value) => value + 1) }, t('retry'))),
        );
      }

      const description = typeof issue.description_full === 'string' ? issue.description_full : (issue.description || '');
      const relations = Array.isArray(issue.relations) ? issue.relations : [];
      const children = Array.isArray(issue.children) ? issue.children : [];
      const attachments = Array.isArray(issue.attachments) ? issue.attachments : [];
      const checklists = Array.isArray(issue.checklists) ? issue.checklists : [];
      const notes = Array.isArray(issue.notes) ? issue.notes : [];
      const customFields = (Array.isArray(issue.custom_fields) ? issue.custom_fields : []).filter((field) => {
        const value = field?.value;
        if (value === null || value === undefined) return false;
        if (typeof value === 'string') return value.trim() !== '';
        if (Array.isArray(value)) return value.length > 0;
        return true;
      });
      const relationTypeLabels = {
        relates: t('relationType_relates'), duplicates: t('relationType_duplicates'), duplicated: t('relationType_duplicated'),
        blocks: t('relationType_blocks'), blocked: t('relationType_blocked'), precedes: t('relationType_precedes'),
        follows: t('relationType_follows'), copied_to: t('relationType_copied_to'), copied_from: t('relationType_copied_from'),
      };
      const relationTargetId = (relation) => (Number(relation.issue_id) === Number(issue.id) ? relation.issue_to_id : relation.issue_id);
      const baseUrl = String(issue.web_url || item.web_url || '').replace(/\/issues\/\d+$/, '');
      const openRelated = (issueId) => {
        if (!issueId || !onOpenIssue) return;
        onOpenIssue({
          id: issueId,
          instance: issue.instance || item.instance,
          web_url: baseUrl ? baseUrl + '/issues/' + issueId : '',
        });
      };
      const sectionTitle = (label, count) => h('div', { style: { fontSize: 12, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } },
        label + (count !== undefined ? ' (' + count + ')' : ''));
      const scrollBox = (rows) => h('div', {
        style: {
          display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 150, overflowY: 'auto',
          padding: '6px 8px', background: 'var(--dsw-alias-bg-layer-1)',
          border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 8,
        },
      }, ...rows);
      const meta = (label, value) => (value === undefined || value === null || value === ''
        ? null
        : h('div', { key: label, style: { display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 } },
          h('span', { style: { fontSize: 10, color: 'var(--dsw-alias-label-secondary)' } }, label),
          h('span', { style: { fontSize: 12, lineHeight: 1.5, color: 'var(--dsw-alias-label-primary)', wordBreak: 'break-word' } }, value)));
      const metaItems = [
        meta(t('fieldProject'), issue.project),
        meta(t('fieldTracker'), issue.tracker),
        meta(t('fieldStatus'), issue.status),
        meta(t('fieldPriority'), issue.priority),
        meta(t('fieldAssignee'), issue.assigned_to || t('fieldUnassigned')),
        meta(t('by'), issue.author),
        meta(t('created'), formatTime(issue.created_on)),
        meta(t('updated'), formatTime(issue.updated_on)),
        meta(t('fieldStartDate'), issue.start_date),
        meta(t('fieldDueDate'), issue.due_date),
        meta(t('fieldEstimate'), issue.estimated_hours !== undefined && issue.estimated_hours !== null ? issue.estimated_hours + ' h' : ''),
        meta(t('fieldProgress'), issue.done_ratio !== undefined && issue.done_ratio !== null ? issue.done_ratio + '%' : ''),
        meta(t('spentHours'), issue.spent_hours !== undefined && issue.spent_hours !== null && Number(issue.spent_hours) > 0 ? issue.spent_hours + ' h' : ''),
        meta(t('versionFilter'), issue.fixed_version),
        meta(t('fieldCategory'), issue.category),
        meta(t('fieldParent'), issue.parent_id
          ? h('button', { type: 'button', style: inlineLinkButtonStyle, onClick: () => openRelated(issue.parent_id), title: t('issueOpenDetail') }, '#' + issue.parent_id)
          : null),
      ].filter(Boolean);
      const formatFieldValue = (value) => {
        if (Array.isArray(value)) return value.join('、');
        if (value !== null && typeof value === 'object') return JSON.stringify(value);
        return String(value);
      };
      const attachmentRows = attachments.map((file) => {
        const href = baseUrl && file.id !== undefined
          ? baseUrl + '/attachments/download/' + file.id + '/' + encodeURIComponent(String(file.filename || 'attachment'))
          : '';
        const size = Number(file.filesize) > 0 ? Math.max(1, Math.round(Number(file.filesize) / 1024)) + ' KB' : '';
        return h('div', { key: file.id, style: { fontSize: 12, lineHeight: 1.5, wordBreak: 'break-word' } },
          href ? h(Link, { href }, file.filename || ('#' + file.id)) : (file.filename || ('#' + file.id)),
          size ? h('span', { style: { marginLeft: 6, fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, size) : null);
      });
      const relationRows = relations.map((relation) => {
        const targetId = relationTargetId(relation);
        return h('div', { key: relation.id, style: { fontSize: 12, lineHeight: 1.5, wordBreak: 'break-word' } },
          h('button', { type: 'button', style: inlineLinkButtonStyle, onClick: () => openRelated(targetId), title: t('issueOpenDetail') }, '#' + targetId),
          ' ',
          relationTypeLabels[relation.relation_type] || relation.relation_type || '');
      });
      const childRows = children.map((child) => h('div', { key: child.id, style: { fontSize: 12, lineHeight: 1.5, wordBreak: 'break-word' } },
        h('button', { type: 'button', style: inlineLinkButtonStyle, onClick: () => openRelated(child.id), title: t('issueOpenDetail') }, '#' + child.id),
        ' ',
        child.subject || '',
        child.status ? h('span', { style: { marginLeft: 6, fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, child.status) : null,
      ));
      const checklistRows = checklists.map((entry) => (entry.is_section
        ? h('div', { key: entry.id, style: { fontSize: 12, fontWeight: 600, paddingTop: 2 } }, entry.subject || ('#' + entry.id))
        : h('label', { key: entry.id, style: { display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12, lineHeight: 1.5 } },
          h('input', { type: 'checkbox', checked: entry.is_done === true, readOnly: true, disabled: true, style: { marginTop: 2 } }),
          h('span', { style: { textDecoration: entry.is_done ? 'line-through' : 'none', overflowWrap: 'anywhere' } }, entry.subject || ('#' + entry.id)))));
      const customFieldRows = customFields.map((field) => h('div', { key: field.id, style: { fontSize: 12, lineHeight: 1.5, wordBreak: 'break-word' } },
        h('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, field.name + ': '),
        h('span', null, formatFieldValue(field.value))));
      const noteRows = notes.slice(-3).map((note) => h('div', { key: note.id, style: { fontSize: 12, lineHeight: 1.5, wordBreak: 'break-word' } },
        h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } },
          (note.user || '?') + ' · ' + (formatTime(note.created_on) || '-')),
        h('div', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, note.notes || '')));
      const topActions = h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
        onEdit ? h(SmallButton, { onClick: () => onEdit(issue), title: t('issueDetailEdit') }, t('issueDetailEdit')) : null,
        (issue.web_url || item.web_url)
          ? h(Link, { href: issue.web_url || item.web_url }, t('issueOpenExternal'))
          : null);

      return h(Modal, { t, title, onClose, footer, width: 760 },
        topActions,
        metaItems.length > 0 ? h('div', {
          style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '6px 14px' },
        }, ...metaItems) : null,
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          sectionTitle(t('fieldDescription')),
          h('div', {
            style: {
              fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
              maxHeight: 240, overflowY: 'auto', padding: '8px 10px',
              background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 8,
            },
          }, description || t('issueDetailNoDescription'))),
        relations.length > 0 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          sectionTitle(t('issueDetailRelations'), relations.length), scrollBox(relationRows)) : null,
        children.length > 0 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          sectionTitle(t('issueDetailChildren'), children.length), scrollBox(childRows)) : null,
        attachments.length > 0 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          sectionTitle(t('fieldAttachments'), attachments.length), scrollBox(attachmentRows)) : null,
        customFields.length > 0 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          sectionTitle(t('issueDetailCustomFields')), scrollBox(customFieldRows)) : null,
        checklists.length > 0 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          sectionTitle(t('checklistTitle'), checklists.length), scrollBox(checklistRows)) : null,
        notes.length > 0 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          sectionTitle(t('fieldNotes'), Number.isInteger(issue.journals_count) ? issue.journals_count : notes.length),
          scrollBox(noteRows)) : null,
      );
    }

    function IssueEditDialog({ t, item, onClose, onDone }) {
      const { instance, error: instancesError } = useRedmineInstances(item.instance);
      const [projectId, setProjectId] = useState(item.project_id ? String(item.project_id) : '');
      const { options, project, loading: optionsLoading, error: optionsError } = useIssueOptions(instance, projectId);
      const [detail, setDetail] = useState(null);
      const [initial, setInitial] = useState(null);
      const [form, setForm] = useState(null);
      const [loadError, setLoadError] = useState(null);
      const [loadingDetail, setLoadingDetail] = useState(true);
      const [error, setError] = useState(null);
      const [saving, setSaving] = useState(false);
      const setField = (key, value) => setForm((prev) => (prev ? { ...prev, [key]: value } : prev));

      useEffect(() => {
        if (!instance) return undefined;
        let cancelled = false;
        setLoadingDetail(true);
        setLoadError(null);
        callHost('redmine', { action: 'issue', issue_id: item.id, full: true, instance }).then((result) => {
          if (cancelled) return;
          const issue = result?.items?.[0];
          if (!issue) throw new Error(t('issueLookupMissing', { id: item.id }));
          setDetail(issue);
          if (issue.project_id !== undefined && issue.project_id !== null) {
            setProjectId((prev) => prev || String(issue.project_id));
          }
          const customMap = {};
          for (const field of Array.isArray(issue.custom_fields) ? issue.custom_fields : []) {
            if (field && field.id !== undefined) customMap[String(field.id)] = field.value;
          }
          const nextForm = {
            subject: issue.subject || '',
            description: issue.description_full ?? issue.description ?? '',
            trackerId: issue.tracker_id !== undefined && issue.tracker_id !== null ? String(issue.tracker_id) : '',
            statusId: issue.status_id !== undefined && issue.status_id !== null ? String(issue.status_id) : '',
            priorityId: issue.priority_id !== undefined && issue.priority_id !== null ? String(issue.priority_id) : '',
            assignedToId: issue.assigned_to_id !== undefined && issue.assigned_to_id !== null ? String(issue.assigned_to_id) : '',
            categoryId: issue.category_id !== undefined && issue.category_id !== null ? String(issue.category_id) : '',
            versionId: issue.fixed_version_id !== undefined && issue.fixed_version_id !== null ? String(issue.fixed_version_id) : '',
            parentIssueId: issue.parent_id !== undefined && issue.parent_id !== null ? String(issue.parent_id) : '',
            startDate: issue.start_date || '',
            dueDate: issue.due_date || '',
            estimatedHours: issue.estimated_hours !== undefined && issue.estimated_hours !== null ? String(issue.estimated_hours) : '',
            doneRatio: issue.done_ratio !== undefined && issue.done_ratio !== null ? String(issue.done_ratio) : '',
            isPrivate: issue.is_private === true,
            customFields: customFieldsToText(issue.custom_fields),
            notes: '', privateNotes: false, uploads: [],
          };
          setForm(nextForm);
          setInitial({
            ...nextForm,
            updatedOn: issue.updated_on,
            customMap,
            descriptionTruncated: issue.description_truncated === true,
            descriptionFullAvailable: typeof issue.description_full === 'string',
          });
          setLoadingDetail(false);
        }).catch((loadFailure) => {
          if (cancelled) return;
          setLoadError(String(loadFailure?.message ?? loadFailure));
          setLoadingDetail(false);
        });
        return () => { cancelled = true; };
      }, [item.id, instance]);

      const mergeOptions = (list, currentId, currentName) => {
        const out = Array.isArray(list) ? [...list] : [];
        if (currentId !== undefined && currentId !== null && !out.some((entry) => String(entry.id) === String(currentId))) {
          out.unshift({ id: Number(currentId), name: currentName || String(currentId) });
        }
        return out;
      };

      const submit = async () => {
        if (saving || !form || !initial || !detail) return;
        setError(null);
        if (!instance) { setError(t('noInstance')); return; }
        if (!form.trackerId) { setError(t('writeRequired', { field: t('fieldTracker') })); return; }
        if (!form.statusId) { setError(t('writeRequired', { field: t('fieldStatus') })); return; }
        if (!form.priorityId) { setError(t('writeRequired', { field: t('fieldPriority') })); return; }
        const parentText = String(form.parentIssueId ?? '').trim().replace(/^#/, '');
        if (parentText !== '' && !/^\d+$/.test(parentText)) { setError(t('writeRequired', { field: t('fieldParent') })); return; }
        const patch = {};
        const subject = form.subject.trim();
        if (subject === '') { setError(t('writeRequired', { field: t('fieldSubject') })); return; }
        if (subject !== initial.subject.trim()) patch.subject = subject;
        const descriptionLocked = initial.descriptionTruncated === true && initial.descriptionFullAvailable !== true;
        if (!descriptionLocked && form.description !== initial.description) patch.description = form.description;
        const compareId = (key, field, { allowZero = true } = {}) => {
          if (String(form[key] ?? '') === String(initial[key] ?? '')) return undefined;
          const text = String(form[key] ?? '').trim();
          if (text === '') {
            if (allowZero) return 0;
            setError(t('writeRequired', { field }));
            return undefined;
          }
          const num = Number(text);
          if (!Number.isInteger(num) || num <= 0) { setError(field + ' id'); return undefined; }
          return num;
        };
        const trackerId = compareId('trackerId', t('fieldTracker'), { allowZero: false });
        if (trackerId !== undefined) patch.tracker_id = trackerId;
        const statusId = compareId('statusId', t('fieldStatus'), { allowZero: false });
        if (statusId !== undefined) patch.status_id = statusId;
        const priorityId = compareId('priorityId', t('fieldPriority'), { allowZero: false });
        if (priorityId !== undefined) patch.priority_id = priorityId;
        const assignedId = compareId('assignedToId', t('fieldAssignee'));
        if (assignedId !== undefined) patch.assigned_to_id = assignedId;
        const categoryId = compareId('categoryId', t('fieldCategory'));
        if (categoryId !== undefined) patch.category_id = categoryId;
        const versionId = compareId('versionId', t('versionFilter'));
        if (versionId !== undefined) patch.fixed_version_id = versionId;
        const parentId = compareId('parentIssueId', t('fieldParent'));
        if (parentId !== undefined) patch.parent_issue_id = parentId;
        if (form.startDate !== initial.startDate) patch.start_date = form.startDate || '';
        if (form.dueDate !== initial.dueDate) patch.due_date = form.dueDate || '';
        if (form.estimatedHours !== initial.estimatedHours) {
          if (form.estimatedHours.trim() === '') patch.estimated_hours = '';
          else {
            const hours = Number(form.estimatedHours);
            if (!Number.isFinite(hours) || hours < 0) { setError(t('fieldEstimate')); return; }
            patch.estimated_hours = hours;
          }
        }
        if (String(form.doneRatio).trim() !== String(initial.doneRatio).trim()) {
          const progress = form.doneRatio.trim() === '' ? 0 : Number(form.doneRatio);
          if (!Number.isInteger(progress) || progress < 0 || progress > 100) { setError(t('fieldProgress')); return; }
          patch.done_ratio = progress;
        }
        if (form.isPrivate !== initial.isPrivate) patch.is_private = form.isPrivate === true;
        const custom = parseCustomFieldsText(form.customFields);
        if (!custom.ok) { setError(t('issueCustomFieldsInvalid')); return; }
        if (canonicalObjectText(custom.map) !== canonicalObjectText(initial.customMap)) {
          patch.custom_fields = custom.value ?? [];
        }
        if (form.notes.trim() !== '') patch.notes = form.notes;
        if (form.privateNotes === true) patch.private_notes = true;
        const uploads = uploadsForTool(form.uploads);
        if (uploads.length > 0) patch.uploads = uploads;
        if (Object.keys(patch).length === 0) { setError(t('writeNoChanges')); return; }
        patch.action = 'issue_update';
        patch.issue_id = detail.id;
        patch.instance = instance;
        if (detail.updated_on) patch.expected_updated_on = detail.updated_on;
        setSaving(true);
        try {
          const result = await callHost('redmine', patch);
          onDone?.(result);
        } catch (saveError) {
          setError(String(saveError?.message ?? saveError));
          setSaving(false);
        }
      };

      const title = t('issueEditTitle', { id: item.id });
      const descriptionLocked = initial?.descriptionTruncated === true && initial?.descriptionFullAvailable !== true;
      if (loadingDetail || !form || !initial || !detail) {
        return h(Modal, {
          t, title, onClose, width: 660,
          footer: h(SmallButton, { onClick: onClose }, t('close')),
        },
          instancesError ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-state-error-primary)' } }, instancesError) : null,
          loadError
            ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' } }, loadError)
            : h(Line, null, t('loading')),
        );
      }

      const statusList = mergeOptions(
        detail.allowed_statuses?.length ? detail.allowed_statuses : options.statuses,
        detail.status_id, detail.status,
      );
      const trackerList = mergeOptions(project?.trackers?.length ? project.trackers : options.trackers, detail.tracker_id, detail.tracker);
      const priorityList = mergeOptions(options.priorities, detail.priority_id, detail.priority);
      const memberList = mergeOptions(project?.members ?? [], detail.assigned_to_id, detail.assigned_to);
      const categoryList = mergeOptions(project?.categories ?? [], detail.category_id, detail.category);
      const versionList = mergeOptions(project?.versions ?? [], detail.fixed_version_id, detail.fixed_version);
      const footer = h(React.Fragment, null,
        h(SmallButton, { onClick: onClose, disabled: saving }, t('cancel')),
        h(SmallButton, { onClick: submit, disabled: saving || optionsLoading }, saving ? t('saving') : t('issueUpdateSubmit')),
      );
      return h(Modal, { t, title, onClose: saving ? () => {} : onClose, footer, width: 680 },
        instancesError ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-state-error-primary)' } }, instancesError) : null,
        optionsError ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-state-warn-primary)' } }, optionsError) : null,
        error ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' } }, error) : null,
        h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } },
          t('fieldProject') + ': ' + (detail.project || project?.name || '—') + ' · #' + detail.id),
        h('div', { style: writeRowStyle },
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldTracker'), required: true },
            h('select', { style: writeInputStyle, value: form.trackerId, onChange: (event) => setField('trackerId', event.target.value) },
              h('option', { value: '' }, '—'), ...trackerList.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name))))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldStatus'), required: true },
            h('select', { style: writeInputStyle, value: form.statusId, onChange: (event) => setField('statusId', event.target.value) },
              h('option', { value: '' }, '—'), ...statusList.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name))))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldPriority') },
            h('select', { style: writeInputStyle, value: form.priorityId, onChange: (event) => setField('priorityId', event.target.value) },
              h('option', { value: '' }, '—'), ...options.priorities.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name))))),
        ),
        h(Field, { label: t('fieldSubject'), required: true },
          h('input', { type: 'text', value: form.subject, style: writeInputStyle, onChange: (event) => setField('subject', event.target.value) })),
        h(Field, { label: t('fieldDescription'), hint: descriptionLocked ? t('issueDescriptionTooLong') : undefined },
          h('textarea', { value: form.description, style: { ...writeTextareaStyle, minHeight: 120, opacity: descriptionLocked ? 0.65 : 1 }, rows: 7, disabled: descriptionLocked, onChange: (event) => setField('description', event.target.value) })),
        h('div', { style: writeRowStyle },
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldAssignee') },
            h('select', { style: writeInputStyle, value: form.assignedToId, onChange: (event) => setField('assignedToId', event.target.value) },
              h('option', { value: '' }, t('fieldUnassigned')), ...memberList.map((item) => h('option', { key: (item.type || 'u') + item.id, value: String(item.id) }, item.name + (item.type === 'group' ? ' (组)' : '')))))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldParent') },
            h('input', { type: 'text', value: form.parentIssueId, placeholder: t('issueParentPlaceholder'), style: writeInputStyle, onChange: (event) => setField('parentIssueId', event.target.value) }))),
        ),
        h('div', { style: writeRowStyle },
          categoryList.length > 0 ? h('div', { style: writeColStyle }, h(Field, { label: t('fieldCategory') }, h('select', { style: writeInputStyle, value: form.categoryId, onChange: (event) => setField('categoryId', event.target.value) }, h('option', { value: '' }, '—'), ...categoryList.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name))))) : null,
          versionList.length > 0 ? h('div', { style: writeColStyle }, h(Field, { label: t('versionFilter') }, h('select', { style: writeInputStyle, value: form.versionId, onChange: (event) => setField('versionId', event.target.value) }, h('option', { value: '' }, '—'), ...versionList.map((item) => h('option', { key: item.id, value: String(item.id) }, item.name))))) : null,
        ),
        h('div', { style: writeRowStyle },
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldStartDate') }, h('input', { type: 'date', value: form.startDate, style: writeInputStyle, onChange: (event) => setField('startDate', event.target.value) }))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldDueDate') }, h('input', { type: 'date', value: form.dueDate, style: writeInputStyle, onChange: (event) => setField('dueDate', event.target.value) }))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldEstimate') }, h('input', { type: 'number', min: 0, step: '0.01', value: form.estimatedHours, style: writeInputStyle, onChange: (event) => setField('estimatedHours', event.target.value) }))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldProgress') }, h('input', { type: 'number', min: 0, max: 100, step: 1, value: form.doneRatio, style: writeInputStyle, onChange: (event) => setField('doneRatio', event.target.value) }))),
        ),
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--dsw-alias-label-primary)' } },
          h('input', { type: 'checkbox', checked: form.isPrivate === true, onChange: (event) => setField('isPrivate', event.target.checked) }),
          t('fieldPrivate')),
        h(Field, { label: t('fieldCustomFields'), hint: t('fieldCustomFieldsHint') },
          h('textarea', { value: form.customFields, style: { ...writeTextareaStyle, minHeight: 52, fontSize: 11 }, rows: 2, onChange: (event) => setField('customFields', event.target.value) })),
        h(Field, { label: t('fieldNotes') },
          h('textarea', { value: form.notes, style: { ...writeTextareaStyle, minHeight: 60 }, rows: 3, placeholder: t('fieldNotes'), onChange: (event) => setField('notes', event.target.value) })),
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--dsw-alias-label-primary)' } },
          h('input', { type: 'checkbox', checked: form.privateNotes === true, onChange: (event) => setField('privateNotes', event.target.checked) }),
          t('fieldPrivateNotes')),
        h('div', null,
          h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginBottom: 4 } }, t('fieldAttachments')),
          h(AttachmentPicker, { t, instance, uploads: form.uploads, onChange: (uploads) => setField('uploads', uploads), disabled: saving || optionsLoading })),
        h('div', { style: { fontSize: 10, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' } }, t('writeHint')),
      );
    }

    function CommentDialog({ t, item, onClose, onDone }) {
      const [notes, setNotes] = useState('');
      const [privateNotes, setPrivateNotes] = useState(false);
      const [uploads, setUploads] = useState([]);
      const [error, setError] = useState(null);
      const [saving, setSaving] = useState(false);
      const submit = async () => {
        if (saving) return;
        setError(null);
        const uploadList = uploadsForTool(uploads);
        if (notes.trim() === '' && uploadList.length === 0) { setError(t('issueCommentRequired')); return; }
        setSaving(true);
        try {
          const result = await callHost('redmine', {
            action: 'issue_comment', issue_id: item.id, instance: item.instance,
            notes, private_notes: privateNotes === true, uploads: uploadList,
          });
          onDone?.(result);
        } catch (saveError) {
          setError(String(saveError?.message ?? saveError));
          setSaving(false);
        }
      };
      return h(Modal, {
        t, title: t('issueCommentTitle', { id: item.id }), onClose: saving ? () => {} : onClose,
        footer: h(React.Fragment, null,
          h(SmallButton, { onClick: onClose, disabled: saving }, t('cancel')),
          h(SmallButton, { onClick: submit, disabled: saving }, saving ? t('saving') : t('issueCommentSubmit')),
        ),
      },
        h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, '#' + item.id + ' ' + (item.subject || '')),
        error ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' } }, error) : null,
        h(Field, { label: t('fieldNotes'), required: true },
          h('textarea', { value: notes, style: writeTextareaStyle, rows: 5, onChange: (event) => setNotes(event.target.value) })),
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--dsw-alias-label-primary)' } },
          h('input', { type: 'checkbox', checked: privateNotes, onChange: (event) => setPrivateNotes(event.target.checked) }),
          t('fieldPrivateNotes')),
        h('div', null,
          h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginBottom: 4 } }, t('fieldAttachments')),
          h(AttachmentPicker, { t, instance: item.instance, uploads, onChange: setUploads, disabled: saving })),
        h('div', { style: { fontSize: 10, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' } }, t('writeHint')),
      );
    }

    function WikiEditorDialog({ t, onClose, onDone }) {
      const { instances, instance, setInstance, error: instancesError } = useRedmineInstances();
      const { options, loading: optionsLoading, error: optionsError } = useIssueOptions(instance, '');
      const [projectId, setProjectId] = useState('');
      const [pageTitle, setPageTitle] = useState('');
      const [text, setText] = useState('');
      const [comments, setComments] = useState('');
      const [version, setVersion] = useState(null);
      const [loadedKey, setLoadedKey] = useState(null);
      const [loadMessage, setLoadMessage] = useState(null);
      const [loadError, setLoadError] = useState(null);
      const [loadingPage, setLoadingPage] = useState(false);
      const [uploads, setUploads] = useState([]);
      const [error, setError] = useState(null);
      const [saving, setSaving] = useState(false);
      const currentKey = projectId + '\u0000' + pageTitle.trim();
      const loadedForCurrent = loadedKey !== null && loadedKey === currentKey;

      useEffect(() => {
        if (!projectId && options.projects.length > 0) {
          const first = options.projects[0];
          setProjectId(String(first.identifier || first.id));
        }
      }, [options.projects, projectId]);

      const loadPage = async () => {
        if (!instance) { setError(t('noInstance')); return; }
        const title = pageTitle.trim();
        if (!projectId || !title) { setError(t('wikiPageRequired')); return; }
        setLoadingPage(true);
        setLoadError(null);
        setLoadMessage(null);
        setError(null);
        try {
          const result = await callHost('redmine', { action: 'wiki', project: projectId, wiki_page: title, full: true, instance });
          const page = result?.items?.[0];
          if (!page) throw new Error(t('wikiLoadFailed'));
          setText(page.text_full ?? page.text ?? '');
          setVersion(page.version ?? null);
          setLoadedKey(projectId + '\u0000' + title);
          setLoadMessage(t('wikiLoaded', { version: page.version ?? '?' }));
          if (page.text_truncated === true && page.text_full === undefined) {
            setLoadError(t('issueDescriptionTooLong'));
          }
        } catch (loadFailure) {
          const message = String(loadFailure?.message ?? loadFailure);
          setPageTitle(title);
          if (/HTTP 404|未找到/.test(message)) {
            setLoadedKey(null);
            setVersion(null);
            setLoadMessage(t('wikiLoadMissing'));
          } else {
            setLoadError(message);
          }
        } finally {
          setLoadingPage(false);
        }
      };

      const submit = async () => {
        if (saving) return;
        setError(null);
        if (!instance) { setError(t('noInstance')); return; }
        const title = pageTitle.trim();
        if (!projectId || !title) { setError(t('wikiPageRequired')); return; }
        setSaving(true);
        try {
          if (!loadedForCurrent) {
            // 防止未加载就覆盖同名页面：先确认页面是否已存在。
            try {
              await callHost('redmine', { action: 'wiki', project: projectId, wiki_page: title, full: false, instance });
              setError(t('wikiExistsHint'));
              setSaving(false);
              return;
            } catch (probeError) {
              if (!/HTTP 404|未找到/.test(String(probeError?.message ?? probeError))) throw probeError;
            }
          }
          const args = {
            action: 'wiki_update', project: projectId, wiki_page: title, text, comments,
            instance,
          };
          if (loadedForCurrent && version !== null && version !== undefined) args.version = version;
          const uploadList = uploadsForTool(uploads);
          if (uploadList.length > 0) args.uploads = uploadList;
          const result = await callHost('redmine', args);
          onDone?.(result);
        } catch (saveError) {
          setError(String(saveError?.message ?? saveError));
          setSaving(false);
        }
      };

      const projectOptions = options.projects;
      const footer = h(React.Fragment, null,
        h(SmallButton, { onClick: onClose, disabled: saving }, t('cancel')),
        h(SmallButton, { onClick: submit, disabled: saving || loadingPage || optionsLoading || !loadedForCurrent && text === '' }, saving ? t('saving') : t('save')),
      );
      return h(Modal, { t, title: t('wikiEditTitle'), onClose: saving ? () => {} : onClose, footer, width: 760 },
        instancesError ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-state-error-primary)' } }, instancesError) : null,
        error ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' } }, error) : null,
        h('div', { style: writeRowStyle },
          instances.length > 1 ? h('div', { style: writeColStyle }, h(Field, { label: t('instance'), required: true },
            h('select', { style: writeInputStyle, value: instance, onChange: (event) => {
              setInstance(event.target.value); setProjectId(''); setLoadedKey(null); setVersion(null); setLoadMessage(null); setText(''); setUploads([]);
            } }, ...instances.map((item) => h('option', { key: item.name, value: item.name }, item.name + (item.default ? ' (默认)' : '')))))) : null,
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldWikiProject'), required: true },
            h('select', { style: writeInputStyle, value: projectId, onChange: (event) => {
              setProjectId(event.target.value); setLoadedKey(null); setVersion(null); setLoadMessage(null); setLoadError(null); setText('');
            } }, h('option', { value: '' }, '—'), ...projectOptions.map((item) => {
              const value = String(item.identifier || item.id);
              return h('option', { key: value, value }, item.name + (item.identifier ? ' (' + item.identifier + ')' : ''));
            })))),
          h('div', { style: writeColStyle }, h(Field, { label: t('fieldWikiPage'), required: true },
            h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
              h('input', { type: 'text', value: pageTitle, style: writeInputStyle, placeholder: t('wikiTitleInputPlaceholder'), onChange: (event) => {
                setPageTitle(event.target.value);
                // 打开页面后改标题等于换一页；清空旧正文，避免把原页面内容写到一个新标题下。
                if (loadedForCurrent) setText('');
                setLoadedKey(null); setVersion(null); setLoadMessage(null); setLoadError(null);
              } }),
              h(SmallButton, { onClick: loadPage, disabled: loadingPage || optionsLoading }, loadingPage ? t('wikiLoading') : t('wikiLoad'))))),
        ),
        loadMessage ? h('div', { style: { fontSize: 11, lineHeight: 1.5, color: loadedForCurrent ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-label-secondary)' } }, loadMessage) : null,
        loadError ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' } }, loadError) : null,
        !loadedForCurrent ? h('div', { style: { fontSize: 10, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' } }, t('wikiLoadHint')) : null,
        h(Field, { label: t('fieldWikiText') },
          h('textarea', { value: text, style: { ...writeTextareaStyle, minHeight: 180 }, rows: 10, onChange: (event) => setText(event.target.value) })),
        h(Field, { label: t('fieldWikiComments') },
          h('input', { type: 'text', value: comments, style: writeInputStyle, onChange: (event) => setComments(event.target.value) })),
        h('div', null,
          h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginBottom: 4 } }, t('fieldAttachments')),
          h(AttachmentPicker, { t, instance, uploads, onChange: setUploads, disabled: saving })),
        optionsError ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-state-warn-primary)' } }, optionsError) : null,
        h('div', { style: { fontSize: 10, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' } }, t('writeHint')),
      );
    }

    function RelationChecklistDialog({ t, initialIssue, initialMode = 'relation', onClose, onDone, onNotice }) {
      const { instances, instance, setInstance } = useRedmineInstances(initialIssue?.instance);
      const [mode, setMode] = useState(initialMode);
      const [issueText, setIssueText] = useState(initialIssue?.id ? String(initialIssue.id) : '');
      const [targetText, setTargetText] = useState('');
      const [relationType, setRelationType] = useState('relates');
      const [items, setItems] = useState([]);
      const [loaded, setLoaded] = useState(false);
      const [loadingChecklist, setLoadingChecklist] = useState(false);
      const [busyItem, setBusyItem] = useState(null);
      const [error, setError] = useState(null);
      const [saving, setSaving] = useState(false);
      const relationTypes = ['relates', 'duplicates', 'duplicated', 'blocks', 'blocked', 'precedes', 'follows', 'copied_to', 'copied_from'];
      const relationLabels = {
        relates: t('relationType_relates'), duplicates: t('relationType_duplicates'), duplicated: t('relationType_duplicated'),
        blocks: t('relationType_blocks'), blocked: t('relationType_blocked'), precedes: t('relationType_precedes'),
        follows: t('relationType_follows'), copied_to: t('relationType_copied_to'), copied_from: t('relationType_copied_from'),
      };
      const parseIssue = (raw) => {
        const value = String(raw ?? '').trim().replace(/^#/, '');
        if (!/^\d+$/.test(value) || Number(value) <= 0) return null;
        return Number(value);
      };
      const submitRelation = async () => {
        if (saving) return;
        setError(null);
        if (!instance) { setError(t('noInstance')); return; }
        const issueId = parseIssue(issueText);
        const targetId = parseIssue(targetText);
        if (!issueId) { setError(t('writeRequired', { field: t('timeIssue') })); return; }
        if (!targetId) { setError(t('writeRequired', { field: t('fieldTargetIssue') })); return; }
        if (issueId === targetId) { setError(t('relationSelf')); return; }
        setSaving(true);
        try {
          const result = await callHost('redmine', {
            action: 'relation_create', issue_id: issueId, target_issue_id: targetId, relation_type: relationType, instance,
          });
          onDone?.(result);
        } catch (saveError) {
          setError(String(saveError?.message ?? saveError));
          setSaving(false);
        }
      };
      const loadChecklist = async () => {
        if (loadingChecklist) return;
        setError(null);
        if (!instance) { setError(t('noInstance')); return; }
        const issueId = parseIssue(issueText);
        if (!issueId) { setError(t('writeRequired', { field: t('timeIssue') })); return; }
        setLoadingChecklist(true);
        try {
          const result = await callHost('redmine', { action: 'issue', issue_id: issueId, instance, full: false });
          const issue = result?.items?.[0];
          const list = Array.isArray(issue?.checklists) ? issue.checklists : [];
          setItems(list);
          setLoaded(true);
          onNotice?.(t('checklistLoaded', { count: list.length }));
        } catch (loadError) {
          setLoaded(false);
          setItems([]);
          setError(String(loadError?.message ?? loadError));
        } finally {
          setLoadingChecklist(false);
        }
      };
      const toggleItem = async (entry, checked) => {
        if (busyItem !== null) return;
        const issueId = parseIssue(issueText);
        if (!issueId) { setError(t('writeRequired', { field: t('timeIssue') })); return; }
        setBusyItem(entry.id);
        setError(null);
        try {
          await callHost('redmine', {
            action: 'checklist_toggle', issue_id: issueId, item_id: entry.id, subject: entry.subject,
            done: checked, instance,
          });
          setItems((prev) => prev.map((item) => (item.id === entry.id ? { ...item, is_done: checked } : item)));
          onNotice?.(t('checklistToggleSuccess'));
        } catch (toggleError) {
          setError(String(toggleError?.message ?? toggleError));
        } finally {
          setBusyItem(null);
        }
      };
      const footer = mode === 'relation'
        ? h(React.Fragment, null,
          h(SmallButton, { onClick: onClose, disabled: saving }, t('cancel')),
          h(SmallButton, { onClick: submitRelation, disabled: saving }, saving ? t('saving') : t('relationCreateSubmit')))
        : h(SmallButton, { onClick: onClose }, t('close'));
      return h(Modal, { t, title: t('relationAndChecklistTitle'), onClose, footer, width: 520 },
        h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
          h(PillButton, { active: mode === 'relation', onClick: () => { setMode('relation'); setError(null); } }, t('relationCreateTitle')),
          h(PillButton, { active: mode === 'checklist', onClick: () => { setMode('checklist'); setError(null); } }, t('checklistTitle')),
        ),
        error ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word' } }, error) : null,
        instances.length > 1 || !instance ? h(Field, { label: t('instance'), required: true },
          h('select', { style: writeInputStyle, value: instance, onChange: (event) => {
            setInstance(event.target.value); setLoaded(false); setItems([]); setError(null);
          } }, ...(instances.length > 0 ? instances : [{ name: instance || 'default', default: true }]).map((item) => h('option', { key: item.name, value: item.name }, item.name + (item.default ? ' (默认)' : ''))))) : null,
        mode === 'relation' ? h(React.Fragment, null,
          h('div', { style: writeRowStyle },
            h('div', { style: writeColStyle }, h(Field, { label: t('timeIssue'), required: true },
              h('input', { type: 'text', value: issueText, style: writeInputStyle, placeholder: '如 166602', onChange: (event) => setIssueText(event.target.value) }))),
            h('div', { style: writeColStyle }, h(Field, { label: t('fieldTargetIssue'), required: true },
              h('input', { type: 'text', value: targetText, style: writeInputStyle, placeholder: '如 166603', onChange: (event) => setTargetText(event.target.value) }))),
          ),
          h(Field, { label: t('fieldRelationType') },
            h('select', { style: writeInputStyle, value: relationType, onChange: (event) => setRelationType(event.target.value) },
              ...relationTypes.map((type) => h('option', { key: type, value: type }, relationLabels[type] || type)))),
          h('div', { style: { fontSize: 10, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' } }, t('writeHint')),
        ) : h(React.Fragment, null,
          h('div', { style: { display: 'flex', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' } },
            h('div', { style: { flex: '1 1 160px' } }, h(Field, { label: t('timeIssue'), required: true },
              h('input', { type: 'text', value: issueText, style: writeInputStyle, placeholder: '如 151614', onChange: (event) => { setIssueText(event.target.value); setLoaded(false); setItems([]); } }))),
            h(SmallButton, { onClick: loadChecklist, disabled: loadingChecklist }, loadingChecklist ? t('checklistLoading') : t('checklistLoad')),
          ),
          !loaded ? h(Line, null, t('checklistLoad')) : (items.length === 0 ? h(Line, null, t('checklistEmpty')) :
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
              ...items.map((item) => item.is_section
                ? h('div', { key: item.id, style: { fontSize: 12, fontWeight: 600, paddingTop: 4 } }, item.subject)
                : h('label', {
                  key: item.id,
                  style: { display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 12, lineHeight: 1.5, padding: '3px 0', opacity: busyItem !== null && busyItem !== item.id ? 0.65 : 1 },
                },
                  h('input', {
                    type: 'checkbox', checked: item.is_done === true, disabled: busyItem !== null,
                    onChange: (event) => toggleItem(item, event.target.checked),
                    style: { marginTop: 2 },
                  }),
                  h('span', { style: { textDecoration: item.is_done ? 'line-through' : 'none', overflowWrap: 'anywhere' } }, item.subject || ('#' + item.id)),
                )))),
          h('div', { style: { fontSize: 10, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' } }, t('writeHint')),
        ),
      );
    }

    function MrCard({ item, t }) {
      const status = item.pipeline_status;
      const statusTone = status === 'success' ? 'ok' : status === 'failed' ? 'err' : status === 'running' ? 'warn' : undefined;
      const attention = (item.needs_attention || []).slice(0, 2);
      return h('div', {
        style: {
          padding: '10px 0', borderBottom: '1px solid var(--dsw-alias-border-l1)',
          display: 'flex', flexDirection: 'column', gap: 6,
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 } },
          h('div', { style: { minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 } },
            h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-label-primary)', lineHeight: 1.5, wordBreak: 'break-word' } },
              h(Link, { href: item.web_url }, item.ref || ('!' + item.iid)), ' ', item.title || ''),
            h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', display: 'flex', flexWrap: 'wrap', gap: '2px 10px' } },
              h('span', null, item.project || '-'),
              h('span', null, t('by') + ': ' + (item.author || '-')),
              h('span', null, t('updated') + ': ' + formatTime(item.updated_at)),
            ),
          ),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4, justifyContent: 'flex-end', flex: 'none', maxWidth: '45%' } },
            status ? h(Badge, { text: t('pipeline') + ' ' + status, tone: statusTone }) : null,
            item.unresolved_discussions > 0 ? h(Badge, { text: t('unresolved') + ' ' + item.unresolved_discussions, tone: 'warn' }) : null,
            item.has_conflicts ? h(Badge, { text: t('conflicts'), tone: 'err' }) : null,
          ),
        ),
        attention.length > 0 ? h('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
          ...attention.map((a, i) => h(Badge, { key: i, text: a, tone: 'warn' })),
        ) : null,
      );
    }

    function TodoCard({ item, t }) {
      const label = item.action_label || item.action || '';
      return h('div', {
        style: { padding: '8px 0', borderBottom: '1px solid var(--dsw-alias-border-l1)', display: 'flex', flexDirection: 'column', gap: 4 },
      },
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'flex-start' } },
          h(Badge, { text: label, tone: label.includes('Review') ? 'warn' : undefined }),
          h('div', { style: { minWidth: 0, flex: 1 } },
            h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-label-primary)', lineHeight: 1.5, wordBreak: 'break-word' } },
              h(Link, { href: item.target_url }, (item.project ? item.project + ' ' : '') + (item.target_type === 'MergeRequest' ? '!' : '#') + (item.target_iid ?? '')),
              ' ',
              item.target_title || ''),
            h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } },
              (item.author ? t('by') + ': ' + item.author + ' · ' : '') + formatTime(item.target?.updated_at || item.created_at)),
          ),
        ),
      );
    }

    function IssueCard({ item, t, onOpen, onEdit, onComment, onSubtask }) {
      const status = String(item.status || '');
      const closed = item.is_closed || status === 'Closed' || status === '已关闭';
      const d = item.discussion || {};
      const latest = (d.latest_notes || []).slice(-1)[0];
      const noteText = typeof latest === 'string' ? latest : latest?.notes || latest?.note || '';
      const roleBadge = (r) => (r === 'assigned' ? t('roleAssigned') : r === 'watched' ? t('roleWatched') : r === 'reported' ? t('roleReported') : r);
      const spent = Number(item.spent_hours);
      return h('div', {
        style: { padding: '10px 0', borderBottom: '1px solid var(--dsw-alias-border-l1)', display: 'flex', flexDirection: 'column', gap: 6 },
      },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8 } },
          h('div', { style: { minWidth: 0 } },
            h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-label-primary)', lineHeight: 1.5, wordBreak: 'break-word' } },
              onOpen
                ? h('button', {
                  type: 'button', onClick: () => onOpen(item), title: t('issueOpenDetail'),
                  style: { ...inlineLinkButtonStyle, fontSize: 13, color: 'var(--dsw-alias-label-primary)' },
                },
                  h('span', { style: { color: 'var(--dsw-alias-brand-primary)' } }, '#' + item.id),
                  ' ',
                  item.subject || '')
                : h(React.Fragment, null, '#' + item.id, ' ', item.subject || '')),
            h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', display: 'flex', flexWrap: 'wrap', gap: '2px 10px' } },
              h('span', null, (item.project_name || item.project || '-') + (item.tracker ? ' · ' + item.tracker : '')),
              h('span', null, t('versionFilter') + ': ' + (item.fixed_version || '—')),
              h('span', null, t('created') + ': ' + formatTime(item.created_on)),
              h('span', null, t('updated') + ': ' + formatTime(item.updated_on)),
              h('span', null, t('assignee') + ': ' + (item.assigned_to || '-')),
              Number.isFinite(spent) && spent > 0 ? h('span', null, t('spentHours') + ': ' + spent + 'h') : null,
            ),
          ),
          h('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end', flex: 'none' } },
            h(Badge, { text: status, tone: closed ? undefined : 'warn' }),
            (item.roles || []).map((r, i) => h(Badge, { key: i, text: roleBadge(r) })),
            d.new_notes_count > 0 ? h(Badge, { text: t('newNotes') + ' ' + d.new_notes_count, tone: 'warn' }) : null,
          ),
        ),
        noteText ? h('div', {
          style: {
            fontSize: 11, color: 'var(--dsw-alias-label-secondary)', background: 'var(--dsw-alias-bg-layer-2)',
            borderRadius: 8, padding: '6px 8px', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          },
        }, (latest?.user ? latest.user + ': ' : '') + String(noteText).slice(0, 180)) : null,
        (onComment || onEdit || onSubtask) ? h('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
          onComment ? h(SmallButton, { onClick: () => onComment(item), title: t('writeComment') + ' #' + item.id }, t('writeComment')) : null,
          onEdit ? h(SmallButton, { onClick: () => onEdit(item), title: t('writeEdit') + ' #' + item.id }, t('writeEdit')) : null,
          onSubtask ? h(SmallButton, { onClick: () => onSubtask(item), title: t('writeSubtask') + ' #' + item.id }, t('writeSubtask')) : null,
        ) : null,
      );
    }

    function GitlabPane({ t }) {
      const store = useWorkbench();
      const [role, setRole] = useState('all');
      const g = store.data?.gitlab;
      const loading = !g && !store.error;
      const sectionError = g && g.ok === false ? (g.error || t('error')) : null;
      const counts = g?.counts || {};
      const allMrs = Array.isArray(g?.mergeRequests) ? g.mergeRequests : [];
      const mrItems = role === 'all' ? allMrs : allMrs.filter((item) => Array.isArray(item.roles) && item.roles.includes(role));
      const todoItems = Array.isArray(g?.todos) ? g.todos : [];
      const todoTotal = Number.isInteger(counts.todos_pending) ? counts.todos_pending : todoItems.length;
      const busy = store.loading === true || store.refreshing === true;
      const reload = () => { workbench.refreshNow().catch(() => {}); };

      if (loading) return h(Line, null, t('loading'));
      if (sectionError) {
        return h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 } },
          h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)' } }, t('error') + ': ' + sectionError),
          h(SmallButton, { onClick: reload, disabled: busy }, busy ? t('refreshing') : t('retry')));
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap' } },
          h(Stat, { label: t('countAssigned'), value: counts.assigned ?? '-', tone: (counts.assigned || 0) > 0 ? 'warn' : undefined }),
          h(Stat, { label: t('countReviewer'), value: counts.reviewer ?? '-', tone: (counts.reviewer || 0) > 0 ? 'warn' : undefined }),
          h(Stat, { label: t('countAuthor'), value: counts.author ?? '-' }),
          h(Stat, { label: t('countPending'), value: todoTotal, tone: todoTotal > 0 ? 'warn' : undefined }),
        ),

        h(Section, {
          title: t('myMrs'),
          extra: h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
            ...[['all', t('roleAll')], ['assigned', t('roleAssigned')], ['reviewer', t('roleReviewer')], ['author', t('roleAuthor')]].map(([v, label]) =>
              h(PillButton, { key: v, active: role === v, onClick: () => setRole(v) }, label)),
            h(SmallButton, { onClick: reload, disabled: busy }, busy ? t('refreshing') : t('refresh')),
          ),
        },
          mrItems.length === 0 ? h(Line, null, t('empty')) :
            h('div', null, ...mrItems.map((item, i) => h(MrCard, { key: item.project_id + '-' + item.iid + '-' + i, item, t }))),
        ),

        h(Section, {
          title: t('todos'),
          extra: h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
            h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, t('total', { n: todoTotal })),
            h(SmallButton, { onClick: reload, disabled: busy }, busy ? t('refreshing') : t('refresh')),
          ),
        },
          todoItems.length === 0 ? h(Line, null, t('empty')) :
            h('div', null, ...todoItems.map((todo) => h(TodoCard, { key: todo.id, item: todo, t }))),
        ),
      );
    }

    let filterOptionsCache = { key: '', at: 0, data: null };

    function RedminePane({ t, detailRequest, onDetailRequestHandled }) {
      const store = useWorkbench();
      const [role, setRole] = useState('all');
      const [since, setSince] = useState('24h');
      const [status, setStatus] = useState('open');
      const [version, setVersion] = useState('');
      const [options, setOptions] = useState(() => filterOptionsCache.data);
      const [optionsError, setOptionsError] = useState(null);
      const [filtered, setFiltered] = useState({ loading: false, data: null, error: null });
      const [filterRetry, setFilterRetry] = useState(0);
      const [writeNotice, setWriteNotice] = useState(null);
      const [writeDialog, setWriteDialog] = useState(null);
      const notify = useCallback((text) => {
        if (text) setWriteNotice({ id: Date.now() + Math.random(), text: String(text) });
      }, []);
      useEffect(() => {
        if (!writeNotice) return undefined;
        const timer = setTimeout(() => setWriteNotice(null), 5000);
        return () => clearTimeout(timer);
      }, [writeNotice]);
      useEffect(() => {
        if (!detailRequest?.item) return;
        setWriteDialog({ type: 'detail', item: detailRequest.item });
        onDetailRequestHandled?.();
      }, [detailRequest]);
      const r = store.data?.redmine;
      const baseIssues = Array.isArray(r?.issues) ? r.issues : [];
      const baseUpdates = Array.isArray(r?.updates) ? r.updates : [];
      const projectIds = [...new Set([...baseIssues, ...baseUpdates]
        .map((item) => item?.project_id)
        .filter((id) => id !== undefined && id !== null))]
        .sort((a, b) => Number(a) - Number(b))
        .join(',');
      const ready = Boolean(r && r.ok);
      const filtersActive = status !== 'open' || version !== '';
      // 角色筛选（我报告的问题等）与状态/目标版本筛选都需要服务端按角色查询；
      // 默认“全部 + 未关闭 + 全部版本”直接复用 store 的 overview 聚合数据。
      const needsFetch = role !== 'all' || filtersActive;

      // 载入状态下拉选项（状态来自 /issue_statuses.json；目标版本来自我的问题所在项目）。
      useEffect(() => {
        if (!ready) return undefined;
        const cached = filterOptionsCache.data && filterOptionsCache.key === projectIds
          && (Date.now() - filterOptionsCache.at < 10 * 60 * 1000);
        if (cached) {
          setOptions(filterOptionsCache.data);
          setOptionsError(null);
          return undefined;
        }
        let cancelled = false;
        callHost('redmine', { action: 'filter_options', projects: projectIds, instance: 'all' })
          .then((res) => {
            const data = {
              statuses: Array.isArray(res?.meta?.statuses) ? res.meta.statuses : [],
              versions: Array.isArray(res?.meta?.versions) ? res.meta.versions : (Array.isArray(res?.items) ? res.items : []),
            };
            filterOptionsCache = { key: projectIds, at: Date.now(), data };
            if (!cancelled) { setOptions(data); setOptionsError(null); }
          })
          .catch((error) => { if (!cancelled) setOptionsError(error?.message || String(error)); });
        return () => { cancelled = true; };
      }, [ready, projectIds]);

      // 角色/状态/目标版本筛选需要服务端查询（每个角色只取自己的 top10，避免被“全部”挤出）。
      useEffect(() => {
        if (!needsFetch) {
          setFiltered({ loading: false, data: null, error: null });
          return undefined;
        }
        let cancelled = false;
        setFiltered((prev) => ({ loading: true, data: prev.data, error: null }));
        const common = {
          role, status_id: status, include_notes: true, limit: 10, instance: 'all',
          ...(version !== '' ? { fixed_version_id: version } : {}),
        };
        Promise.all([
          callHost('redmine', { action: 'my_issues', ...common }),
          callHost('redmine', { action: 'my_updates', ...common, since: '7d' }),
        ]).then(([issues, updates]) => {
          if (!cancelled) setFiltered({ loading: false, data: { issues, updates }, error: null });
        }).catch((error) => {
          if (!cancelled) setFiltered({ loading: false, data: null, error: error?.message || String(error) });
        });
        return () => { cancelled = true; };
      }, [needsFetch, role, status, version, store.tick, filterRetry]);

      const loading = !r && !store.error;
      const sectionError = r && r.ok === false ? (r.error || t('error')) : null;
      const filterError = needsFetch ? filtered.error : null;
      const filterFailed = needsFetch && filterError && !filtered.data;
      const filterLoading = needsFetch && filtered.loading;
      const activeIssues = needsFetch ? filtered.data?.issues : null;
      const activeUpdates = needsFetch ? filtered.data?.updates : null;
      const counts = activeIssues?.counts ?? (needsFetch ? {} : (r?.counts || {}));
      const rawIssues = activeIssues?.items ?? (needsFetch ? [] : baseIssues);
      const rawUpdates = activeUpdates?.items ?? (needsFetch ? [] : baseUpdates);
      const issueItems = role === 'all' ? rawIssues : rawIssues.filter((item) => Array.isArray(item.roles) && item.roles.includes(role));
      const cutoff = since === '24h' ? Date.now() - 24 * 60 * 60 * 1000 : 0;
      const updateItems = rawUpdates
        .filter((item) => role === 'all' || (Array.isArray(item.roles) && item.roles.includes(role)))
        .filter((item) => cutoff === 0 || (Date.parse(item.updated_on ?? '') || 0) >= cutoff);
      const busy = store.loading === true || store.refreshing === true;
      const reload = () => { workbench.refreshNow().catch(() => {}); };

      const baseStatusOptions = [
        { value: 'open', label: t('statusOpen') },
        { value: '*', label: t('statusAll') },
        { value: 'closed', label: t('statusClosed') },
      ];
      const statusOptions = [...baseStatusOptions];
      for (const item of (options?.statuses || [])) {
        const value = String(item.id);
        if (!statusOptions.some((option) => option.value === value)) {
          statusOptions.push({ value, label: item.name + (item.is_closed ? ' · ' + t('statusClosed') : '') });
        }
      }
      if (!statusOptions.some((option) => option.value === status)) statusOptions.push({ value: status, label: status });
      const versionOptions = [
        { value: '', label: t('versionAll') },
        { value: '!*', label: t('versionNone') },
        ...(options?.versions || []).map((item) => ({
          value: String(item.id),
          label: `${item.project ? item.project + ' · ' : ''}${item.name}${item.status && item.status !== 'open' ? ` (${item.status})` : ''}`,
        })).filter((option, index, list) => list.findIndex((other) => other.value === option.value) === index),
      ];
      if (!versionOptions.some((option) => option.value === version)) versionOptions.push({ value: version, label: version });

      const filterSelectStyle = {
        border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 6, padding: '2px 6px',
        background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)',
        fontSize: 11, maxWidth: 220, cursor: 'pointer',
      };
      const filterLabelStyle = { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--dsw-alias-label-secondary)' };
      const filterBar = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center' } },
        h('label', { style: filterLabelStyle },
          h('span', null, t('statusFilter')),
          h('select', {
            value: status, 'aria-label': t('statusFilter'), style: filterSelectStyle,
            onChange: (event) => setStatus(event.target.value),
          }, ...statusOptions.map((option) => h('option', { key: option.value, value: option.value }, option.label))),
        ),
        h('label', { style: filterLabelStyle },
          h('span', null, t('versionFilter')),
          h('select', {
            value: version, 'aria-label': t('versionFilter'), style: filterSelectStyle,
            onChange: (event) => setVersion(event.target.value),
          }, ...versionOptions.map((option) => h('option', { key: option.value, value: option.value }, option.label))),
        ),
        filterLoading ? h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, t('filtering')) : null,
        optionsError ? h('span', {
          style: { fontSize: 11, color: 'var(--dsw-alias-state-warn-primary)' },
          title: optionsError,
        }, t('filterOptionsError')) : null,
      );

      if (loading) return h(Line, null, t('loading'));
      if (sectionError) {
        return h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 8 } },
          h(WeekTimePanel, { t, tick: store.tick, instance: 'all', onNotice: notify }),
          h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 } },
            h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)' } }, t('error') + ': ' + sectionError),
            h(SmallButton, { onClick: reload, disabled: busy }, busy ? t('refreshing') : t('retry'))));
      }

      const retryFilter = () => { setFilterRetry((n) => n + 1); };
      const openIssueDialog = (type, item) => {
        if (type === 'subtask') setWriteDialog({ type, parent: item });
        else setWriteDialog({ type, item });
      };
      const writeBar = h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' }, title: t('writeHint') }, t('writeActions')),
        h(SmallButton, { onClick: () => setWriteDialog({ type: 'create' }), title: t('writeHint') }, t('writeNewIssue')),
        h(SmallButton, { onClick: () => setWriteDialog({ type: 'wiki' }), title: t('writeHint') }, t('writeWiki')),
        h(SmallButton, { onClick: () => setWriteDialog({ type: 'more' }), title: t('writeHint') }, t('writeMore')),
      );
      const noticeNode = writeNotice
        ? h('div', {
          role: 'status', 'aria-live': 'polite',
          style: {
            fontSize: 12, lineHeight: 1.5, padding: '6px 9px', borderRadius: 8,
            border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-2)',
            color: 'var(--dsw-alias-state-success-primary)', wordBreak: 'break-word',
          },
        }, writeNotice.text)
        : null;
      const dialogs = writeDialog === null ? null : (() => {
        if (writeDialog.type === 'detail') {
          return h(IssueDetailDialog, {
            key: 'detail-' + writeDialog.item.id,
            t,
            item: writeDialog.item,
            onClose: () => setWriteDialog(null),
            onEdit: (issue) => setWriteDialog({ type: 'edit', item: issue }),
            onOpenIssue: (related) => setWriteDialog({ type: 'detail', item: related }),
          });
        }
        if (writeDialog.type === 'create' || writeDialog.type === 'subtask') {
          return h(IssueCreateDialog, {
            key: writeDialog.type === 'subtask' ? 'subtask-' + writeDialog.parent.id : 'new-issue',
            t,
            parent: writeDialog.parent,
            onClose: () => setWriteDialog(null),
            onDone: (result) => {
              const id = result?.items?.[0]?.id;
              setWriteDialog(null);
              notify(t('issueCreateSuccess', { id: id ?? '?' }));
              reload();
            },
          });
        }
        if (writeDialog.type === 'edit') {
          return h(IssueEditDialog, {
            key: 'edit-' + writeDialog.item.id,
            t,
            item: writeDialog.item,
            onClose: () => setWriteDialog(null),
            onDone: () => {
              setWriteDialog(null);
              notify(t('issueUpdateSuccess', { id: writeDialog.item.id }));
              reload();
            },
          });
        }
        if (writeDialog.type === 'comment') {
          return h(CommentDialog, {
            key: 'comment-' + writeDialog.item.id,
            t,
            item: writeDialog.item,
            onClose: () => setWriteDialog(null),
            onDone: () => {
              setWriteDialog(null);
              notify(t('issueCommentSuccess', { id: writeDialog.item.id }));
              reload();
            },
          });
        }
        if (writeDialog.type === 'wiki') {
          return h(WikiEditorDialog, {
            key: 'wiki-editor',
            t,
            onClose: () => setWriteDialog(null),
            onDone: () => {
              setWriteDialog(null);
              notify(t('wikiSaved'));
            },
          });
        }
        if (writeDialog.type === 'more') {
          return h(RelationChecklistDialog, {
            key: 'relation-checklist',
            t,
            initialIssue: writeDialog.item,
            initialMode: writeDialog.mode || 'relation',
            onClose: () => setWriteDialog(null),
            onDone: () => {
              setWriteDialog(null);
              notify(t('relationCreateSuccess'));
              reload();
            },
            onNotice: notify,
          });
        }
        return null;
      })();
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        noticeNode,
        writeBar,
        h(WeekTimePanel, {
          t, tick: store.tick, instance: 'all', onNotice: notify,
          onIssueOpen: (entry) => {
            if (entry?.issue_id) setWriteDialog({ type: 'detail', item: { id: entry.issue_id, instance: entry.instance, subject: entry.issue_subject, web_url: entry.issue_url } });
          },
        }),
        filterBar,
        filterFailed
          ? h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 } },
            h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)' } }, t('error') + ': ' + filterError),
            h(SmallButton, { onClick: retryFilter, disabled: filterLoading }, filterLoading ? t('filtering') : t('retry')))
          : null,
        filterError && filtered.data
          ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-state-error-primary)' } }, t('error') + ': ' + filterError)
          : null,
        filterFailed ? null : h(React.Fragment, null,
          h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap' } },
            role === 'all'
              ? h(React.Fragment, null,
                h(Stat, { label: t('countAssigned'), value: counts.assigned ?? '-', tone: (counts.assigned || 0) > 0 ? 'warn' : undefined }),
                h(Stat, { label: t('countWatched'), value: counts.watched ?? '-' }),
                h(Stat, { label: t('countReported'), value: counts.reported ?? '-' }),
              )
              : h(Stat, {
                label: role === 'assigned' ? t('roleAssigned') : role === 'watched' ? t('roleWatched') : t('roleReported'),
                value: counts[role] ?? '-',
              }),
          ),

          h(Section, {
            title: t('myIssues'),
            extra: h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
              ...[['all', t('roleAll')], ['assigned', t('roleAssigned')], ['watched', t('roleWatched')], ['reported', t('roleReported')]].map(([v, label]) =>
                h(PillButton, { key: v, active: role === v, onClick: () => setRole(v) }, label)),
              h(SmallButton, { onClick: reload, disabled: busy || filterLoading }, busy || filterLoading ? t('refreshing') : t('refresh')),
            ),
          },
            filterLoading && !filtered.data ? h(Line, null, t('filtering'))
              : (issueItems.length === 0 ? h(Line, null, t('empty')) :
                h('div', null, ...issueItems.map((item) => h(IssueCard, {
                  key: (item.instance || '') + '-' + item.id, item, t,
                  onOpen: (it) => openIssueDialog('detail', it),
                  onComment: (it) => openIssueDialog('comment', it),
                  onEdit: (it) => openIssueDialog('edit', it),
                  onSubtask: (it) => openIssueDialog('subtask', it),
                })))),
          ),

          h(Section, {
            title: t('myUpdates'),
            extra: h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
              ...[['24h', t('since24h')], ['7d', t('since7d')]].map(([v, label]) =>
                h(PillButton, { key: v, active: since === v, onClick: () => setSince(v) }, label)),
              h(SmallButton, { onClick: reload, disabled: busy || filterLoading }, busy || filterLoading ? t('refreshing') : t('refresh')),
            ),
          },
            filterLoading && !filtered.data ? h(Line, null, t('filtering'))
              : (updateItems.length === 0 ? h(Line, null, t('empty')) :
                h('div', null, ...updateItems.map((item) => h(IssueCard, {
                  key: 'u-' + (item.instance || '') + '-' + item.id, item, t,
                  onOpen: (it) => openIssueDialog('detail', it),
                  onComment: (it) => openIssueDialog('comment', it),
                  onEdit: (it) => openIssueDialog('edit', it),
                  onSubtask: (it) => openIssueDialog('subtask', it),
                })))),
          ),
        ),
        dialogs,
      );
    }

    const SETUP_PLATFORM_FIELDS = [
      { id: 'redmine', title: 'Redmine', fields: [
        { key: 'baseUrl', labelKey: 'setupBaseUrl', kind: 'url' },
        { key: 'apiKey', labelKey: 'setupApiKey', kind: 'secret' },
      ] },
      { id: 'gitlab', title: 'GitLab', fields: [
        { key: 'baseUrl', labelKey: 'setupBaseUrl', kind: 'url' },
        { key: 'token', labelKey: 'setupToken', kind: 'secret' },
      ] },
      { id: 'license', title: 'License', fields: [
        { key: 'baseUrl', labelKey: 'setupBaseUrl', kind: 'url' },
        { key: 'apiKey', labelKey: 'setupApiKey', kind: 'secret' },
      ] },
      { id: 'metersphere', title: 'MeterSphere', fields: [
        { key: 'baseUrl', labelKey: 'setupBaseUrl', kind: 'url' },
        { key: 'accessKey', labelKey: 'setupAccessKey', kind: 'secret' },
        { key: 'secretKey', labelKey: 'setupSecretKey', kind: 'secret' },
      ] },
      { id: 'openstack', title: 'OpenStack', fields: [
        { key: 'authUrl', labelKey: 'setupAuthUrl', kind: 'url' },
        { key: 'username', labelKey: 'setupUsername', kind: 'text' },
        { key: 'password', labelKey: 'setupPassword', kind: 'secret' },
        { key: 'projectName', labelKey: 'setupProjectName', kind: 'text' },
      ] },
    ];

    function initialSetupForm(setup) {
      const platforms = setup?.platforms || {};
      const base = (id, fallback) => (platforms[id]?.baseUrl || fallback);
      return {
        redmine: { baseUrl: base('redmine', 'https://redmine.scutech.com/redmine'), apiKey: '' },
        gitlab: { baseUrl: base('gitlab', 'https://gitlab.scutech.com'), token: '' },
        license: { baseUrl: base('license', 'https://license.scutech.com'), apiKey: '' },
        metersphere: { baseUrl: base('metersphere', 'https://metersphere.scutech.com'), accessKey: '', secretKey: '' },
        openstack: {
          authUrl: base('openstack', 'http://openstack.scutech.com:5000/v3'),
          username: '', password: '', projectName: '',
        },
      };
    }

    function SetupWizard({ t, setup, canCancel, onSaved, onCancel }) {
      const initial = setup?.required === true;
      const [form, setForm] = useState(() => initialSetupForm(setup));
      const [clear, setClear] = useState({});
      const [saving, setSaving] = useState(false);
      const [error, setError] = useState(null);
      const canSave = setup?.canSave !== false;

      const updateField = (id, key, value) => {
        setForm((prev) => ({ ...prev, [id]: { ...prev[id], [key]: value } }));
      };

      const submit = async (event) => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (saving || !canSave) return;
        setSaving(true);
        setError(null);
        try {
          const clearIds = Object.keys(clear).filter((id) => clear[id] === true);
          const result = await callHost('setup', { platforms: form, clear: clearIds });
          await onSaved(result);
        } catch (err) {
          setError(err?.message || String(err));
        } finally {
          setSaving(false);
        }
      };

      const inputStyle = {
        width: '100%', boxSizing: 'border-box', border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 6, padding: '5px 8px', background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)', fontSize: 12,
      };
      const saveStyle = {
        border: '1px solid var(--dsw-alias-brand-primary)', borderRadius: 8, padding: '5px 12px',
        background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-brand-primary)',
        fontSize: 12, fontWeight: 600, cursor: (saving || !canSave) ? 'default' : 'pointer',
        opacity: (saving || !canSave) ? 0.6 : 1,
      };

      return h('div', {
        style: {
          height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0,
          background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: 13,
        },
      },
        h('div', {
          style: {
            padding: '14px 16px', borderBottom: '1px solid var(--dsw-alias-border-l1)',
            display: 'flex', alignItems: 'center', gap: 8,
          },
        },
          h('span', { style: { color: 'var(--dsw-alias-brand-primary)', display: 'inline-flex' } }, h(Icon, { size: 18 })),
          h('div', { style: { minWidth: 0 } },
            h('div', { style: { fontSize: 15, fontWeight: 700 } }, initial ? t('setupTitle') : t('setupUpdateTitle')),
            h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginTop: 2, lineHeight: 1.55 } },
              initial ? t('setupDesc') : t('setupUpdateDesc')),
          ),
        ),
        h('form', {
          onSubmit: submit,
          style: { flex: 1, minHeight: 0, overflow: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 },
        },
          !canSave
            ? h('div', {
              role: 'alert',
              style: {
                border: '1px solid var(--dsw-alias-state-warn-primary)', borderRadius: 8, padding: '6px 10px',
                fontSize: 12, color: 'var(--dsw-alias-state-warn-primary)',
              },
            }, t('setupNoStore'))
            : null,
          error
            ? h('div', {
              role: 'alert',
              style: {
                border: '1px solid var(--dsw-alias-state-error-primary)', borderRadius: 8, padding: '6px 10px',
                fontSize: 12, color: 'var(--dsw-alias-state-error-primary)', wordBreak: 'break-word',
              },
            }, t('error') + ': ' + error)
            : null,
          ...SETUP_PLATFORM_FIELDS.map((platform) => {
            const configured = setup?.platforms?.[platform.id]?.configured === true;
            const record = setup?.platforms?.[platform.id]?.record === true;
            const clearing = clear[platform.id] === true;
            return h(Section, {
              key: platform.id,
              title: platform.title,
              extra: h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' } },
                h(Badge, {
                  text: configured ? (record ? t('setupConfigured') : t('setupConfiguredExternal')) : t('setupNotConfigured'),
                  tone: configured ? 'ok' : 'warn',
                }),
                configured && record
                  ? h('label', {
                    style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
                    title: t('setupClearHint'),
                  },
                    h('input', {
                      type: 'checkbox', checked: clearing,
                      onChange: (event) => setClear((prev) => ({ ...prev, [platform.id]: event.target.checked })),
                    }),
                    t('setupClear'))
                  : null,
              ),
            },
              ...platform.fields.map((field) => h('label', {
                key: field.key,
                style: { display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
              },
                h('span', null, t(field.labelKey)),
                h('input', {
                  type: field.kind === 'secret' ? 'password' : (field.kind === 'url' ? 'url' : 'text'),
                  value: form[platform.id]?.[field.key] ?? '',
                  disabled: clearing || saving,
                  placeholder: field.kind === 'secret'
                    ? (configured ? (record ? t('setupKeepPlaceholder') : t('setupKeepExternalPlaceholder')) : t('setupOptional'))
                    : '',
                  autoComplete: field.kind === 'secret' ? 'new-password' : 'off',
                  spellCheck: false,
                  'aria-label': platform.title + ' ' + t(field.labelKey),
                  onChange: (event) => updateField(platform.id, field.key, event.target.value),
                  style: inputStyle,
                })),
              ),
            );
          }),
          h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6 } }, t('setupStorageNote')),
          h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6 } }, t('setupClearAllHint')),
          h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center', paddingTop: 2 } },
            canCancel ? h(SmallButton, { onClick: onCancel, disabled: saving }, t('setupCancel')) : null,
            h('button', { type: 'submit', disabled: saving || !canSave, style: saveStyle },
              saving ? t('setupSaving') : t('setupSave')),
          ),
        ),
      );
    }

    function updateReasonText(t, reason) {
      if (reason === 'manager-unavailable') return t('updateReasonManagerUnavailable');
      if (reason === 'not-installed') return t('updateReasonNotInstalled');
      return t('updateReasonNotUpdatable');
    }

    function UpdateNotice({ t, state, onCheck, onApply, onDismiss, onReload }) {
      if (!state) return null;
      const { status, data, error } = state;
      const release = data?.release;
      const tone = status === 'error'
        ? { border: 'var(--dsw-alias-state-error-primary)', color: 'var(--dsw-alias-state-error-primary)' }
        : (status === 'up-to-date' || status === 'done' || status === 'restart')
          ? { border: 'var(--dsw-alias-state-success-primary)', color: 'var(--dsw-alias-state-success-primary)' }
          : status === 'available'
            ? { border: 'var(--dsw-alias-state-warn-primary)', color: 'var(--dsw-alias-state-warn-primary)' }
            : { border: 'var(--dsw-alias-border-l1)', color: 'var(--dsw-alias-brand-primary)' };
      let title;
      if (status === 'checking') title = t('updateChecking');
      else if (status === 'applying') title = t('updateApplying');
      else if (status === 'up-to-date') title = t('updateUpToDate', { version: data?.latestVersion || '' });
      else if (status === 'available') title = t('updateAvailable', { version: data?.latestVersion || '', current: data?.currentVersion || '' });
      else if (status === 'done') title = t('updateApplied', { version: data?.installedVersion || data?.latestVersion || '' });
      else if (status === 'restart') title = t('updateRestartRequired');
      else title = t('updateFailed');
      const busy = status === 'checking' || status === 'applying';
      const actions = [];
      if (status === 'available' && data?.canSelfUpdate === true) {
        actions.push(h(SmallButton, { key: 'apply', onClick: onApply, disabled: busy }, t('updateApply')));
      }
      if (status === 'done') actions.push(h(SmallButton, { key: 'reload', onClick: onReload }, t('updateReload')));
      if (status === 'error') actions.push(h(SmallButton, { key: 'retry', onClick: onCheck, disabled: busy }, t('updateRetry')));
      if (!busy) actions.push(h(SmallButton, { key: 'dismiss', onClick: onDismiss }, t('updateDismiss')));
      return h('div', {
        role: 'status', 'aria-live': 'polite',
        style: {
          border: '1px solid ' + tone.border, borderRadius: 10, padding: '8px 10px',
          background: 'var(--dsw-alias-bg-layer-1)', display: 'flex', flexDirection: 'column', gap: 6,
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
          h('span', { style: { fontSize: 12, fontWeight: 600, color: tone.color } }, title),
          actions.length > 0 ? h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, ...actions) : null,
        ),
        status === 'available'
          ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6 } },
            data?.canSelfUpdate === true ? t('updateApplyHint') : updateReasonText(t, data?.autoUpdateReason))
          : null,
        (status === 'available' || status === 'applying') && release?.notes
          ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6, whiteSpace: 'pre-wrap', maxHeight: 120, overflow: 'auto' } },
            t('updateNotes') + ':\n' + release.notes)
          : null,
        status === 'applying'
          ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6 } }, t('updateApplyHint'))
          : null,
        status === 'error'
          ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6, wordBreak: 'break-word' } },
            String(error || t('updateApplyFailed')))
          : null,
        status === 'available' && release?.pageUrl
          ? h('div', { style: { fontSize: 11, lineHeight: 1.6 } }, h(Link, { href: release.pageUrl }, t('updateReleasePage')))
          : null,
      );
    }

    function Panel(props) {
      const ctx = props?.ctx;
      const { t } = useLocale(ctx);
      const store = useWorkbench();
      const [tab, setTab] = useState('gitlab');
      const [setupStatus, setSetupStatus] = useState(null);
      const [setupOpen, setSetupOpen] = useState(false);
      const [healthError, setHealthError] = useState(null);
      const [updateState, setUpdateState] = useState(null);
      const [detailRequest, setDetailRequest] = useState(null);

      useEffect(() => {
        let cancelled = false;
        (async () => {
          let status = null;
          try {
            const health = await callHost('health');
            if (cancelled) return;
            status = health?.setup ?? { required: false, platforms: {} };
            setSetupStatus(status);
            setHealthError(null);
          } catch (error) {
            if (cancelled) return;
            setHealthError(error?.message || String(error));
            setSetupStatus({ required: false, platforms: {}, canSave: false });
          }
          if (cancelled || status?.required === true) return;
          const current = workbench.getState();
          const age = current.lastFetchedAt ? Date.now() - Date.parse(current.lastFetchedAt) : Infinity;
          if (!(age < 30000)) workbench.refreshNow().catch(() => {});
        })();
        return () => { cancelled = true; };
      }, []);

      const handleSetupSaved = (result) => {
        const nextStatus = result?.setup ?? { required: false, platforms: {} };
        // 凭据变化后丢弃本周工时缓存，避免短暂展示旧账号数据；看板重新加载后会重新请求。
        weekTimeCache = null;
        setSetupStatus(nextStatus);
        setSetupOpen(false);
        setHealthError(null);
        if (nextStatus.required !== true) workbench.refreshNow().catch(() => {});
      };

      const openSetup = async () => {
        try {
          const health = await callHost('health');
          if (health?.setup) setSetupStatus(health.setup);
          setHealthError(null);
        } catch (error) {
          setHealthError(error?.message || String(error));
        }
        setSetupOpen(true);
      };

      if (setupStatus === null) {
        return h('div', {
          style: {
            height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-secondary)', fontSize: 12,
          },
        }, t('setupChecking'));
      }
      if (setupStatus.required === true || setupOpen === true) {
        return h(SetupWizard, {
          key: setupStatus.required === true ? 'initial' : 'update',
          t,
          setup: setupStatus,
          canCancel: setupStatus.required !== true,
          onSaved: handleSetupSaved,
          onCancel: () => setSetupOpen(false),
        });
      }

      const settings = store.settings || { autoRefresh: false, intervalMin: 5, desktopNotify: false };
      const newEvents = Array.isArray(store.newEvents) ? store.newEvents : [];
      const lastRefresh = store.lastFetchedAt ? new Date(store.lastFetchedAt) : null;
      const openRedmineIssue = (issue) => {
        if (!issue || issue.id === undefined || issue.id === null) return;
        setTab('redmine');
        setDetailRequest({ id: Date.now() + Math.random(), item: issue });
      };
      const timeOptions = { hour: '2-digit', minute: '2-digit' };
      const nextText = settings.autoRefresh && store.nextRefreshAt
        ? t('nextRefresh', { time: new Date(store.nextRefreshAt).toLocaleTimeString([], timeOptions) })
        : '';
      const notifyBlocked = store.notifyPermission === 'denied' || store.notifyPermission === 'unsupported';
      const notifyNeedsAuto = !notifyBlocked && settings.autoRefresh !== true;
      const busy = store.loading === true || store.refreshing === true;

      const checkUpdate = async () => {
        setUpdateState({ status: 'checking' });
        try {
          const result = await callHost('update', { action: 'check' });
          setUpdateState({ status: result?.updateAvailable ? 'available' : 'up-to-date', data: result });
        } catch (error) {
          setUpdateState({ status: 'error', error: error?.message || String(error) });
        }
      };

      const applyUpdateFromBanner = async () => {
        const data = updateState?.data;
        if (!data || data.updateAvailable !== true) return;
        const target = data.latestVersion;
        setUpdateState({ status: 'applying', data });
        let result = null;
        let requestError = null;
        try {
          result = await callHost('update', { action: 'apply', version: target });
        } catch (error) {
          requestError = error;
        }
        let confirmed = false;
        for (let attempt = 0; attempt < 8; attempt += 1) {
          try {
            const health = await callHost('health');
            if (health?.plugin?.version === target) { confirmed = true; break; }
          } catch { /* 插件重载期间健康检查可能短暂不可用 */ }
          await new Promise((resolve) => setTimeout(resolve, 600));
        }
        if (confirmed) {
          const restart = result?.restartRequired === true;
          setUpdateState({ status: restart ? 'restart' : 'done', data: { ...data, installedVersion: target }, result });
          if (!restart && typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
            window.setTimeout(() => {
              try { window.location.reload(); } catch { /* ignore */ }
            }, 1500);
          }
          return;
        }
        if (result?.restartRequired === true) {
          setUpdateState({ status: 'restart', data: { ...data, installedVersion: target }, result });
          return;
        }
        const message = requestError?.message
          || result?.error?.message
          || (result && result.updated === false ? t('updateApplyFailed') : t('updateVerifyFailed'));
        setUpdateState({ status: 'error', data, error: message });
      };

      const reloadPage = () => {
        try { window.location.reload(); } catch { /* ignore */ }
      };

      const tabBtn = (id, label) => h('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': tab === id ? 'true' : 'false',
        onClick: () => setTab(id),
        style: {
          padding: '8px 14px', fontSize: 13, cursor: 'pointer',
          border: 'none', borderBottom: '2px solid ' + (tab === id ? 'var(--dsw-alias-brand-primary)' : 'transparent'),
          background: 'transparent',
          color: tab === id ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
          fontWeight: tab === id ? 600 : 400,
        },
      }, label);

      const selectStyle = {
        border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 6, padding: '2px 6px',
        background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)',
        fontSize: 12, cursor: settings.autoRefresh ? 'pointer' : 'default', opacity: settings.autoRefresh ? 1 : 0.55,
      };

      const refreshButton = h(SmallButton, {
        onClick: () => { workbench.refreshNow().catch(() => {}); },
        disabled: busy,
      }, busy ? t('refreshing') : t('refreshAll'));

      return h('div', {
        style: {
          height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0,
          background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
          fontSize: 13,
        },
      },
        h('div', {
          style: {
            padding: '14px 16px 0', borderBottom: '1px solid var(--dsw-alias-border-l1)',
            display: 'flex', flexDirection: 'column', gap: 8,
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              h('span', { style: { color: 'var(--dsw-alias-brand-primary)', display: 'inline-flex' } }, h(Icon, { size: 18 })),
              h('div', null,
                h('div', { style: { fontSize: 15, fontWeight: 700 } }, t('tabTitle')),
                h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginTop: 2 }, title: t('hintLong') }, t('hintShort')),
              ),
            ),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flex: 'none' } },
              h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } },
                t('lastRefresh') + ': ' + (lastRefresh ? lastRefresh.toLocaleTimeString([], timeOptions) : t('never'))),
              h(SmallButton, { onClick: () => { openSetup().catch(() => {}); }, disabled: busy, title: t('setupOpen') }, t('setupOpen')),
              refreshButton,
            ),
          ),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 12px' } },
            h(Toggle, {
              checked: settings.autoRefresh === true,
              onChange: (value) => workbench.updateSettings({ autoRefresh: value }),
              label: t('autoRefresh'),
            }),
            h('select', {
              value: settings.intervalMin,
              disabled: settings.autoRefresh !== true,
              'aria-label': t('intervalLabel'),
              onChange: (event) => workbench.updateSettings({ intervalMin: Number(event.target.value) }),
              style: selectStyle,
            }, ...INTERVALS.map((minutes) => h('option', { key: minutes, value: minutes }, t('minuteN', { n: minutes })))),
            settings.autoRefresh
              ? h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' }, title: t('autoRefreshTip') },
                [nextText, t('autoRefreshTipShort')].filter(Boolean).join(' · '))
              : null,
            h('span', { style: { width: 1, height: 12, background: 'var(--dsw-alias-border-l1)' } }),
            h(Toggle, {
              checked: settings.desktopNotify === true,
              disabled: notifyBlocked || settings.autoRefresh !== true,
              onChange: (value) => { workbench.setDesktopNotify(value).catch(() => {}); },
              label: t('desktopNotify'),
            }),
            notifyBlocked
              ? h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } },
                store.notifyPermission === 'denied' ? t('notifyDenied') : t('notifyUnsupported'))
              : (notifyNeedsAuto
                ? h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, t('notifyNeedsAuto'))
                : (settings.desktopNotify && store.notifyPermission === 'granted'
                  ? h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-state-success-primary)' } }, t('notifyOn'))
                  : null)),
            h('span', { style: { width: 1, height: 12, background: 'var(--dsw-alias-border-l1)' } }),
            h(SmallButton, {
              onClick: () => { checkUpdate().catch(() => {}); },
              disabled: busy || updateState?.status === 'checking' || updateState?.status === 'applying',
              title: t('updateCheck'),
            }, updateState?.status === 'checking'
              ? t('updateCheckingShort')
              : (updateState?.status === 'applying' ? t('updateApplyingShort') : t('updateCheck'))),
          ),
          h('div', { style: { display: 'flex', gap: 4 }, role: 'tablist' }, tabBtn('gitlab', t('gitlab')), tabBtn('redmine', t('redmine'))),
        ),

        h('div', { style: { flex: 1, minHeight: 0, overflow: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } },
          healthError
            ? h('div', {
              style: {
                border: '1px solid var(--dsw-alias-state-error-primary)', borderRadius: 8, padding: '6px 10px',
                fontSize: 12, color: 'var(--dsw-alias-state-error-primary)',
              },
            }, t('error') + ': ' + healthError)
            : null,
          store.error
            ? h('div', {
              style: {
                border: '1px solid var(--dsw-alias-state-error-primary)', borderRadius: 8, padding: '6px 10px',
                fontSize: 12, color: 'var(--dsw-alias-state-error-primary)',
              },
            }, t('error') + ': ' + store.error)
            : null,
          h(UpdateNotice, {
            t,
            state: updateState,
            onCheck: () => { checkUpdate().catch(() => {}); },
            onApply: () => { applyUpdateFromBanner().catch(() => {}); },
            onDismiss: () => setUpdateState(null),
            onReload: reloadPage,
          }),
          newEvents.length > 0
            ? h('div', {
              role: 'status',
              'aria-live': 'polite',
              style: {
                position: 'sticky', top: 0, zIndex: 2,
                border: '1px solid var(--dsw-alias-state-warn-primary)', borderRadius: 10, padding: '8px 10px',
                background: 'var(--dsw-alias-bg-layer-1)', display: 'flex', flexDirection: 'column', gap: 6,
              },
            },
              h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
                h('span', { style: { fontSize: 12, fontWeight: 600, color: 'var(--dsw-alias-state-warn-primary)' } },
                  t('newEventsCount', { n: newEvents.length })),
                h(SmallButton, { onClick: () => workbench.clearEvents() }, t('dismiss')),
              ),
              ...newEvents.slice(0, 4).map((event) => h('div', {
                key: event.id,
                style: { fontSize: 12, lineHeight: 1.55, wordBreak: 'break-word' },
              }, event.issueId !== undefined && event.issueId !== null
                ? h('button', {
                  type: 'button', style: inlineLinkButtonStyle,
                  title: t('issueOpenDetail'),
                  onClick: () => openRedmineIssue({ id: event.issueId, instance: event.instance, subject: event.subject, web_url: event.url }),
                }, formatEvent(event, t))
                : (event.url ? h(Link, { href: event.url }, formatEvent(event, t)) : formatEvent(event, t)))),
              newEvents.length > 4
                ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } },
                  t('moreEvents', { n: newEvents.length - 4 }))
                : null,
            )
            : null,
          tab === 'gitlab'
            ? h(GitlabPane, { key: 'gitlab', t })
            : h(RedminePane, {
              key: 'redmine', t, detailRequest,
              onDetailRequestHandled: () => setDetailRequest(null),
            }),
        ),
      );
    }

    function TitleChip(props) {
      const t = typeof props?.t === 'function' ? props.t : (k) => (ZH[k] ?? k);
      return h('span', null, t('tabTitle'));
    }

    function GuideIcon() {
      return h(Icon, { size: 16 });
    }

    let sidebarRightRef = null;

    function openOfficeTab(ctx) {
      // Native DSH right sidebar tab (registered through sidebarRightTabs).
      try {
        const right = sidebarRightRef || ctx?.get?.('sidebarRight');
        if (right && typeof right.openTab === 'function') { right.openTab(KIND); return true; }
      } catch { /* fall through */ }
      // Best-effort fallback for a host exposing betterSidebar's tab API.
      try {
        const sidebar = ctx?.get?.('betterSidebar');
        if (typeof sidebar?.openTab === 'function') {
          sidebar.openTab({ type: TAB_ID, id: TAB_ID, title: dictOf(ctx).tabTitle });
          return true;
        }
      } catch { /* ignore */ }
      try { console.warn('[office-info] 无法打开办公看板：sidebarRight.openTab 不可用'); } catch { /* ignore */ }
      return false;
    }

    function Launcher({ ctx, size }) {
      const { t } = useLocale(ctx);
      const store = useWorkbench();
      const [hover, setHover] = useState(false);
      const px = size ?? 28;
      const newCount = Array.isArray(store.newEvents) ? store.newEvents.length : 0;
      const pending = Number.isInteger(store.pendingTodos) ? store.pendingTodos : 0;
      const badge = newCount > 0 ? newCount : pending;
      const label = t('open')
        + (newCount > 0 ? ' · ' + t('newEvents') + ' ' + newCount : '')
        + (pending > 0 ? ' · ' + t('badgePending', { n: pending }) : '');
      return h('button', {
        type: 'button',
        title: label,
        'aria-label': label,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        onClick: () => { openOfficeTab(ctx); },
        style: {
          position: 'relative',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: px, height: px, padding: 0, borderRadius: 8, cursor: 'pointer',
          border: '1px solid ' + (hover ? 'var(--dsw-alias-border-l1)' : 'transparent'),
          background: hover ? 'var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2))' : 'transparent',
          color: hover ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
        },
      },
        h(Icon, { size: px - 12 }),
        badge > 0
          ? h('span', {
            style: {
              position: 'absolute', top: -4, right: -4, minWidth: 16, height: 16,
              padding: '0 4px', boxSizing: 'border-box', borderRadius: 999, fontSize: 10,
              lineHeight: '14px', fontWeight: 700, textAlign: 'center', pointerEvents: 'none',
              border: '1px solid ' + (newCount > 0 ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-border-l1)'),
              background: 'var(--dsw-alias-bg-layer-2)',
              color: newCount > 0 ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-secondary)',
            },
          }, badge > 99 ? '99+' : String(badge))
          : null,
      );
    }

    function apply(ctx) {
      const locale = ctx.locale;
      if (locale && typeof locale.register === 'function') {
        ctx.effect(() => {
          const offs = Object.entries(DICTS).map(([lang, dict]) => locale.register(NS, lang, dict));
          return () => { for (const off of offs) { if (typeof off === 'function') off(); } };
        }, 'office-info: locale');
      }

      // Background auto-refresh + notification poller. Lives for the whole
      // page while the plugin is loaded, so alerts still arrive when the pane
      // is closed; the launcher badge shows the pending count.
      ctx.effect(() => workbench.attach(ctx), 'office-info: workbench poller');

      // Native right-sidebar tab type. The keyed body/title seats below draw
      // the pane; of the two sidebar systems present in some profiles, the
      // native one is used so there is exactly one Office tab.
      if (typeof ctx.inject === 'function') {
        ctx.inject(['sidebarRightTabs', 'sidebarRight'], (inner) => {
          sidebarRightRef = inner.sidebarRight ?? ctx.get?.('sidebarRight') ?? sidebarRightRef;
          const tabs = inner.sidebarRightTabs ?? ctx.get?.('sidebarRightTabs');
          if (!tabs || typeof tabs.register !== 'function') return;
          inner.effect(() => tabs.register({
            id: TAB_ID,
            kind: KIND,
            keepMounted: true,
            title: () => dictOf(ctx).tabTitle,
            guide: [{ id: 'office-info', order: 46, title: () => dictOf(ctx).tabTitle, description: () => dictOf(ctx).guideDesc, icon: GuideIcon }],
          }), 'office-info: sidebarRight tab type');
        });
      }

      // keyed tab body/title for native sidebar.right.pane.tab
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_ID,
        inject: () => ({ t: (k, p) => { const d = dictOf(ctx); let t = d[k] ?? ZH[k] ?? k; if (p) for (const [kk,v] of Object.entries(p)) t = t.replace('{'+kk+'}', String(v)); return t; } }),
      }, (p) => h(Panel, { ...p, ctx }))), 'office-info: pane body');

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: TAB_ID,
        inject: () => ({ t: (k) => dictOf(ctx)[k] ?? ZH[k] ?? k }),
      }, TitleChip)), 'office-info: pane title');

      // Session header launcher
      ctx.effect(() => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities',
        id: 'office-info:launcher',
        order: 6,
        locale: NS,
        label: () => dictOf(ctx).open,
      }, () => h(Launcher, { ctx }))), 'office-info: header launcher');

      // Left sidebar foot launcher
      ctx.effect(() => ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
        name: 'sidebar.footer.action',
        id: 'office-info:footer',
        order: 21,
        locale: NS,
        label: () => dictOf(ctx).open,
      }, () => h(Launcher, { ctx, size: 26 }))), 'office-info: footer launcher');
    }

    return {
      inject: ['slots', 'locale'],
      apply,
    };
  },
});
