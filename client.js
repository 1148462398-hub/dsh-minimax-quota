/* Quota widget client half: a compact readout in the composer dock with a detail popover.
 * Sources: MiniMax M Plan (5h + weekly windows), Baidu Qianfan Token Plan (personal) and GitHub Copilot.
 * The active source follows the selected session model and can be switched manually in the panel. */
window.__ModuleLoader__.load({
  id: '@local/dsh-minimax-quota',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    const NS = 'minimax-quota'
    const POLL_MS = 60000
    const PROVIDERS = ['minimax', 'qianfan', 'copilot']
    const QUOTA_PROVIDERS = ['minimax', 'qianfan', 'copilot']
    const USAGE_PATHS = {
      minimax: '/plugins/minimax-quota/usage',
      qianfan: '/plugins/minimax-quota/qianfan-usage',
      copilot: '/plugins/minimax-quota/copilot-usage',
    }
    const COOKIE_PATH = '/plugins/minimax-quota/qianfan-cookie'
    const CREDENTIALS_PATH = '/plugins/minimax-quota/credentials'
    const REFRESH_EVENT = 'minimax-quota:refresh'
    const AG_MODELS_PATH = '/plugins/minimax-quota/antigravity-models'
    const AG_MODE_PATH = '/plugins/minimax-quota/antigravity-mode'
    const AG_ACTIVITY_PATH = '/plugins/minimax-quota/antigravity-activity'
    const ONBOARDING_STATUS_PATH = '/plugins/minimax-quota/onboarding/status'
    const ONBOARDING_RUN_PATH = '/plugins/minimax-quota/onboarding/run'
    const ONBOARDING_AGY_LOGIN_PATH = '/plugins/minimax-quota/onboarding/agy-login'

    const zh = {
      'pill.title.minimax': 'MiniMax',
      'pill.title.qianfan': '千帆',
      'pill.title.copilot': 'GitHub Copilot',
      'pill.fiveHourShort': '5h 已用',
      'pill.weekShort': '周 已用',
      'pill.loading': '读取中…',
      'pill.error': '读取失败',
      'pill.stale': '过期',
      'pill.copilot.used': '已用 {percent}%',
      'pill.copilot.unlimited': '无限制',
      'pill.copilot.remaining': '对话剩 {remaining}',
      'pill.copilot.notLoggedIn': '未登录',
      'pill.copilot.relogin': '需重新登录',
      'pill.copilot.noQuota': '无额度',
      'provider.minimax': 'MiniMax',
      'provider.qianfan': '千帆',
      'provider.copilot': 'Copilot',
      'provider.switchAria': '切换额度来源',
      'panel.title': '订阅额度',
      'panel.subtitle.minimax': 'MiniMax M Plan · 5 小时与本周窗口',
      'panel.subtitle.qianfan': '千帆 Token Plan 个人版',
      'panel.subtitle.copilot': 'GitHub Copilot · 个人套餐额度',
      'panel.refresh': '刷新',
      'panel.refreshing': '刷新中…',
      'panel.updated': '更新于 {time}',
      'panel.auto': '每 60 秒自动刷新',
      'window.fiveHour': '5 小时窗口',
      'window.weekly': '本周窗口',
      'window.used': '已用 {percent}%',
      'window.remaining': '剩余 {percent}%',
      'window.exhausted': '已用尽',
      'window.noLimit': '无此限制',
      'window.notAvailable': '—',
      'window.resetAt': '{time} 重置',
      'window.resetIn': '{duration}后重置',
      'duration.daysHours': '{d} 天 {h} 小时',
      'duration.hoursMinutes': '{h} 小时 {m} 分',
      'duration.minutes': '{m} 分钟',
      'duration.lessThanMinute': '不到 1 分钟',
      'qianfan.usedShort': '额度已用',
      'qianfan.used': '已用 {used} / {total} {unit}',
      'qianfan.remaining': '剩余 {remaining} {unit}',
      'qianfan.unit.credits': '积分',
      'qianfan.unit.tokens': 'Tokens',
      'qianfan.expires': '到期：{time}',
      'qianfan.nextReset': '下次重置：{time}',
      'qianfan.planFallback': '千帆 Token Plan',
      'qianfan.status.running': '生效中',
      'qianfan.status.released': '已释放',
      'qianfan.noQuota': '套餐未返回可用额度',
      'qianfan.cookieRequiredShort': '需 Cookie',
      'qianfan.cookieExpiredShort': 'Cookie 过期',
      'qianfan.noPlanShort': '无套餐',
      'copilot.plan.free': 'GitHub Copilot Free',
      'copilot.plan.student': 'GitHub Copilot Student',
      'copilot.plan.pro': 'GitHub Copilot Pro',
      'copilot.plan.proPlus': 'GitHub Copilot Pro+',
      'copilot.plan.max': 'GitHub Copilot Max',
      'copilot.plan.business': 'GitHub Copilot Business',
      'copilot.plan.enterprise': 'GitHub Copilot Enterprise',
      'copilot.plan.individual': 'GitHub Copilot Individual',
      'copilot.plan.unknown': 'GitHub Copilot',
      'copilot.planFallback': 'GitHub Copilot',
      'copilot.quota.chat': '聊天',
      'copilot.quota.completions': '代码补全',
      'copilot.quota.premium': 'AI Credits',
      'copilot.remainingOf': '剩余 {remaining} / {total}',
      'copilot.unlimited': '无限制',
      'copilot.resetAt': '下次重置：{time}',
      'copilot.noQuota': '该套餐没有返回可用额度。',
      'qianfan.cookieRequired': '千帆额度需要控制台 Cookie（QIANFAN_CONSOLE_COOKIE），当前尚未配置。请打开左侧「第三方订阅」→ 千帆 → 一键登录并读取额度。',
      'qianfan.cookieExpired': '千帆控制台 Cookie 已失效（通常约 30 分钟过期）。请打开左侧「第三方订阅」→ 千帆 → 重新登录并刷新额度。',
      'qianfan.noPlan': '当前百度账号没有可读取的千帆 Token Plan 个人版套餐额度；标准按量计费 API Key 不提供这种套餐额度窗口。',
      'qianfan.apiError': '千帆控制台接口返回错误：{message}',
      'error.missingCredential': '未找到 MiniMax 订阅 Key（MINIMAX_CN_API_KEY）。请在左侧「第三方订阅」→ MiniMax 中填写，或在 设置 → 模型 → MiniMax CN 中保存。',
      'error.invalidCredential': 'MiniMax 订阅 Key 无效或没有权限。',
      'error.timeout': '请求额度接口超时，请稍后重试。',
      'error.unreachable': '无法连接额度接口。',
      'error.network': '网络连接中断。',
      'error.http': '额度接口返回 HTTP {status}。',
      'error.upstreamStatus': '额度服务拒绝了查询：{message}',
      'error.empty': '额度接口没有返回可用数据。',
      'error.internal': '插件内部错误：{message}',
      'error.generic': '额度读取失败：{message}',
      'error.stale': '刷新失败，显示的是上次数据：{message}',
      'error.retry': '重试',
      'error.copilotNotLoggedIn': '尚未登录 GitHub Copilot。请先在 DSH 设置中完成 GitHub Copilot 登录，再查看额度。',
      'error.copilotAuthExpired': 'GitHub Copilot 授权已失效或账号暂未开通 Copilot，请重新登录或检查订阅。',
      'copilot.apiError': 'GitHub Copilot 用量接口返回错误：{message}',
      'a11y.open': '查看订阅额度',
      'a11y.close': '关闭额度窗口',
      'login.action': '第三方订阅',
      'login.title': '千帆额度',
      'login.description': '点一下按钮，插件会打开一个独立的浏览器登录窗口。你在窗口中登录百度账号后，会自动读取并保存额度，窗口随后关闭。',
      'login.openConsole': '打开百度智能云控制台',
      'login.cookieLabel': '控制台 Cookie',
      'login.cookiePlaceholder': '粘贴完整 Cookie（如 BDUSS=...; PTOKEN=...）',
      'login.save': '保存并读取额度',
      'login.saving': '正在读取额度…',
      'login.checking': '正在读取额度…',
      'login.cancel': '取消登录',
      'login.clear': '清除已保存的 Cookie',
      'login.clearing': '清除中…',
      'login.hint': '登录 Cookie 只保存在本机 DSH 凭据库（QIANFAN_CONSOLE_COOKIE），不会回传到浏览器；通常约 30 分钟过期，过期后再点一次一键登录即可，模型调用不受影响。',
      'login.error.empty': '请先粘贴控制台 Cookie。',
      'login.error.save': '保存 Cookie 失败：{message}',
      'login.error.browserNotFound': '未找到可用的 Chrome 或 Edge 浏览器。请安装其中之一，或在插件配置中设置 browserPath。',
      'login.error.launchFailed': '浏览器启动失败：{message}',
      'login.error.browserClosed': '登录窗口已关闭，登录未完成。',
      'login.error.timeout': '等待登录超时（3 分钟），请重试。',
      'login.error.saveFailed': 'Cookie 保存失败：{message}',
      'login.error.host': '无法连接插件 Host，请刷新页面后重试。',
      'login.oneClick': '一键登录并读取额度',
      'login.relogin': '重新登录并刷新额度',
      'login.launching': '正在打开登录窗口…',
      'login.waiting': '等待在登录窗口中完成登录…',
      'login.waitingHint': '已在独立浏览器窗口打开百度智能云控制台。请在该窗口完成登录（最多等待 3 分钟），登录成功后会自动读取额度并关闭窗口。',
      'login.success': '登录成功，Cookie 已保存。',
      'login.cancelled': '已取消登录。',
      'login.advanced': '高级：手动粘贴 Cookie（备用）',
      'login.status.missing': '当前尚未配置 Cookie。',
      'login.status.configured': 'Cookie 已配置，额度读取成功。',
      'login.status.saved': 'Cookie 已保存，额度读取成功。',
      'login.status.cleared': '已清除已保存的 Cookie。',
      'login.current': '当前千帆额度',
      'login.buttonAria': '打开千帆额度登录页面',
      'login.back': '← 返回对话',
      'setup.title': '第三方订阅',
      'setup.description': '选择第三方并填写各自的订阅 Key；Key 只保存在本机 DSH 凭据库，模型调用与额度读取共用。',
      'setup.minimax.description': 'MiniMax CN 模型提供商：订阅 Key（sk-cp- 开头）同时用于模型调用与额度读取。',
      'setup.minimax.keyLabel': 'MiniMax 订阅 Key',
      'setup.minimax.keyPlaceholder': '粘贴 sk-cp-...',
      'setup.minimax.getKey': '获取 MiniMax 订阅 Key',
      'setup.qianfan.description': '百度千帆 Token Plan 个人版：模型调用使用专属 API Key（bce-v3/ALTAKSP-... 开头），额度读取需要控制台 Cookie。',
      'setup.qianfan.keyLabel': '千帆 Token Plan 专属 API Key',
      'setup.qianfan.keyPlaceholder': '粘贴 bce-v3/ALTAKSP-...',
      'setup.qianfan.getKey': '打开千帆 Token Plan 控制台',
      'setup.qianfan.cookieSection': '额度读取（控制台 Cookie）',
      'setup.save': '保存并验证',
      'setup.saving': '保存验证中…',
      'setup.clear': '清除 Key',
      'setup.clearing': '清除中…',
      'setup.keyRequired': '请先填写订阅 Key。',
      'setup.savedVerified': 'Key 已保存并验证通过。',
      'setup.savedUnverified': 'Key 已保存，但验证未通过：{message}',
      'setup.saveFailed': '保存失败：{message}',
      'setup.notSubscriptionKey': '这不是 MiniMax 订阅 Key，请填写 sk-cp- 开头的订阅 Key。',
      'setup.invalidKey': 'Key 无效或未授权。',
      'setup.cleared': '已清除。',
      'setup.clearFailed': '清除失败：{message}',
      'setup.status.configured': '已配置：{masked}',
      'setup.status.configuredNoMask': '已配置',
      'setup.status.notConfigured': '未配置',
      'setup.status.loading': '检查中…',
      'setup.quotaTitle.minimax': '当前 MiniMax 额度',
      'setup.quotaTitle.qianfan': '当前千帆额度',
      'setup.quotaNotAvailable': '配置 Key 后即可显示额度。',
      'setup.qianfan.cookieConfigured': 'Cookie 已配置',
      'setup.qianfan.cookieNotConfigured': 'Cookie 未配置',
      'agModels.label': '反重力可用的 DSH 模型',
      'agModels.hint': '勾选允许反重力指挥（Antigravity）调用的 DSH 模型。不勾选任何一项并保存，表示不限制，沿用执行端当前配置。保存后立即生效，后续反重力指挥任务从勾选的模型里选择执行模型。',
      'agModels.checkedCount': '已勾选 {count} / {total}',
      'agModels.selectAll': '全选',
      'agModels.clear': '清空',
      'agModels.refresh': '刷新列表',
      'agModels.refreshing': '刷新中…',
      'agModels.save': '保存并应用',
      'agModels.saving': '保存中…',
      'agModels.loading': '读取模型列表…',
      'agModels.noModels': '模型列表为空。',
      'agModels.saved': '已保存：允许反重力使用 {count} 个模型。',
      'agModels.savedUnlimited': '已保存：不限制反重力使用的模型。',
      'agModels.saveFailed': '保存失败：{message}',
      'agModels.loadFailed': '读取失败：{message}',
      'agModels.stale': '模型列表来自缓存，刷新未完成：{message}',
      'agModels.configured': '执行端配置：{value}',
      'agModels.effective': '当前生效：{value}',
      'agModels.unrestricted': '不限制',
      'agModels.unavailable': '当前 DSH 未提供模型目录。',
      'agActivity.title': '反重力指挥',
      'agActivity.intro': '这里显示当前这条对话里，反重力（负责出方案）有没有参与、进行到哪一步。',
      'agActivity.refresh': '刷新状态',
      'agActivity.refreshing': '刷新中…',
      'agActivity.loading': '读取状态…',
      'agActivity.loadFailed': '读取状态失败：{message}',
      'agActivity.noRecord': '还没有反重力指挥记录。用反重力指挥的模型发一条消息后，这里会显示进展。',
      'agActivity.current': '当前状态',
      'agActivity.phase.idle': '未使用反重力指挥',
      'agActivity.phase.expected': '等待交给反重力出方案',
      'agActivity.phase.sent': '已发出，正在等反重力回复',
      'agActivity.phase.participated': '反重力已参与，给出了方案',
      'agActivity.phase.awaiting_confirm': '反重力未返回方案，任务已暂停',
      'agActivity.phase.approved_dsh': '你已同意本次由 DSH 直接继续',
      'agActivity.phase.cancelled': '你已取消本次任务',
      'agActivity.desc.idle': '当前对话没有走反重力指挥流程。',
      'agActivity.desc.expected': '已收到你的消息，还没发给反重力。在发出去之前，DSH 不会开始动手。',
      'agActivity.desc.sent': '任务已发给反重力（{model}），正在等它出方案。',
      'agMode.label': '反重力指挥方式',
      'agMode.hint': '选择反重力参与和纠偏 DSH 工作的方式。保存后立即对后续工具步骤与新回合生效，无需重启 DSH。',
      'agMode.option.auto_checkin.title': '方式一：DSH 自动阶段汇报（内置闭环）',
      'agMode.option.auto_checkin.desc': '在 DSH 选「反重力指挥」模型发任务，反重力先出方案；执行期间每完成指定步数关键操作或连续报错时，DSH 自动暂停并把执行反馈发回同一反重力会话等纠偏。仅作用于反重力指挥会话。',
      'agMode.option.live_watch.title': '方式二：反重力实时盯梢 + 主动纠偏（全会话流式）',
      'agMode.option.live_watch.desc': '实时向反重力输出每一步工具执行流（dsh-live-feed.jsonl），不在执行中途按步数停顿；由反重力桌面端（实时镜像面板或后台盯梢）直接阅读工作过程，跑偏时随时主动注入纠偏或拦截下一工具（普通 DSH 会话同样生效）。',
      'agMode.option.both.title': '两种方式同时启用（推荐）',
      'agMode.option.both.desc': '同时开启「反重力指挥会话自动阶段汇报」与「全会话实时流盯梢 + 反重力随时主动插手纠偏」。',
      'agMode.stepsLabel': '关键操作汇报间隔',
      'agMode.errorsLabel': '连续报错汇报阈值',
      'agMode.maxCheckinsLabel': '单轮最大复核次数',
      'agMode.liveWatchErrorFallback': '连续报错达到阈值时仍自动呼叫反重力复核',
      'agMode.stepsUnit': '{n} 步',
      'agMode.errorsUnit': '{n} 次',
      'agMode.timesUnit': '{n} 次',
      'agMode.current': '当前生效：{label}',
      'agMode.save': '保存并应用',
      'agMode.saving': '保存中…',
      'agMode.reset': '还原',
      'agMode.loading': '读取指挥方式…',
      'agMode.saved': '已保存并即时生效：{label}',
      'agMode.saveFailed': '保存指挥方式失败：{message}',
      'agMode.loadFailed': '读取指挥方式失败：{message}',
      'agActivity.desc.participated': '反重力（{model}）已给出方案，DSH 正在按方案执行，并按当前指挥方式实时同步进度或等待纠偏。',
      'agActivity.desc.participated_checkin': '反重力（{model}）已触发阶段复核，等待 DSH 发送 [DSH 执行反馈] 并获取最新纠偏指令。',
      'agActivity.statsLabel': '关键步数：{steps} · 阶段复核：{checkins} · 实时纠偏：{steers}',
      'agViz.subtitle': '按指挥模型分类查看反重力、DSH 自身及子 Agent 的参与占比与模型明细。',
      'agViz.unit.steps': '按执行步数',
      'agViz.unit.turns': '按对话回合',
      'agViz.unit.tools': '按工具调用',
      'agViz.unitShort.steps': '步',
      'agViz.unitShort.turns': '回合',
      'agViz.unitShort.tools': '次工具',
      'agViz.filter.all': '全部指挥会话 ({count})',
      'agViz.filter.withSubagents': '含子 Agent ({count})',
      'agViz.filter.bridgeOnly': '仅桥接调用',
      'agViz.allSummaryTitle': '当前分类汇总',
      'agViz.allSummarySub': '{count} 个反重力会话 · {subCount} 个子 Agent',
      'agViz.workspaceNote': '全库共 {users} 个用户会话（反重力参与 {ag} 个，子 Agent {subs} 个）',
      'agViz.centerLabel': '反重力参与',
      'agViz.role.ag': '反重力指挥主导',
      'agViz.role.dsh': 'DSH 独立执行',
      'agViz.role.sub': '子 Agent 协作',
      'agViz.roleSub.ag': '派发 {dispatches} 次 · 复核 {checkins} 次 · 纠偏 {steers} 次',
      'agViz.roleSub.dsh': '主会话自主执行（无反重力介入）',
      'agViz.roleSub.sub': '共 {count} 个子 Agent 会话',
      'agViz.agModelsTitle': '反重力模型参与分布',
      'agViz.agModelsEmpty': '当前范围暂无反重力模型调用记录。',
      'agViz.agModelDispatch': '派发 {count} 次',
      'agViz.dshModelsTitle': 'DSH 与子 Agent 执行模型分布',
      'agViz.dshModelsEmpty': '当前范围暂无 DSH 模型执行记录。',
      'agViz.legend.main': '主会话独立',
      'agViz.legend.guided': '配合反重力执行',
      'agViz.legend.sub': '子 Agent 执行',
      'agViz.subagentsTitle': '子 Agent 协作明细 ({count})',
      'agViz.subagentsEmpty': '当前范围未派生子 Agent（参与度 0%）。',
      'agViz.subagentFrom': '来自：{parent}',
      'agViz.gateTitle': '当前指挥门禁状态与事件',
      'agViz.noSessions': '还没有检测到反重力参与过的会话。用「反重力指挥」模型或桥接工具发一条消息后，这里会生成统计图表。',
      'agViz.miniSub': '子Agent ×{count}',
      'agViz.miniLegend': '反重力 {ag}% · DSH {dsh}% · 子Agent {sub}%',
      'ob.title': '新机一键配置向导',
      'ob.subtitle': '换电脑或首次安装时，一键完成 Antigravity CLI 检测、Google 登录态校验、双向桥接修复及反重力侧镜像插件安装。',
      'ob.btn.run': '一键配置连接',
      'ob.btn.resume': '我已完成，继续配置',
      'ob.btn.recheck': '重新一键体检并同步',
      'ob.btn.running': '正在配置…',
      'ob.btn.download': '去下载安装 Antigravity',
      'ob.btn.agyLogin': '一键打开 Google 账号登录窗口',
      'ob.btn.focusKey': '去填写订阅 Key',
      'ob.progress': '配置进度：{done} / {total} 步（{pct}%）',
      'ob.nowLabel': '当前状态',
      'ob.nextLabel': '下一步',
      'ob.runningNow': '正在检测本机 Antigravity CLI、Google 登录态并自动装配双向连接…',
      'ob.runningNext': '请稍候（约 2~10 秒），如需你操作会立刻弹出引导按钮。',
      'ob.loginOpened': '已弹出 Google 登录终端窗口！请在浏览器完成授权，完成后回来点击「我已完成，继续配置」。',
      'ob.loginFailed': '无法打开登录窗口：{message}',
      'ob.detailsToggle': '查看 5 步检查详情（{done} / {total} 已完成）',
      'ob.appliedTitle': '本次自动完成：',
      'ob.stepDone': '已完成',
      'ob.stepAction': '待你操作',
      'ob.stepPending': '待配置',
      'ob.copilotHint': 'GitHub Copilot 使用 GitHub 账号 OAuth 授权。请在 DSH 设置 → 模型 → GitHub Copilot 完成一次登录后，回来点击「刷新状态」。',
      'ob.modelFilterToggle': '展开筛选对话框显示的 {provider} 模型（可选）',
      'ob.saveAndConnect': '保存并接入',
      'agActivity.desc.awaiting_confirm': '反重力这次没有给出可用方案：{reason}。DSH 已停下，没有继续动手。',
      'agActivity.desc.awaiting_confirm_plain': '反重力这次没有给出可用方案。DSH 已停下，没有继续动手。',
      'agActivity.desc.approved_dsh': '你选择本次改由 DSH 直接继续，所以这次的结果没有反重力参与。',
      'agActivity.desc.cancelled': '你选择取消本次任务，DSH 没有执行。',
      'agActivity.nextStep': '回到对话，在提问卡片里选一项：重试反重力指挥 / 本次改由 DSH 继续 / 取消本次任务。',
      'agActivity.unknownModel': '未知模型',
      'agActivity.modelLabel': '反重力模型：{model}',
      'agActivity.executorLabel': '动手的 DSH 模型：{model}',
      'agActivity.updatedLabel': '更新于 {time}',
      'agActivity.historyTitle': '最近发生了什么',
      'agActivity.noHistory': '暂无记录。',
      'agActivity.details': '更多记录（派发 {total} 次，有方案返回 {ok} 次，上游报错 {error} 次）',
      'agActivity.jobState.ok': '已返回方案',
      'agActivity.jobState.error': '上游报错',
      'agActivity.jobState.notSent': '未发出',
      'agActivity.jobState.pending': '处理中',
      'agActivity.jobState.empty': '空回复',
      'modelVisibility.checkedCount': '已勾选 {count} / {total}',
      'modelVisibility.selectAll': '全选',
      'modelVisibility.resetChecked': '还原',
      'modelVisibility.label': '对话框显示的 {provider} 模型',
      'modelVisibility.hint': '在 DSH 对话框下方的模型选择器中只显示勾选的 {provider} 模型，保存后生效。此设置不会切换当前会话或默认模型。',
      'modelVisibility.save': '保存并应用',
      'modelVisibility.saving': '应用中…',
      'modelVisibility.refresh': '刷新列表',
      'modelVisibility.refreshing': '刷新中…',
      'modelVisibility.saved': '已应用：对话框显示 {count} 个 {provider} 模型',
      'modelVisibility.visibleCount': '已保存：对话框显示 {count} 个 {provider} 模型',
      'modelVisibility.noModels': '当前 DSH {provider} 提供商没有可用模型。',
      'modelVisibility.unavailable': '暂时读不到 DSH {provider} 模型目录，或配置编辑器不可用；模型显示筛选暂未启用。',
      'modelVisibility.invalidModels': '所选模型不在当前 DSH {provider} 模型目录中，请刷新后重试。',
      'modelVisibility.updateFailed': '更新 DSH {provider} 模型目录失败：{message}',
      'modelVisibility.verifyFailed': '配置已提交，但 DSH {provider} 模型目录尚未刷新到预期结果：{message}',
      'modelVisibility.saveFailed': '保存 {provider} 模型显示设置失败：{message}',
    }

    const en = {
      'pill.title.minimax': 'MiniMax',
      'pill.title.qianfan': 'Qianfan',
      'pill.title.copilot': 'GitHub Copilot',
      'pill.fiveHourShort': '5h used',
      'pill.weekShort': 'Week used',
      'pill.loading': 'Loading…',
      'pill.error': 'Unavailable',
      'pill.stale': 'stale',
      'pill.copilot.used': '{percent}% used',
      'pill.copilot.unlimited': 'Unlimited',
      'pill.copilot.remaining': 'Chat {remaining} left',
      'pill.copilot.notLoggedIn': 'Not signed in',
      'pill.copilot.relogin': 'Re-login',
      'pill.copilot.noQuota': 'No quota',
      'provider.minimax': 'MiniMax',
      'provider.qianfan': 'Qianfan',
      'provider.copilot': 'Copilot',
      'provider.switchAria': 'Switch quota source',
      'panel.title': 'Subscription quota',
      'panel.subtitle.minimax': 'MiniMax M Plan · 5-hour and weekly windows',
      'panel.subtitle.qianfan': 'Qianfan Token Plan (personal)',
      'panel.subtitle.copilot': 'GitHub Copilot · personal plan quota',
      'panel.refresh': 'Refresh',
      'panel.refreshing': 'Refreshing…',
      'panel.updated': 'Updated {time}',
      'panel.auto': 'Auto-refreshes every 60s',
      'window.fiveHour': '5-hour window',
      'window.weekly': 'Weekly window',
      'window.used': '{percent}% used',
      'window.remaining': '{percent}% left',
      'window.exhausted': 'Exhausted',
      'window.noLimit': 'No limit',
      'window.notAvailable': '—',
      'window.resetAt': 'Resets at {time}',
      'window.resetIn': 'in {duration}',
      'duration.daysHours': '{d}d {h}h',
      'duration.hoursMinutes': '{h}h {m}m',
      'duration.minutes': '{m}m',
      'duration.lessThanMinute': 'under 1 min',
      'qianfan.usedShort': 'used',
      'qianfan.used': '{used} / {total} {unit} used',
      'qianfan.remaining': '{remaining} {unit} left',
      'qianfan.unit.credits': 'credits',
      'qianfan.unit.tokens': 'tokens',
      'qianfan.expires': 'Expires: {time}',
      'qianfan.nextReset': 'Next reset: {time}',
      'qianfan.planFallback': 'Qianfan Token Plan',
      'qianfan.status.running': 'Running',
      'qianfan.status.released': 'Released',
      'qianfan.noQuota': 'The plan returned no usable quota',
      'qianfan.cookieRequiredShort': 'needs cookie',
      'qianfan.cookieExpiredShort': 'cookie expired',
      'qianfan.noPlanShort': 'no plan',
      'copilot.plan.free': 'GitHub Copilot Free',
      'copilot.plan.student': 'GitHub Copilot Student',
      'copilot.plan.pro': 'GitHub Copilot Pro',
      'copilot.plan.proPlus': 'GitHub Copilot Pro+',
      'copilot.plan.max': 'GitHub Copilot Max',
      'copilot.plan.business': 'GitHub Copilot Business',
      'copilot.plan.enterprise': 'GitHub Copilot Enterprise',
      'copilot.plan.individual': 'GitHub Copilot Individual',
      'copilot.plan.unknown': 'GitHub Copilot',
      'copilot.planFallback': 'GitHub Copilot',
      'copilot.quota.chat': 'Chat',
      'copilot.quota.completions': 'Completions',
      'copilot.quota.premium': 'AI Credits',
      'copilot.remainingOf': '{remaining} / {total} left',
      'copilot.unlimited': 'Unlimited',
      'copilot.resetAt': 'Resets: {time}',
      'copilot.noQuota': 'This plan returned no usable quota.',
      'qianfan.cookieRequired': 'Qianfan quota needs a console cookie (QIANFAN_CONSOLE_COOKIE), which is not configured. Open the sidebar "Third-party subscriptions" → Qianfan → one-click sign in.',
      'qianfan.cookieExpired': 'The Qianfan console cookie has expired (it usually lasts about 30 minutes). Open the sidebar "Third-party subscriptions" → Qianfan → sign in again.',
      'qianfan.noPlan': 'This Baidu account has no readable Qianfan Token Plan (personal) quota. A standard pay-as-you-go API key does not provide this kind of subscription window.',
      'qianfan.apiError': 'The Qianfan console API returned an error: {message}',
      'error.missingCredential': 'No MiniMax subscription key (MINIMAX_CN_API_KEY) was found. Enter one in the sidebar "Third-party subscriptions" → MiniMax, or save it in Settings → Models → MiniMax CN.',
      'error.invalidCredential': 'The MiniMax subscription key is invalid or not authorized.',
      'error.timeout': 'The quota request timed out. Please try again.',
      'error.unreachable': 'Could not reach the quota endpoint.',
      'error.network': 'The network connection was interrupted.',
      'error.http': 'The quota endpoint returned HTTP {status}.',
      'error.upstreamStatus': 'The quota service rejected the query: {message}',
      'error.empty': 'The quota endpoint returned no usable data.',
      'error.internal': 'Plugin error: {message}',
      'error.generic': 'Could not read quota: {message}',
      'error.stale': 'Refresh failed; showing the previous reading: {message}',
      'error.retry': 'Retry',
      'error.copilotNotLoggedIn': 'GitHub Copilot is not signed in. Sign in to GitHub Copilot in DSH settings, then check the quota again.',
      'error.copilotAuthExpired': 'The GitHub Copilot authorization expired or the account has no Copilot access. Sign in again or check the subscription.',
      'copilot.apiError': 'The GitHub Copilot usage API returned an error: {message}',
      'a11y.open': 'View subscription quota',
      'a11y.close': 'Close quota window',
      'login.action': 'Third-party subscriptions',
      'login.title': 'Qianfan quota',
      'login.description': 'Click the button to open a dedicated browser login window. Sign in to your Baidu account in that window; the quota and console Cookie are then saved automatically and the window closes.',
      'login.openConsole': 'Open Baidu Cloud console',
      'login.cookieLabel': 'Console Cookie',
      'login.cookiePlaceholder': 'Paste the full Cookie (for example BDUSS=...; PTOKEN=...)',
      'login.save': 'Save and read quota',
      'login.saving': 'Reading quota…',
      'login.checking': 'Reading quota…',
      'login.cancel': 'Cancel login',
      'login.clear': 'Clear saved Cookie',
      'login.clearing': 'Clearing…',
      'login.hint': 'The login Cookie is stored only in the local DSH credential store (QIANFAN_CONSOLE_COOKIE) and is never returned to the browser. It usually expires after about 30 minutes; use the one-click login again then. Model calls keep working.',
      'login.error.empty': 'Paste the console Cookie first.',
      'login.error.save': 'Could not save the Cookie: {message}',
      'login.error.browserNotFound': 'Chrome or Edge was not found. Install one of them or set browserPath in the plugin configuration.',
      'login.error.launchFailed': 'The browser failed to start: {message}',
      'login.error.browserClosed': 'The login window was closed before sign-in finished.',
      'login.error.timeout': 'Timed out waiting for sign-in (3 minutes). Please try again.',
      'login.error.saveFailed': 'Could not save the Cookie: {message}',
      'login.error.host': 'Could not reach the plugin Host. Refresh the page and try again.',
      'login.oneClick': 'One-click sign in and read quota',
      'login.relogin': 'Sign in again and refresh quota',
      'login.launching': 'Opening the login window…',
      'login.waiting': 'Waiting for sign-in in the login window…',
      'login.waitingHint': 'The Baidu Cloud console is open in a dedicated browser window. Sign in there (waiting up to 3 minutes); the quota is then read automatically and the window closes.',
      'login.success': 'Signed in; the Cookie has been saved.',
      'login.cancelled': 'Sign-in was cancelled.',
      'login.advanced': 'Advanced: paste the Cookie manually (fallback)',
      'login.status.missing': 'No Cookie is configured yet.',
      'login.status.configured': 'Cookie configured; quota loaded.',
      'login.status.saved': 'Cookie saved; quota loaded.',
      'login.status.cleared': 'The saved Cookie was cleared.',
      'login.current': 'Current Qianfan quota',
      'login.buttonAria': 'Open the Qianfan quota login page',
      'login.back': '← Back to chat',
      'setup.title': 'Third-party subscriptions',
      'setup.description': 'Pick a third-party provider and enter its subscription key. Keys stay in the local DSH credential store and are shared by model calls and quota reads.',
      'setup.minimax.description': 'MiniMax CN model provider: the subscription key (starting with sk-cp-) is used for both model calls and quota reads.',
      'setup.minimax.keyLabel': 'MiniMax subscription key',
      'setup.minimax.keyPlaceholder': 'Paste sk-cp-...',
      'setup.minimax.getKey': 'Get a MiniMax subscription key',
      'setup.qianfan.description': 'Baidu Qianfan Token Plan (personal): model calls use the dedicated API key (starting with bce-v3/ALTAKSP-...); quota reads need a console Cookie.',
      'setup.qianfan.keyLabel': 'Qianfan Token Plan dedicated API key',
      'setup.qianfan.keyPlaceholder': 'Paste bce-v3/ALTAKSP-...',
      'setup.qianfan.getKey': 'Open the Qianfan Token Plan console',
      'setup.qianfan.cookieSection': 'Quota access (console Cookie)',
      'setup.save': 'Save and verify',
      'setup.saving': 'Saving and verifying…',
      'setup.clear': 'Clear key',
      'setup.clearing': 'Clearing…',
      'setup.keyRequired': 'Enter the subscription key first.',
      'setup.savedVerified': 'Key saved and verified.',
      'setup.savedUnverified': 'Key saved, but verification failed: {message}',
      'setup.saveFailed': 'Could not save: {message}',
      'setup.notSubscriptionKey': 'This is not a MiniMax subscription key. Enter a key starting with sk-cp-.',
      'setup.invalidKey': 'The key is invalid or not authorized.',
      'setup.cleared': 'Cleared.',
      'setup.clearFailed': 'Could not clear: {message}',
      'setup.status.configured': 'Configured: {masked}',
      'setup.status.configuredNoMask': 'Configured',
      'setup.status.notConfigured': 'Not configured',
      'setup.status.loading': 'Checking…',
      'setup.quotaTitle.minimax': 'Current MiniMax quota',
      'setup.quotaTitle.qianfan': 'Current Qianfan quota',
      'setup.quotaNotAvailable': 'Quota appears once a key is configured.',
      'setup.qianfan.cookieConfigured': 'Cookie configured',
      'setup.qianfan.cookieNotConfigured': 'Cookie not configured',
      'agModels.label': 'DSH models Antigravity may use',
      'agModels.hint': 'Tick the DSH models Antigravity Commander may call. Saving with nothing ticked means no restriction and keeps the executor configuration. Changes apply to the next Antigravity Commander turn; the executor model is picked from the ticked list.',
      'agModels.checkedCount': '{count} of {total} ticked',
      'agModels.selectAll': 'Select all',
      'agModels.clear': 'Clear',
      'agModels.refresh': 'Refresh list',
      'agModels.refreshing': 'Refreshing…',
      'agModels.save': 'Save and apply',
      'agModels.saving': 'Saving…',
      'agModels.loading': 'Loading models…',
      'agModels.noModels': 'No models in the catalog.',
      'agModels.saved': 'Saved: Antigravity may use {count} models.',
      'agModels.savedUnlimited': 'Saved: no restriction on the models Antigravity may use.',
      'agModels.saveFailed': 'Save failed: {message}',
      'agModels.loadFailed': 'Load failed: {message}',
      'agModels.stale': 'The model list is cached; refresh did not finish: {message}',
      'agModels.configured': 'Executor config: {value}',
      'agModels.effective': 'In effect: {value}',
      'agModels.unrestricted': 'Unrestricted',
      'agModels.unavailable': 'The DSH model catalog is unavailable.',
      'agActivity.title': 'Antigravity Commander',
      'agActivity.intro': 'Shows whether Antigravity (the planner) took part in this conversation and how far it has got.',
      'agActivity.refresh': 'Refresh status',
      'agActivity.refreshing': 'Refreshing…',
      'agActivity.loading': 'Loading status…',
      'agActivity.loadFailed': 'Could not load the status: {message}',
      'agActivity.noRecord': 'No Antigravity Commander record yet. Send a message with a Commander model selected and the progress shows up here.',
      'agActivity.current': 'Current status',
      'agActivity.phase.idle': 'Commander not used',
      'agActivity.phase.expected': 'Waiting to hand the task to Antigravity',
      'agActivity.phase.sent': 'Sent; waiting for Antigravity to reply',
      'agActivity.phase.participated': 'Antigravity took part and returned a plan',
      'agActivity.phase.awaiting_confirm': 'No plan from Antigravity; task paused',
      'agActivity.phase.approved_dsh': 'You agreed to let DSH continue directly',
      'agActivity.phase.cancelled': 'You cancelled this task',
      'agActivity.desc.idle': 'This conversation did not use the Commander flow.',
      'agActivity.desc.expected': 'Your message is in, but it has not been sent to Antigravity yet. DSH does no work until it is sent.',
      'agActivity.desc.sent': 'The task was sent to Antigravity ({model}); waiting for its plan.',
      'agMode.label': 'Antigravity Commanding Mode',
      'agMode.hint': 'Choose how Antigravity participates in and steers DSH work. Saved changes apply immediately to subsequent tool steps and turns without restarting DSH.',
      'agMode.option.auto_checkin.title': 'Mode 1: DSH Auto Stage Check-ins (Built-in Loop)',
      'agMode.option.auto_checkin.desc': 'When using an Antigravity Commander model, Antigravity plans first; during execution DSH pauses every N mutating steps or on consecutive errors to report back to the same Antigravity session for adjustments. Applies to Commander sessions only.',
      'agMode.option.live_watch.title': 'Mode 2: Antigravity Live Watch + Active Steering (All Sessions)',
      'agMode.option.live_watch.desc': 'Streams every tool step to dsh-live-feed.jsonl without pausing mid-task on step milestones. Antigravity Desktop (mirror panel or background watcher) reads live progress and can inject steering or block the next tool on any DSH session.',
      'agMode.option.both.title': 'Enable Both Modes (Recommended)',
      'agMode.option.both.desc': 'Combines automatic stage check-ins for Commander sessions with live streaming & active steering across all DSH sessions.',
      'agMode.stepsLabel': 'Check-in interval',
      'agMode.errorsLabel': 'Consecutive error threshold',
      'agMode.maxCheckinsLabel': 'Max check-ins per turn',
      'agMode.liveWatchErrorFallback': 'Still pause to ask Antigravity on consecutive tool errors',
      'agMode.stepsUnit': '{n} steps',
      'agMode.errorsUnit': '{n} errors',
      'agMode.timesUnit': '{n} max',
      'agMode.current': 'In effect: {label}',
      'agMode.save': 'Save and apply',
      'agMode.saving': 'Saving…',
      'agMode.reset': 'Reset',
      'agMode.loading': 'Loading commanding mode…',
      'agMode.saved': 'Saved and active immediately: {label}',
      'agMode.saveFailed': 'Could not save mode: {message}',
      'agMode.loadFailed': 'Could not load mode: {message}',
      'agActivity.desc.participated': 'Antigravity ({model}) returned a plan and DSH is executing it under the active commanding mode for live supervision and steering.',
      'agActivity.desc.participated_checkin': 'Stage check-in triggered for Antigravity ({model}); waiting for DSH to send [DSH 执行反馈] and receive updated instructions.',
      'agActivity.statsLabel': 'Mutating steps: {steps} · Check-ins: {checkins} · Live steers: {steers}',
      'agViz.subtitle': 'Visual breakdown of Antigravity, DSH self, and Subagent participation categorized by commander model.',
      'agViz.unit.steps': 'By steps',
      'agViz.unit.turns': 'By turns',
      'agViz.unit.tools': 'By tool calls',
      'agViz.unitShort.steps': 'steps',
      'agViz.unitShort.turns': 'turns',
      'agViz.unitShort.tools': 'tools',
      'agViz.filter.all': 'All sessions ({count})',
      'agViz.filter.withSubagents': 'With Subagents ({count})',
      'agViz.filter.bridgeOnly': 'Bridge only',
      'agViz.allSummaryTitle': 'Category Aggregate',
      'agViz.allSummarySub': '{count} AG sessions · {subCount} subagents',
      'agViz.workspaceNote': '{users} user sessions scanned ({ag} with Antigravity, {subs} subagents)',
      'agViz.centerLabel': 'Antigravity',
      'agViz.role.ag': 'Antigravity-led',
      'agViz.role.dsh': 'DSH Autonomous',
      'agViz.role.sub': 'Subagents',
      'agViz.roleSub.ag': '{dispatches} dispatches · {checkins} check-ins · {steers} steers',
      'agViz.roleSub.dsh': 'Main session without Antigravity',
      'agViz.roleSub.sub': '{count} child subagent sessions',
      'agViz.agModelsTitle': 'Antigravity Models',
      'agViz.agModelsEmpty': 'No Antigravity model calls in this scope.',
      'agViz.agModelDispatch': '{count} dispatches',
      'agViz.dshModelsTitle': 'DSH & Subagent Execution Models',
      'agViz.dshModelsEmpty': 'No DSH execution model records in this scope.',
      'agViz.legend.main': 'Autonomous',
      'agViz.legend.guided': 'Guided by AG',
      'agViz.legend.sub': 'Subagent',
      'agViz.subagentsTitle': 'Subagent Collaboration ({count})',
      'agViz.subagentsEmpty': 'No subagents spawned in this scope (0%).',
      'agViz.subagentFrom': 'Parent: {parent}',
      'agViz.gateTitle': 'Commander Gate Status & Timeline',
      'agViz.noSessions': 'No Antigravity-involved sessions detected yet. Send a message using an Antigravity Commander model or bridge tool to populate charts.',
      'agViz.miniSub': 'Sub ×{count}',
      'agViz.miniLegend': 'AG {ag}% · DSH {dsh}% · Sub {sub}%',
      'ob.title': 'One-Click Connection Wizard',
      'ob.subtitle': 'On a new computer or fresh install, verify Antigravity CLI, Google sign-in, DSH bridge paths, and install the companion mirror plugin in one click.',
      'ob.btn.run': 'One-click setup',
      'ob.btn.resume': 'Done, continue setup',
      'ob.btn.recheck': 'Re-check & sync',
      'ob.btn.running': 'Configuring…',
      'ob.btn.download': 'Download Antigravity',
      'ob.btn.agyLogin': 'Open Google Sign-In Window',
      'ob.btn.focusKey': 'Enter Subscription Key',
      'ob.progress': 'Progress: {done} / {total} steps ({pct}%)',
      'ob.nowLabel': 'Current',
      'ob.nextLabel': 'Next',
      'ob.runningNow': 'Detecting local Antigravity CLI, Google sign-in, and wiring bidirectional bridge…',
      'ob.runningNext': 'Please wait a moment; if user action is needed, a button will appear here.',
      'ob.loginOpened': 'Google sign-in terminal launched! Finish authorizing in your browser, then click "Done, continue setup".',
      'ob.loginFailed': 'Could not open login window: {message}',
      'ob.detailsToggle': 'Show 5-step checklist ({done} / {total} ready)',
      'ob.appliedTitle': 'Applied automatically:',
      'ob.stepDone': 'Ready',
      'ob.stepAction': 'Action needed',
      'ob.stepPending': 'Pending',
      'ob.copilotHint': 'GitHub Copilot uses GitHub OAuth. Sign in via DSH Settings → Models → GitHub Copilot, then click Refresh here.',
      'ob.modelFilterToggle': 'Show {provider} model visibility filter (optional)',
      'ob.saveAndConnect': 'Save & connect',
      'agActivity.desc.awaiting_confirm': 'Antigravity did not return a usable plan this time: {reason}. DSH has stopped and done no further work.',
      'agActivity.desc.awaiting_confirm_plain': 'Antigravity did not return a usable plan this time. DSH has stopped and done no further work.',
      'agActivity.desc.approved_dsh': 'You chose to let DSH continue directly, so Antigravity did not take part this time.',
      'agActivity.desc.cancelled': 'You cancelled this task; DSH did nothing.',
      'agActivity.nextStep': 'Go back to the conversation and pick one in the question card: Retry Antigravity Commander / Let DSH continue this time / Cancel this task.',
      'agActivity.unknownModel': 'unknown model',
      'agActivity.modelLabel': 'Planner model: {model}',
      'agActivity.executorLabel': 'Working DSH model: {model}',
      'agActivity.updatedLabel': 'Updated {time}',
      'agActivity.historyTitle': 'What happened recently',
      'agActivity.noHistory': 'No records yet.',
      'agActivity.details': 'More records ({total} dispatches, {ok} plans returned, {error} upstream errors)',
      'agActivity.jobState.ok': 'Plan returned',
      'agActivity.jobState.error': 'Upstream error',
      'agActivity.jobState.notSent': 'Not sent',
      'agActivity.jobState.pending': 'In progress',
      'agActivity.jobState.empty': 'Empty reply',
      'modelVisibility.label': '{provider} models shown in the message box',
      'modelVisibility.hint': 'Only ticked {provider} models will appear in the DSH model picker below the message box after you save. This does not switch the current session or default model.',
      'modelVisibility.save': 'Save and apply',
      'modelVisibility.saving': 'Applying…',
      'modelVisibility.refresh': 'Refresh list',
      'modelVisibility.refreshing': 'Refreshing…',
      'modelVisibility.saved': 'Applied: the message box lists {count} {provider} models',
      'modelVisibility.visibleCount': 'Saved: the message box lists {count} {provider} models',
      'modelVisibility.noModels': 'The DSH {provider} provider currently has no available models.',
      'modelVisibility.unavailable': 'The DSH {provider} model catalog or configuration editor is temporarily unavailable; model visibility filtering is disabled.',
      'modelVisibility.invalidModels': 'A selected model is not in the current DSH {provider} catalog. Refresh and try again.',
      'modelVisibility.updateFailed': 'Could not update the DSH {provider} model catalog: {message}',
      'modelVisibility.verifyFailed': 'The configuration was submitted, but the DSH {provider} model catalog did not refresh to the expected result: {message}',
      'modelVisibility.saveFailed': 'Could not save the {provider} model visibility setting: {message}',
      'modelVisibility.checkedCount': 'Ticked {count} / {total}',
      'modelVisibility.selectAll': 'Select all',
      'modelVisibility.resetChecked': 'Reset',
    }

    function clampPercent(value) {
      const n = Number.parseFloat(String(value ?? '0').replace('%', ''))
      if (!Number.isFinite(n)) return 0
      return Math.min(100, Math.max(0, n))
    }

    function percentText(value) {
      const n = clampPercent(value)
      const rounded = Math.round(n * 10) / 10
      return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
    }

    function pad2(value) {
      return String(value).padStart(2, '0')
    }

    function formatClock(ms, withDate) {
      const date = new Date(Number(ms))
      if (!Number.isFinite(date.getTime())) return '—'
      const clock = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
      return withDate ? `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${clock}` : clock
    }

    function formatDateTime(value) {
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value ?? '—')
      return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    }

    function formatAmount(value) {
      const n = Number(value)
      if (!Number.isFinite(n)) return '—'
      try {
        return n.toLocaleString(undefined, { maximumFractionDigits: 2 })
      } catch {
        return String(n)
      }
    }

    function formatDuration(ms, t) {
      const totalMinutes = Math.max(1, Math.ceil(Number(ms) / 60000))
      if (!Number.isFinite(totalMinutes)) return t('duration.lessThanMinute')
      const days = Math.floor(totalMinutes / 1440)
      const hours = Math.floor((totalMinutes % 1440) / 60)
      const minutes = totalMinutes % 60
      if (days > 0) return t('duration.daysHours', { d: days, h: hours })
      if (hours > 0) return t('duration.hoursMinutes', { h: hours, m: minutes })
      return t('duration.minutes', { m: minutes })
    }

    function resetLabel(win, t) {
      if (Number(win.status) === 3) return t('window.noLimit')
      const endTime = Number(win.endTime)
      if (!Number.isFinite(endTime) || endTime <= 0) return t('window.notAvailable')
      const parts = [t('window.resetAt', { time: formatClock(endTime, true) })]
      const remainingMs = endTime - Date.now()
      if (Number.isFinite(remainingMs) && remainingMs > 0) {
        parts.push(t('window.resetIn', { duration: formatDuration(remainingMs, t) }))
      }
      return parts.join(' · ')
    }

    function requestUrl(logical) {
      try {
        const base = globalThis.document && globalThis.document.baseURI
        if (!base) return logical
        const url = new URL(logical.replace(/^\/+/u, ''), base)
        return `${url.pathname}${url.search}`
      } catch {
        return logical
      }
    }

    function errorText(error, t) {
      if (!error) return ''
      if (error.code === 'MISSING_CREDENTIAL') return t('error.missingCredential')
      if (error.code === 'INVALID_CREDENTIAL') return t('error.invalidCredential')
      if (error.code === 'TIMEOUT') return t('error.timeout')
      if (error.code === 'UPSTREAM_UNREACHABLE') return t('error.unreachable')
      if (error.code === 'NETWORK') return t('error.network')
      if (error.code === 'EMPTY_RESPONSE') return t('error.empty')
      if (error.code === 'UPSTREAM_STATUS') {
        return t('error.upstreamStatus', { message: error.message || 'unknown' })
      }
      if (error.code === 'INTERNAL') return t('error.internal', { message: error.message || 'unknown' })
      if (typeof error.code === 'string' && error.code.startsWith('UPSTREAM_HTTP_')) {
        return t('error.http', { status: error.status || error.code.slice('UPSTREAM_HTTP_'.length) })
      }
      if (error.code === 'QIANFAN_COOKIE_REQUIRED') return t('qianfan.cookieRequired')
      if (error.code === 'QIANFAN_COOKIE_EXPIRED') return t('qianfan.cookieExpired')
      if (error.code === 'QIANFAN_NO_PLAN') return t('qianfan.noPlan')
      if (error.code === 'QIANFAN_API_ERROR') return t('qianfan.apiError', { message: error.message || 'unknown' })
      if (error.code === 'COPILOT_NOT_LOGGED_IN') return t('error.copilotNotLoggedIn')
      if (error.code === 'COPILOT_AUTH_EXPIRED') return t('error.copilotAuthExpired')
      if (error.code === 'COPILOT_API_ERROR') return t('copilot.apiError', { message: error.message || 'unknown' })
      return t('error.generic', { message: error.message || error.code || 'unknown' })
    }

    function copilotPlanKey(data) {
      const sku = data && data.accessTypeSku ? String(data.accessTypeSku).toLowerCase() : ''
      const plan = data && data.plan ? String(data.plan).toLowerCase() : ''
      if (sku.includes('free')) return 'free'
      if (sku.includes('student')) return 'student'
      if (sku.includes('pro_plus') || sku.includes('pro+') || sku.includes('proplus')) return 'proPlus'
      if (sku.includes('pro')) return 'pro'
      if (sku.includes('max')) return 'max'
      if (sku.includes('business')) return 'business'
      if (sku.includes('enterprise')) return 'enterprise'
      if (plan === 'individual' || plan === 'business' || plan === 'enterprise') return plan
      return 'unknown'
    }

    function copilotPlanLabel(data, t) {
      const key = copilotPlanKey(data)
      return key === 'unknown' ? t('copilot.planFallback') : t(`copilot.plan.${key}`)
    }

    function copilotQuotaVisible(quota) {
      if (!quota) return false
      if (quota.unlimited === true || quota.hasQuota === true) return true
      if (Number(quota.entitlement) > 0) return true
      return quota.usedPercent !== null && quota.usedPercent !== undefined && Number(quota.usedPercent) > 0
    }

    function copilotPreferredQuota(data) {
      const quotas = (data && data.quotas) || {}
      if (copilotQuotaVisible(quotas.premium)) return quotas.premium
      if (copilotQuotaVisible(quotas.chat)) return quotas.chat
      if (copilotQuotaVisible(quotas.completions)) return quotas.completions
      return null
    }

    function pillSummary(provider, data, error, t) {
      if (provider === 'copilot') {
        if (data) {
          const primary = copilotPreferredQuota(data)
          if (primary) {
            if (primary.unlimited === true) return t('pill.copilot.unlimited')
            if (primary.usedPercent !== null && primary.usedPercent !== undefined) {
              return t('pill.copilot.used', { percent: percentText(primary.usedPercent) })
            }
            if (primary.remaining !== null && primary.remaining !== undefined) {
              return t('pill.copilot.remaining', { remaining: formatAmount(primary.remaining) })
            }
          }
          return t('pill.copilot.noQuota')
        }
        if (error) {
          if (error.code === 'COPILOT_NOT_LOGGED_IN') return t('pill.copilot.notLoggedIn')
          if (error.code === 'COPILOT_AUTH_EXPIRED') return t('pill.copilot.relogin')
          return t('pill.error')
        }
        return t('pill.loading')
      }
      if (provider === 'qianfan') {
        if (data) {
          const pct = data.usedPercent === null || data.usedPercent === undefined ? '—' : `${percentText(data.usedPercent)}%`
          return `${t('qianfan.usedShort')} ${pct}`
        }
        if (error) {
          if (error.code === 'QIANFAN_COOKIE_REQUIRED') return t('qianfan.cookieRequiredShort')
          if (error.code === 'QIANFAN_COOKIE_EXPIRED') return t('qianfan.cookieExpiredShort')
          if (error.code === 'QIANFAN_NO_PLAN') return t('qianfan.noPlanShort')
          return t('pill.error')
        }
        return t('pill.loading')
      }
      if (data) {
        const five = data.fiveHour
        const week = data.weekly
        const fiveText = five && Number(five.status) !== 3 ? `${percentText(five.usedPercent)}%` : '—'
        const weekText = week && Number(week.status) !== 3 ? `${percentText(week.usedPercent)}%` : '—'
        return `${t('pill.fiveHourShort')} ${fiveText} · ${t('pill.weekShort')} ${weekText}`
      }
      if (error) return t('pill.error')
      return t('pill.loading')
    }

    const BAR_STYLE = {
      height: '6px',
      marginTop: '6px',
      borderRadius: '999px',
      background: 'var(--dsw-alias-bg-layer-2)',
      overflow: 'hidden',
    }
    const META_STYLE = {
      display: 'flex',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      gap: '4px 12px',
      marginTop: '6px',
      fontSize: '12px',
      color: 'var(--dsw-alias-label-secondary)',
    }
    const ROW_LINE_STYLE = {
      marginTop: '4px',
      fontSize: '12px',
      color: 'var(--dsw-alias-label-secondary)',
    }

    function barFillColor(percentValue) {
      if (percentValue >= 100) return 'var(--dsw-alias-state-error-primary)'
      if (percentValue >= 80) return 'var(--dsw-alias-state-warn-primary)'
      return 'var(--dsw-alias-brand-primary)'
    }

    function QuotaWindowRow(props) {
      const { win, label, t } = props
      if (!win) return null
      const status = Number(win.status) || 0
      const used = clampPercent(win.usedPercent)
      const remaining = clampPercent(win.remainingPercent)
      const noLimit = status === 3
      const exhausted = status === 2 || used >= 100
      const pctColor = exhausted ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)'

      return h('div', { style: { marginTop: '12px' } }, [
        h('div', {
          key: 'head',
          style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' },
        }, [
          h('span', { key: 'label', style: { fontWeight: 600, fontSize: '13px' } }, label),
          h('span', {
            key: 'pct',
            style: {
              fontSize: '13px',
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              color: noLimit ? 'var(--dsw-alias-label-secondary)' : pctColor,
            },
          }, noLimit ? '—' : `${percentText(used)}%`),
        ]),
        h('div', {
          key: 'bar',
          role: 'progressbar',
          'aria-label': label,
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': noLimit ? 0 : used,
          style: BAR_STYLE,
        }, h('div', {
          key: 'fill',
          style: {
            height: '100%',
            width: noLimit ? '0%' : `${used}%`,
            borderRadius: '999px',
            background: barFillColor(used),
            transition: 'width 200ms ease',
          },
        })),
        h('div', { key: 'meta', style: META_STYLE }, [
          h('span', { key: 'used' }, noLimit
            ? t('window.noLimit')
            : exhausted
              ? t('window.exhausted')
              : t('window.used', { percent: percentText(used) })),
          noLimit ? null : h('span', { key: 'remaining' }, t('window.remaining', { percent: percentText(remaining) })),
        ]),
        h('div', { key: 'reset', style: ROW_LINE_STYLE }, resetLabel(win, t)),
      ])
    }

    function QianfanPlanBody(props) {
      const { data, t } = props
      if (!data) return null
      const hasPercent = data.usedPercent !== null && data.usedPercent !== undefined
      const pct = hasPercent ? clampPercent(data.usedPercent) : null
      const exhausted = pct !== null && pct >= 100
      const unitKey = data.unit === 'tokens' ? 'qianfan.unit.tokens' : 'qianfan.unit.credits'
      const unit = t(unitKey)
      const statusRaw = data.resourceStatus ? String(data.resourceStatus) : ''
      const statusKey = `qianfan.status.${statusRaw.toLowerCase()}`
      let statusLabel = statusRaw || null
      if (statusRaw.toLowerCase() === 'running') statusLabel = t('qianfan.status.running')
      else if (statusRaw.toLowerCase() === 'released') statusLabel = t('qianfan.status.released')
      const planBits = [data.planType, statusLabel].filter(Boolean)
      const planLine = planBits.length > 0 ? planBits.join(' · ') : t('qianfan.planFallback')

      return h('div', { style: { marginTop: '12px' } }, [
        h('div', {
          key: 'head',
          style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' },
        }, [
          h('span', { key: 'plan', style: { fontWeight: 600, fontSize: '13px', overflowWrap: 'anywhere' } }, planLine),
          h('span', {
            key: 'pct',
            style: {
              fontSize: '13px',
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              flexShrink: 0,
              color: exhausted ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)',
            },
          }, pct === null ? '—' : `${percentText(pct)}%`),
        ]),
        h('div', {
          key: 'bar',
          role: 'progressbar',
          'aria-label': t('panel.title'),
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': pct === null ? 0 : pct,
          style: BAR_STYLE,
        }, h('div', {
          key: 'fill',
          style: {
            height: '100%',
            width: pct === null ? '0%' : `${pct}%`,
            borderRadius: '999px',
            background: pct === null ? 'var(--dsw-alias-bg-layer-2)' : barFillColor(pct),
            transition: 'width 200ms ease',
          },
        })),
        h('div', { key: 'meta', style: META_STYLE }, [
          h('span', { key: 'used' }, pct === null
            ? t('qianfan.noQuota')
            : t('qianfan.used', { used: formatAmount(data.used), total: formatAmount(data.total), unit })),
          pct === null ? null : h('span', { key: 'remaining' }, t('qianfan.remaining', { remaining: formatAmount(data.remaining), unit })),
        ]),
        data.expiresAt ? h('div', { key: 'expires', style: ROW_LINE_STYLE }, t('qianfan.expires', { time: formatDateTime(data.expiresAt) })) : null,
        data.nextResetTime ? h('div', { key: 'reset', style: ROW_LINE_STYLE }, t('qianfan.nextReset', { time: formatDateTime(data.nextResetTime) })) : null,
      ])
    }

    function CopilotQuotaRow(props) {
      const { quota, label, t } = props
      if (!quota) return null
      const unlimited = quota.unlimited === true
      let used = quota.usedPercent === null || quota.usedPercent === undefined ? null : clampPercent(quota.usedPercent)
      if (used === null && !unlimited && Number(quota.entitlement) > 0
        && quota.remaining !== null && quota.remaining !== undefined) {
        used = clampPercent(((Number(quota.entitlement) - Number(quota.remaining)) / Number(quota.entitlement)) * 100)
      }
      const exhausted = !unlimited && used !== null && used >= 100
      const hasNumbers = quota.entitlement !== null && quota.entitlement !== undefined
        && quota.remaining !== null && quota.remaining !== undefined
      return h('div', { style: { marginTop: '12px' } }, [
        h('div', {
          key: 'head',
          style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' },
        }, [
          h('span', { key: 'label', style: { fontWeight: 600, fontSize: '13px' } }, label),
          h('span', {
            key: 'pct',
            style: {
              fontSize: '13px',
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              color: unlimited || used === null
                ? 'var(--dsw-alias-label-secondary)'
                : exhausted ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)',
            },
          }, unlimited || used === null ? '—' : `${percentText(used)}%`),
        ]),
        h('div', {
          key: 'bar',
          role: 'progressbar',
          'aria-label': label,
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': unlimited || used === null ? 0 : used,
          style: BAR_STYLE,
        }, h('div', {
          key: 'fill',
          style: {
            height: '100%',
            width: unlimited || used === null ? '0%' : `${used}%`,
            borderRadius: '999px',
            background: unlimited || used === null ? 'var(--dsw-alias-bg-layer-2)' : barFillColor(used),
            transition: 'width 200ms ease',
          },
        })),
        h('div', { key: 'meta', style: META_STYLE }, h('span', { key: 'remaining' },
          unlimited
            ? t('copilot.unlimited')
            : hasNumbers
              ? t('copilot.remainingOf', { remaining: formatAmount(quota.remaining), total: formatAmount(quota.entitlement) })
              : '—')),
      ])
    }

    function CopilotPlanBody(props) {
      const { data, t } = props
      if (!data) return null
      const quotas = data.quotas || {}
      const rows = [
        ['premium', 'copilot.quota.premium', quotas.premium],
        ['chat', 'copilot.quota.chat', quotas.chat],
        ['completions', 'copilot.quota.completions', quotas.completions],
      ].filter((entry) => copilotQuotaVisible(entry[2]))
      const children = [
        h('div', { key: 'plan', style: { marginTop: '12px', fontWeight: 600, fontSize: '13px' } }, copilotPlanLabel(data, t)),
      ]
      for (const [id, key, quota] of rows) {
        children.push(h(CopilotQuotaRow, { key: id, quota, label: t(key), t }))
      }
      if (rows.length === 0) {
        children.push(h('div', { key: 'no-quota', style: ROW_LINE_STYLE }, t('copilot.noQuota')))
      }
      if (data.resetAt) {
        children.push(h('div', { key: 'reset', style: ROW_LINE_STYLE }, t('copilot.resetAt', { time: formatDateTime(data.resetAt) })))
      }
      return h('div', { style: { marginTop: '2px' } }, children)
    }

    function qianfanSummaryText(data, t) {
      if (!data) return ''
      const unitKey = data.unit === 'tokens' ? 'qianfan.unit.tokens' : 'qianfan.unit.credits'
      const unit = t(unitKey)
      const statusRaw = data.resourceStatus ? String(data.resourceStatus) : ''
      let statusLabel = statusRaw || null
      if (statusRaw.toLowerCase() === 'running') statusLabel = t('qianfan.status.running')
      else if (statusRaw.toLowerCase() === 'released') statusLabel = t('qianfan.status.released')
      const plan = [data.planType, statusLabel].filter(Boolean).join(' · ')
      const hasPercent = data.usedPercent !== null && data.usedPercent !== undefined
      const pct = hasPercent ? `${percentText(data.usedPercent)}%` : '—'
      const parts = []
      if (plan) parts.push(plan)
      parts.push(`${t('qianfan.usedShort')} ${pct}`)
      if (hasPercent) {
        parts.push(t('qianfan.used', { used: formatAmount(data.used), total: formatAmount(data.total), unit }))
        parts.push(t('qianfan.remaining', { remaining: formatAmount(data.remaining), unit }))
      }
      if (data.expiresAt) parts.push(t('qianfan.expires', { time: formatDateTime(data.expiresAt) }))
      return parts.join(' · ')
    }

    function QianfanPanelIcon(props) {
      const edge = props && typeof props.size === 'number' && props.size > 0 ? props.size : 16
      return h('svg', {
        width: edge,
        height: edge,
        viewBox: '0 0 16 16',
        'aria-hidden': true,
        style: { display: 'block', flexShrink: 0 },
      }, [
        h('circle', { key: 'c', cx: 5, cy: 8, r: 2.6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 }),
        h('path', {
          key: 'p',
          d: 'M7.4 8H14 M11.2 5.8V8 M13.2 5.8V8',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      ])
    }

    function loginErrorText(code, message, t) {
      if (code === 'BROWSER_NOT_FOUND') return t('login.error.browserNotFound')
      if (code === 'BROWSER_LAUNCH_FAILED') return t('login.error.launchFailed', { message: message || 'unknown' })
      if (code === 'BROWSER_CLOSED') return t('login.error.browserClosed')
      if (code === 'LOGIN_TIMEOUT') return t('login.error.timeout')
      if (code === 'SAVE_FAILED') return t('login.error.saveFailed', { message: message || 'unknown' })
      if (code === 'NETWORK') return t('login.error.host')
      return t('error.generic', { message: message || code || 'unknown' })
    }

    function setupVerifyErrorText(result, t) {
      const code = result && result.code
      if (code === 'NOT_SUBSCRIPTION_KEY') return t('setup.notSubscriptionKey')
      if (code === 'INVALID_KEY') return t('setup.invalidKey')
      if (code === 'TIMEOUT') return t('error.timeout')
      if (code === 'UPSTREAM_UNREACHABLE') return t('error.unreachable')
      if (code === 'EMPTY_RESPONSE') return t('error.empty')
      return t('error.generic', { message: (result && (result.message || result.code)) || 'unknown' })
    }


    function modelVisibilityErrorText(result, t, provider) {
      const code = result && result.code
      if (code === 'INVALID_MODELS') return t('modelVisibility.invalidModels', { provider })
      if (code === 'VISIBILITY_UNAVAILABLE' || code === 'CATALOG_UNAVAILABLE' || code === 'UNKNOWN_PROVIDER') {
        return t('modelVisibility.unavailable', { provider })
      }
      if (code === 'VISIBILITY_UPDATE_FAILED' || code === 'STATE_WRITE_FAILED') {
        return t('modelVisibility.updateFailed', { provider, message: (result && result.message) || code })
      }
      if (code === 'VISIBILITY_VERIFY_FAILED') {
        return t('modelVisibility.verifyFailed', { provider, message: (result && result.message) || code })
      }
      return t('modelVisibility.saveFailed', { provider, message: (result && (result.message || result.code)) || 'unknown' })
    }


    function qianfanQuotaNoticeFromBody(body, t) {
      const code = body && body.code
      if (code === 'QIANFAN_COOKIE_REQUIRED') return { tone: 'info', text: t('login.status.missing') }
      if (code === 'QIANFAN_COOKIE_EXPIRED') return { tone: 'warn', text: t('qianfan.cookieExpired') }
      if (code === 'QIANFAN_NO_PLAN') return { tone: 'warn', text: t('qianfan.noPlan') }
      return { tone: 'error', text: errorText({ code: code || 'UNKNOWN', message: (body && body.message) || '', status: body && body.status }, t) }
    }

    function ThirdPartySetupPage(props) {
      const t = props && props.t
      const back = props && props.backToConversation
      if (typeof t !== 'function') throw new Error('Third-party setup page requires its translation function')

      const [active, setActive] = useState('minimax')
      const [cred, setCred] = useState({ minimax: null, qianfan: null, qianfanCookie: null, loading: true })
      const [miniKey, setMiniKey] = useState('')
      const [qianfanKey, setQianfanKey] = useState('')
      const [busy, setBusy] = useState(null)
      const [notice, setNotice] = useState({ minimax: null, qianfan: null })
      const [miniQuota, setMiniQuota] = useState(null)
      const [miniQuotaError, setMiniQuotaError] = useState(null)
      const [qfQuota, setQfQuota] = useState(null)
      const [qfQuotaNotice, setQfQuotaNotice] = useState(null)
      const [login, setLogin] = useState({ state: 'idle', code: null, message: null })
      const [cookie, setCookie] = useState('')
      const [manualBusy, setManualBusy] = useState(false)
      const [manualNotice, setManualNotice] = useState(null)
      const [extraVisibility, setExtraVisibility] = useState(() => ({
        minimax: { loading: true, refreshing: false, busy: false, availableModels: [], visibleModels: [], visibilitySupported: false, checked: [], notice: null, error: null },
        qianfan: { loading: true, refreshing: false, busy: false, availableModels: [], visibleModels: [], visibilitySupported: false, checked: [], notice: null, error: null },
      }))

      const [agModels, setAgModels] = useState({
        loading: true, refreshing: false, busy: false, models: [], sources: {}, checked: [], saved: [], configured: null, effective: null,
        cached: false, stale: false, fetchedAt: 0, error: null, notice: null,
      })
      const DEFAULT_AG_MODE = { mode: 'both', checkinEveryNSteps: 4, errorCheckinThreshold: 2, maxCheckinsPerTurn: 6, liveWatchErrorCheckin: false }
      const [agMode, setAgMode] = useState({ loading: true, busy: false, saved: null, draft: { ...DEFAULT_AG_MODE }, error: null, notice: null })
      const [agActivity, setAgActivity] = useState({ loading: true, refreshing: false, data: null, error: null })
      const [agVizUnit, setAgVizUnit] = useState('steps')
      const [agVizCategory, setAgVizCategory] = useState('all')
      const [agVizSessionId, setAgVizSessionId] = useState('__all__')
      const [onboarding, setOnboarding] = useState({ loading: true, running: false, data: null, notice: null, error: null })
      const [copilotQuota, setCopilotQuota] = useState(null)
      const [copilotError, setCopilotError] = useState(null)

      const refreshOnboarding = async (probeModels = false) => {
        setOnboarding((prev) => ({ ...prev, loading: !prev.data, error: null }))
        try {
          const response = await fetch(requestUrl(`${ONBOARDING_STATUS_PATH}${probeModels ? '?probeModels=1' : ''}`), { credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            setOnboarding((prev) => ({ ...prev, loading: false, data: body, error: null }))
            return
          }
          setOnboarding((prev) => ({ ...prev, loading: false, error: (body && (body.message || body.code)) || `HTTP ${response.status}` }))
        } catch (error) {
          setOnboarding((prev) => ({ ...prev, loading: false, error: error && error.message ? error.message : String(error) }))
        }
      }

      const runOnboarding = async () => {
        if (onboarding.running) return
        setOnboarding((prev) => ({ ...prev, running: true, notice: null, error: null }))
        try {
          const response = await fetch(requestUrl(ONBOARDING_RUN_PATH), { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            setOnboarding({ loading: false, running: false, data: body, notice: null, error: null })
            refreshAgModels()
            refreshAgActivity(false)
            return
          }
          setOnboarding((prev) => ({ ...prev, running: false, error: (body && (body.message || body.code)) || `HTTP ${response.status}` }))
        } catch (error) {
          setOnboarding((prev) => ({ ...prev, running: false, error: error && error.message ? error.message : String(error) }))
        }
      }

      const triggerAgyLogin = async () => {
        try {
          const response = await fetch(requestUrl(ONBOARDING_AGY_LOGIN_PATH), { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            setOnboarding((prev) => ({ ...prev, notice: { tone: 'ok', text: t('ob.loginOpened') } }))
            return
          }
          setOnboarding((prev) => ({ ...prev, notice: { tone: 'error', text: t('ob.loginFailed', { message: (body && (body.message || body.code)) || `HTTP ${response.status}` }) } }))
        } catch (error) {
          setOnboarding((prev) => ({ ...prev, notice: { tone: 'error', text: t('ob.loginFailed', { message: error && error.message ? error.message : String(error) }) } }))
        }
      }

      const refreshCopilotQuota = async () => {
        try {
          const response = await fetch(requestUrl(USAGE_PATHS.copilot), { credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            setCopilotQuota(body)
            setCopilotError(null)
            return
          }
          setCopilotQuota(null)
          setCopilotError(body || { code: `HTTP_${response.status}` })
        } catch (error) {
          setCopilotQuota(null)
          setCopilotError({ code: 'NETWORK', message: error && error.message ? error.message : String(error) })
        }
      }

      const updateAgMode = (patch) => setAgMode((prev) => ({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }))

      const refreshAgMode = async () => {
        updateAgMode({ loading: true, error: null })
        try {
          const response = await fetch(requestUrl(AG_MODE_PATH), { credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true && body.config) {
            const cfg = { ...DEFAULT_AG_MODE, ...body.config }
            updateAgMode({ loading: false, saved: cfg, draft: { ...cfg }, error: null })
            return
          }
          const text = (body && (body.message || body.code)) || `HTTP ${response.status}`
          updateAgMode({ loading: false, error: t('agMode.loadFailed', { message: text }) })
        } catch (error) {
          updateAgMode({ loading: false, error: t('agMode.loadFailed', { message: error && error.message ? error.message : String(error) }) })
        }
      }

      const saveAgMode = async () => {
        if (agMode.busy || agMode.loading) return
        const payload = { ...agMode.draft }
        updateAgMode({ busy: true, notice: null })
        try {
          const response = await fetch(requestUrl(AG_MODE_PATH), {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(payload),
          })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true && body.config) {
            const cfg = { ...DEFAULT_AG_MODE, ...body.config }
            updateAgMode({
              busy: false, saved: cfg, draft: { ...cfg }, error: null,
              notice: { tone: 'ok', text: t('agMode.saved', { label: t(`agMode.option.${cfg.mode}.title`) }) },
            })
            refreshAgActivity(false)
            return
          }
          const text = (body && (body.message || body.code)) || `HTTP ${response.status}`
          updateAgMode({ busy: false, notice: { tone: 'error', text: t('agMode.saveFailed', { message: text }) } })
        } catch (error) {
          updateAgMode({ busy: false, notice: { tone: 'error', text: t('agMode.saveFailed', { message: error && error.message ? error.message : String(error) }) } })
        }
      }

      const updateAgModels = (patch) => setAgModels((prev) => ({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }))

      const agKey = (row) => (row && row.provider && row.id ? `${row.provider}/${row.id}` : '')

      const refreshAgModels = async (force = false) => {
        updateAgModels(force ? { refreshing: true, notice: null } : { loading: true, error: null, notice: null })
        try {
          const response = await fetch(requestUrl(`${AG_MODELS_PATH}${force ? '?refresh=1' : ''}`), { credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            const models = Array.isArray(body.models)
              ? body.models.filter((row) => row && typeof row.provider === 'string' && typeof row.id === 'string')
              : []
            const saved = Array.isArray(body.selected) ? body.selected.filter((key) => typeof key === 'string') : []
            updateAgModels({
              loading: false, refreshing: false,
              models, sources: body.sources && typeof body.sources === 'object' ? body.sources : {},
              saved, checked: saved.slice(),
              configured: body.configured || null, effective: body.effective || null,
              cached: body.cached === true, stale: body.stale === true, fetchedAt: body.fetchedAt || 0,
              error: body.message ? t('agModels.unavailable') : null,
              notice: Array.isArray(body.errors) && body.errors.length > 0 && body.stale
                ? { tone: 'warn', text: t('agModels.stale', { message: body.errors.slice(0, 3).join('; ') }) }
                : null,
            })
            return
          }
          const text = (body && (body.message || body.code)) || `HTTP ${response.status}`
          updateAgModels((prev) => prev.models.length > 0
            ? { loading: false, refreshing: false, error: null, notice: { tone: 'error', text: t('agModels.loadFailed', { message: text }) } }
            : { loading: false, refreshing: false, models: [], checked: [], saved: [], error: t('agModels.loadFailed', { message: text }), notice: null })
        } catch (error) {
          const text = error && error.message ? error.message : String(error)
          updateAgModels((prev) => prev.models.length > 0
            ? { loading: false, refreshing: false, error: null, notice: { tone: 'error', text: t('agModels.loadFailed', { message: text }) } }
            : { loading: false, refreshing: false, models: [], checked: [], saved: [], error: t('agModels.loadFailed', { message: text }), notice: null })
        }
      }

      const saveAgModels = async () => {
        const current = agModels
        if (current.busy || current.refreshing) return
        const selected = current.checked.slice()
        updateAgModels({ busy: true, notice: null })
        try {
          const response = await fetch(requestUrl(AG_MODELS_PATH), {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ models: selected }),
          })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            const saved = Array.isArray(body.selected) ? body.selected.filter((key) => typeof key === 'string') : selected
            updateAgModels({
              busy: false,
              saved, checked: saved.slice(),
              models: Array.isArray(body.models) && body.models.length > 0 ? body.models : current.models,
              sources: body.sources && typeof body.sources === 'object' ? body.sources : current.sources,
              configured: body.configured || current.configured, effective: body.effective || current.effective,
              error: null,
              notice: { tone: 'ok', text: saved.length === 0 ? t('agModels.savedUnlimited') : t('agModels.saved', { count: saved.length }) },
            })
            return
          }
          const text = (body && (body.message || body.code)) || `HTTP ${response.status}`
          updateAgModels({ busy: false, notice: { tone: 'error', text: t('agModels.saveFailed', { message: text }) } })
        } catch (error) {
          updateAgModels({ busy: false, notice: { tone: 'error', text: t('agModels.saveFailed', { message: error && error.message ? error.message : String(error) }) } })
        }
      }

      const refreshAgActivity = async (manual = false) => {
        setAgActivity((prev) => ({ ...prev, refreshing: true, error: null }))
        try {
          const response = await fetch(requestUrl(`${AG_ACTIVITY_PATH}?limit=30${manual ? '&refresh=1' : ''}`), { credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            setAgActivity({ loading: false, refreshing: false, data: body, error: null })
            return
          }
          const text = (body && (body.message || body.code)) || `HTTP ${response.status}`
          setAgActivity((prev) => ({ ...prev, loading: false, refreshing: false, error: text }))
        } catch (error) {
          const text = error && error.message ? error.message : String(error)
          setAgActivity((prev) => ({ ...prev, loading: false, refreshing: false, error: text }))
        }
      }

      useEffect(() => {
        refreshAgActivity(false)
      }, [])

      const updateExtraVisibility = (provider, patch) => {
        setExtraVisibility((prev) => {
          const current = prev[provider]
          return { ...prev, [provider]: { ...current, ...(typeof patch === 'function' ? patch(current) : patch) } }
        })
      }

      const refreshCredentials = async () => {
        try {
          const response = await fetch(requestUrl(CREDENTIALS_PATH), { credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            setCred({ minimax: body.minimax || null, qianfan: body.qianfan || null, qianfanCookie: body.qianfanCookie || null, loading: false })
          } else {
            setCred((prev) => ({ ...prev, loading: false }))
          }
        } catch {
          setCred((prev) => ({ ...prev, loading: false }))
        }
      }

      const refreshMiniQuota = async () => {
        try {
          const response = await fetch(requestUrl(USAGE_PATHS.minimax), { credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            setMiniQuota(body)
            setMiniQuotaError(null)
            return
          }
          setMiniQuota(null)
          setMiniQuotaError({ code: (body && body.code) || `HTTP_${response.status}`, message: (body && body.message) || '', status: body && body.status })
        } catch (error) {
          setMiniQuota(null)
          setMiniQuotaError({ code: 'NETWORK', message: error && error.message ? error.message : String(error) })
        }
      }

      const refreshQianfanQuota = async () => {
        try {
          const response = await fetch(requestUrl(USAGE_PATHS.qianfan), { credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            setQfQuota(body)
            setQfQuotaNotice(null)
            return
          }
          setQfQuota(null)
          setQfQuotaNotice(qianfanQuotaNoticeFromBody(body || { code: `HTTP_${response.status}` }, t))
        } catch {
          setQfQuota(null)
          setQfQuotaNotice({ tone: 'error', text: t('error.network') })
        }
      }


      const refreshExtraVisibility = async (provider, force = false) => {
        const label = provider === 'minimax' ? t('provider.minimax') : t('provider.qianfan')
        updateExtraVisibility(provider, { refreshing: true, notice: null })
        try {
          const response = await fetch(requestUrl(`/plugins/minimax-quota/model-visibility/${provider}${force === true ? '?refresh=1' : ''}`), {
            credentials: 'same-origin', headers: { accept: 'application/json' },
          })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            const visible = Array.isArray(body.visibleModels)
              ? body.visibleModels.filter((id) => typeof id === 'string')
              : []
            const available = Array.isArray(body.availableModels)
              ? body.availableModels.filter((item) => item && typeof item.id === 'string')
              : []
            updateExtraVisibility(provider, {
              loading: false, refreshing: false,
              availableModels: available,
              visibleModels: visible,
              visibilitySupported: Boolean(body.visibilitySupported),
              checked: visible,
              error: body.visibilityError ? t('modelVisibility.unavailable', { provider: label }) : null,
              notice: body.visibilityRefreshError ? { tone: 'error', text: t('modelVisibility.saveFailed', { provider: label, message: body.visibilityRefreshError }) } : null,
            })
            return
          }
          const text = modelVisibilityErrorText(body || { code: `HTTP_${response.status}` }, t, label)
          updateExtraVisibility(provider, (prev) => prev.availableModels.length > 0
            ? { loading: false, refreshing: false, error: null, notice: { tone: 'error', text } }
            : { loading: false, refreshing: false, visibilitySupported: false, availableModels: [], visibleModels: [], checked: [], error: text, notice: null })
        } catch (error) {
          const text = t('modelVisibility.saveFailed', { provider: label, message: error && error.message ? error.message : String(error) })
          updateExtraVisibility(provider, (prev) => prev.availableModels.length > 0
            ? { loading: false, refreshing: false, error: null, notice: { tone: 'error', text } }
            : { loading: false, refreshing: false, visibilitySupported: false, availableModels: [], visibleModels: [], checked: [], error: text, notice: null })
        }
      }

      const saveModelVisibility = async (provider) => {
        const current = extraVisibility[provider]
        if (!current || current.busy || current.refreshing || current.checked.length === 0) return
        const label = provider === 'minimax' ? t('provider.minimax') : t('provider.qianfan')
        const selected = current.checked.slice()
        const previousVisible = Array.isArray(current.visibleModels) ? current.visibleModels.slice() : []
        updateExtraVisibility(provider, { busy: true, notice: null })
        try {
          const response = await fetch(requestUrl(`/plugins/minimax-quota/model-visibility/${provider}`), {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ models: selected }),
          })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            const visible = Array.isArray(body.visibleModels) ? body.visibleModels.filter((id) => typeof id === 'string') : selected
            updateExtraVisibility(provider, (prev) => ({
              busy: false, refreshing: false, loading: false,
              visibilitySupported: true,
              availableModels: Array.isArray(body.availableModels) ? body.availableModels : prev.availableModels,
              visibleModels: visible,
              checked: visible,
              error: null,
              notice: { tone: 'ok', text: t('modelVisibility.saved', { count: visible.length, provider: label }) },
            }))
            return
          }
          updateExtraVisibility(provider, {
            busy: false, checked: previousVisible,
            notice: { tone: 'error', text: modelVisibilityErrorText(body || { code: `HTTP_${response.status}` }, t, label) },
          })
        } catch (error) {
          updateExtraVisibility(provider, {
            busy: false, checked: previousVisible,
            notice: { tone: 'error', text: t('modelVisibility.saveFailed', { provider: label, message: error && error.message ? error.message : String(error) }) },
          })
        }
      }

      useEffect(() => {
        let cancelled = false
        refreshOnboarding(false)
        refreshCredentials()
        refreshMiniQuota()
        refreshQianfanQuota()
        refreshCopilotQuota()
        refreshExtraVisibility('minimax')
        refreshExtraVisibility('qianfan')
        refreshAgMode()
        refreshAgModels()
        ;(async () => {
          try {
            const response = await fetch(requestUrl('/plugins/minimax-quota/qianfan-login/status'), { credentials: 'same-origin', headers: { accept: 'application/json' } })
            const body = await response.json().catch(() => null)
            if (!cancelled && body && typeof body.state === 'string' && body.state !== 'idle') setLogin(body)
          } catch {}
        })()
        return () => {
          cancelled = true
        }
      }, [])

      useEffect(() => {
        if (!['launching', 'waiting', 'saving'].includes(login.state)) return undefined
        let cancelled = false
        const poll = async () => {
          try {
            const response = await fetch(requestUrl('/plugins/minimax-quota/qianfan-login/status'), { credentials: 'same-origin', headers: { accept: 'application/json' } })
            const body = await response.json().catch(() => null)
            if (cancelled || !body) return
            setLogin(body)
            if (body.state === 'saved') {
              window.dispatchEvent(new Event(REFRESH_EVENT))
              refreshCredentials()
              refreshQianfanQuota()
            }
          } catch {}
        }
        const timer = window.setInterval(poll, 1000)
        return () => {
          cancelled = true
          window.clearInterval(timer)
        }
      }, [login.state])

      async function saveKey(provider) {
        const value = (provider === 'minimax' ? miniKey : qianfanKey).trim()
        if (!value) {
          setNotice((prev) => ({ ...prev, [provider]: { tone: 'error', text: t('setup.keyRequired') } }))
          return
        }
        if (provider === 'minimax' && !value.startsWith('sk-cp-')) {
          setNotice((prev) => ({ ...prev, minimax: { tone: 'error', text: t('setup.notSubscriptionKey') } }))
          return
        }
        setBusy(provider)
        setNotice((prev) => ({ ...prev, [provider]: null }))
        try {
          const response = await fetch(requestUrl(CREDENTIALS_PATH), {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ provider, apiKey: value }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body || body.ok !== true) {
            setNotice((prev) => ({
              ...prev,
              [provider]: { tone: 'error', text: t('setup.saveFailed', { message: setupVerifyErrorText(body || { code: `HTTP_${response.status}` }, t) }) },
            }))
            return
          }
          if (provider === 'minimax') setMiniKey('')
          else setQianfanKey('')
          if (body.verified) {
            setNotice((prev) => ({ ...prev, [provider]: { tone: 'ok', text: t('setup.savedVerified') } }))
          } else {
            setNotice((prev) => ({
              ...prev,
              [provider]: { tone: 'warn', text: t('setup.savedUnverified', { message: setupVerifyErrorText({ code: body.code, message: body.message }, t) }) },
            }))
          }
          window.dispatchEvent(new Event(REFRESH_EVENT))
          refreshCredentials()
          refreshOnboarding(false)
          if (provider === 'minimax') refreshMiniQuota()
          else refreshQianfanQuota()
        } catch (error) {
          setNotice((prev) => ({
            ...prev,
            [provider]: { tone: 'error', text: t('setup.saveFailed', { message: error && error.message ? error.message : String(error) }) },
          }))
        } finally {
          setBusy(null)
        }
      }


      async function clearKey(provider) {
        setBusy('clear:' + provider)
        setNotice((prev) => ({ ...prev, [provider]: null }))
        try {
          const response = await fetch(requestUrl(CREDENTIALS_PATH), {
            method: 'DELETE',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ provider }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body || body.ok !== true) {
            setNotice((prev) => ({
              ...prev,
              [provider]: { tone: 'error', text: t('setup.clearFailed', { message: (body && (body.code || body.message)) || `HTTP ${response.status}` }) },
            }))
            return
          }
          setNotice((prev) => ({ ...prev, [provider]: { tone: 'info', text: t('setup.cleared') } }))
          window.dispatchEvent(new Event(REFRESH_EVENT))
          refreshCredentials()
          refreshOnboarding(false)
          if (provider === 'minimax') refreshMiniQuota()
          else refreshQianfanQuota()
        } catch (error) {
          setNotice((prev) => ({
            ...prev,
            [provider]: { tone: 'error', text: t('setup.clearFailed', { message: error && error.message ? error.message : String(error) }) },
          }))
        } finally {
          setBusy(null)
        }
      }

      async function startLogin() {
        setLogin({ state: 'launching', code: null, message: null })
        try {
          const response = await fetch(requestUrl('/plugins/minimax-quota/qianfan-login/start'), { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (body) setLogin(body)
          else setLogin({ state: 'failed', code: `HTTP_${response.status}`, message: '' })
        } catch (error) {
          setLogin({ state: 'failed', code: 'NETWORK', message: error && error.message ? error.message : String(error) })
        }
      }

      async function cancelLogin() {
        try {
          const response = await fetch(requestUrl('/plugins/minimax-quota/qianfan-login/cancel'), { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (body) setLogin(body)
        } catch {}
      }

      async function saveManualCookie() {
        const value = cookie.trim()
        if (!value) {
          setManualNotice({ tone: 'error', text: t('login.error.empty') })
          return
        }
        setManualBusy(true)
        setManualNotice(null)
        try {
          const response = await fetch(requestUrl(COOKIE_PATH), {
            method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ cookie: value }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body || body.ok !== true) {
            setManualNotice({ tone: 'error', text: t('login.error.save', { message: (body && (body.code || body.message)) || `HTTP ${response.status}` }) })
            return
          }
          setCookie('')
          setManualNotice({ tone: 'ok', text: t('login.status.saved') })
          window.dispatchEvent(new Event(REFRESH_EVENT))
          refreshCredentials()
          refreshQianfanQuota()
        } catch (error) {
          setManualNotice({ tone: 'error', text: t('login.error.save', { message: error && error.message ? error.message : String(error) }) })
        } finally {
          setManualBusy(false)
        }
      }

      async function clearManualCookie() {
        setManualBusy(true)
        setManualNotice(null)
        try {
          const response = await fetch(requestUrl(COOKIE_PATH), { method: 'DELETE', credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body || body.ok !== true) {
            setManualNotice({ tone: 'error', text: t('login.error.save', { message: (body && (body.code || body.message)) || `HTTP ${response.status}` }) })
            return
          }
          setQfQuota(null)
          setQfQuotaNotice({ tone: 'info', text: t('login.status.missing') })
          setManualNotice({ tone: 'info', text: t('login.status.cleared') })
          window.dispatchEvent(new Event(REFRESH_EVENT))
          refreshCredentials()
        } catch (error) {
          setManualNotice({ tone: 'error', text: t('login.error.save', { message: error && error.message ? error.message : String(error) }) })
        } finally {
          setManualBusy(false)
        }
      }

      const toneColor = (tone) => tone === 'error'
        ? 'var(--dsw-alias-state-error-primary)'
        : tone === 'warn'
          ? 'var(--dsw-alias-state-warn-primary)'
          : tone === 'ok'
            ? 'var(--dsw-alias-state-success-primary)'
            : 'var(--dsw-alias-label-secondary)'

      const credentialStatusText = (info) => {
        if (!info) return t('setup.status.loading')
        if (!info.configured) return t('setup.status.notConfigured')
        if (info.masked) return t('setup.status.configured', { masked: info.masked })
        return t('setup.status.configuredNoMask')
      }

      const inputStyle = {
        display: 'block',
        width: '100%',
        height: '36px',
        boxSizing: 'border-box',
        marginTop: '6px',
        padding: '0 10px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
        fontFamily: 'inherit',
        outline: 'none',
      }
      const primaryBtn = {
        height: '34px',
        padding: '0 14px',
        border: '1px solid var(--dsw-alias-brand-primary)',
        borderRadius: '8px',
        background: 'transparent',
        color: 'var(--dsw-alias-brand-primary)',
        fontSize: '12px',
        fontWeight: 600,
        fontFamily: 'inherit',
        cursor: busy !== null ? 'default' : 'pointer',
        opacity: busy !== null ? 0.6 : 1,
      }
      const secondaryBtn = {
        height: '34px',
        padding: '0 12px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '12px',
        fontFamily: 'inherit',
        cursor: busy !== null || manualBusy ? 'default' : 'pointer',
        opacity: busy !== null || manualBusy ? 0.6 : 1,
      }
      const linkStyle = {
        fontSize: '12px',
        color: 'var(--dsw-alias-brand-primary)',
        textDecoration: 'none',
        whiteSpace: 'nowrap',
      }
      const cardStyle = {
        padding: '20px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '14px',
        background: 'var(--dsw-alias-bg-layer-1)',
        boxSizing: 'border-box',
      }
      const labelStyle = { display: 'block', marginTop: '12px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }
      const sectionTitleStyle = {
        marginTop: '16px',
        paddingTop: '12px',
        borderTop: '1px solid var(--dsw-alias-border-l1)',
        fontSize: '12px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-secondary)',
      }
      const noticeStyle = (tone) => ({ marginTop: '10px', fontSize: '12px', lineHeight: '1.6', color: toneColor(tone), overflowWrap: 'anywhere' })

      const tabs = h('div', {
        role: 'tablist',
        'aria-label': t('provider.switchAria'),
        style: { display: 'flex', gap: '2px', marginTop: '14px', padding: '2px', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-2)' },
      }, PROVIDERS.map((provider) => {
        const isActive = provider === active
        return h('button', {
          key: provider,
          type: 'button',
          role: 'tab',
          'aria-selected': isActive ? 'true' : 'false',
          onClick: () => setActive(provider),
          style: {
            flex: '1 1 0',
            height: '28px',
            padding: '0 10px',
            border: isActive ? '1px solid var(--dsw-alias-border-l1)' : '1px solid transparent',
            borderRadius: '6px',
            background: isActive ? 'var(--dsw-alias-bg-overlay)' : 'transparent',
            color: isActive ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
            fontSize: '13px',
            fontWeight: isActive ? 600 : 400,
            fontFamily: 'inherit',
            cursor: 'pointer',
          },
        }, t(`provider.${provider}`))
      }))

      const modelVisibilitySection = (provider, label) => {
        const vis = extraVisibility[provider]
        const available = Array.isArray(vis.availableModels) ? vis.availableModels : []
        const visible = Array.isArray(vis.visibleModels) ? vis.visibleModels : []
        const checked = Array.isArray(vis.checked) ? vis.checked : []
        const availableIds = available.map((item) => item.id)
        const checkedSet = new Set(checked)
        const allSelected = available.length > 0 && availableIds.every((id) => checkedSet.has(id))
        const unchanged = checked.length === visible.length && checked.every((id, index) => id === visible[index])
        const busy = vis.busy === true || vis.refreshing === true
        const optionsDisabled = busy || vis.loading === true || vis.visibilitySupported !== true || available.length === 0
        const saveDisabled = optionsDisabled || checked.length === 0 || unchanged
        const selectAllDisabled = optionsDisabled || allSelected
        const resetDisabled = optionsDisabled || unchanged
        const refreshDisabled = busy
        const buttonStyle = (disabled) => ({ ...secondaryBtn, opacity: disabled ? 0.55 : 1, cursor: disabled ? 'default' : 'pointer' })
        const toggleChecked = (id, on) => updateExtraVisibility(provider, (current) => {
          const next = new Set(current.checked)
          if (on) next.add(id)
          else next.delete(id)
          return { checked: current.availableModels.map((item) => item.id).filter((value) => next.has(value)), notice: null }
        })
        const selectAll = () => updateExtraVisibility(provider, { checked: availableIds.slice(), notice: null })
        const resetChecked = () => updateExtraVisibility(provider, { checked: visible.slice(), notice: null })
        const refreshButton = (key) => h('button', {
          key, type: 'button', disabled: refreshDisabled, onClick: () => refreshExtraVisibility(provider, true), style: buttonStyle(refreshDisabled),
        }, vis.refreshing ? t('modelVisibility.refreshing') : t('modelVisibility.refresh'))
        const nodes = [
          h('div', { key: 'model-heading', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' } }, [
            h('span', { key: 'label' }, t('modelVisibility.label', { provider: label })),
            vis.visibilitySupported && available.length > 0
              ? h('span', { key: 'checked-count', style: { fontSize: '11px', fontWeight: 400 } }, t('modelVisibility.checkedCount', { count: checked.length, total: available.length }))
              : null,
          ]),
        ]
        if (vis.loading) {
          nodes.push(h('div', { key: 'loading', style: { marginTop: '8px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('pill.loading')))
        } else if (!vis.visibilitySupported) {
          nodes.push(h('div', { key: 'unavailable', role: 'status', style: noticeStyle('warn') }, vis.error || t('modelVisibility.unavailable', { provider: label })))
          nodes.push(h('div', { key: 'refresh-row', style: { display: 'flex', gap: '8px', marginTop: '8px' } }, [refreshButton('refresh')]))
        } else if (available.length === 0) {
          nodes.push(h('div', { key: 'no-models', style: { marginTop: '8px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('modelVisibility.noModels', { provider: label })))
          nodes.push(h('div', { key: 'refresh-row', style: { display: 'flex', gap: '8px', marginTop: '8px' } }, [refreshButton('refresh')]))
        } else {
          nodes.push(h('div', {
            key: 'model-options',
            role: 'group',
            'aria-label': t('modelVisibility.label', { provider: label }),
            style: { display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '8px', maxHeight: '360px', overflowY: 'auto', paddingRight: '4px' },
          }, available.map((item) => {
            const isChecked = checkedSet.has(item.id)
            return h('label', {
              key: item.id,
              style: {
                display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 10px', boxSizing: 'border-box',
                border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px',
                background: isChecked ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
                cursor: optionsDisabled ? 'default' : 'pointer', opacity: optionsDisabled ? 0.6 : 1,
              },
            }, [
              h('input', {
                key: 'checkbox', type: 'checkbox', checked: isChecked, disabled: optionsDisabled,
                'aria-label': item.name || item.id,
                onChange: (event) => toggleChecked(item.id, event.target.checked),
                style: { flex: '0 0 auto', margin: '3px 0 0', cursor: optionsDisabled ? 'default' : 'pointer' },
              }),
              h('span', { key: 'text', style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } }, [
                h('span', { key: 'name', style: { fontSize: '12px', lineHeight: '1.5', color: 'var(--dsw-alias-label-primary)' } }, item.name || item.id),
                h('span', {
                  key: 'id',
                  style: {
                    fontSize: '11px', lineHeight: '1.5', fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
                    color: 'var(--dsw-alias-label-secondary)', wordBreak: 'break-all',
                  },
                }, item.id),
              ]),
            ])
          })))
          nodes.push(h('div', { key: 'model-hint', style: { marginTop: '6px', fontSize: '11px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' } }, t('modelVisibility.hint', { provider: label })))
          nodes.push(h('div', { key: 'model-actions', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '10px' } }, [
            h('button', {
              key: 'save', type: 'button', disabled: saveDisabled, onClick: () => saveModelVisibility(provider),
              style: { ...primaryBtn, opacity: saveDisabled ? 0.55 : 1, cursor: saveDisabled ? 'default' : 'pointer' },
            }, vis.busy ? t('modelVisibility.saving') : t('modelVisibility.save')),
            h('button', {
              key: 'select-all', type: 'button', disabled: selectAllDisabled, onClick: selectAll, style: buttonStyle(selectAllDisabled),
            }, t('modelVisibility.selectAll')),
            h('button', {
              key: 'reset', type: 'button', disabled: resetDisabled, onClick: resetChecked, style: buttonStyle(resetDisabled),
            }, t('modelVisibility.resetChecked')),
            refreshButton('refresh'),
          ]))
          nodes.push(h('div', { key: 'saved', style: { marginTop: '8px', fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' } },
            t('modelVisibility.visibleCount', { count: visible.length, provider: label })))
          if (vis.notice) {
            nodes.push(h('div', { key: 'notice', role: 'status', style: noticeStyle(vis.notice.tone) }, vis.notice.text))
          }
        }
        return h('div', { key: `model-visibility-${provider}`, style: { marginTop: '14px', paddingTop: '12px', borderTop: '1px solid var(--dsw-alias-border-l1)' } }, nodes)
      }

      const focusSubscriptionKey = () => {
        const targetTab = (cred.minimax && cred.minimax.configured) ? 'qianfan' : 'minimax'
        setActive(targetTab)
        setTimeout(() => {
          const el = globalThis.document && globalThis.document.getElementById(targetTab === 'minimax' ? 'setup-minimax-key' : 'setup-qianfan-key')
          if (el) {
            try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }) } catch {}
            try { el.focus() } catch {}
          }
        }, 60)
      }

      const onboardingSection = (() => {
        const ob = onboarding
        const data = ob.data
        const done = data ? (data.completedCount || 0) : 0
        const total = data ? (data.totalCount || 5) : 5
        const pct = data ? (data.progressPct || 0) : 0
        const allReady = Boolean(data && data.allReady)
        const blocking = data && Array.isArray(data.steps) ? data.steps.find((s) => s.id === data.blockingStepId) : null
        const mainBtnLabel = ob.running
          ? t('ob.btn.running')
          : (allReady ? t('ob.btn.recheck') : (data && blocking && blocking.status === 'action_required' ? t('ob.btn.resume') : t('ob.btn.run')))
        const barColor = allReady ? 'var(--dsw-alias-state-success-primary, #10b981)' : 'var(--dsw-alias-brand-primary, #3b82f6)'
        const cardNodes = [
          h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' } }, [
            h('div', { key: 'tw', style: { minWidth: 0, flex: '1 1 260px' } }, [
              h('div', { key: 'title', style: { fontSize: '15px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, t('ob.title')),
              h('div', { key: 'sub', style: { marginTop: '3px', fontSize: '12px', lineHeight: '1.6', color: 'var(--dsw-alias-label-secondary)' } }, t('ob.subtitle')),
            ]),
            h('button', {
              key: 'run', type: 'button', disabled: ob.running, onClick: runOnboarding,
              style: { ...primaryBtn, height: '36px', padding: '0 16px', opacity: ob.running ? 0.65 : 1, cursor: ob.running ? 'default' : 'pointer', flex: 'none' },
            }, mainBtnLabel),
          ]),
          h('div', { key: 'prog-wrap', style: { marginTop: '12px' } }, [
            h('div', { key: 'prog-row', style: { display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: 'var(--dsw-alias-label-secondary)', marginBottom: '4px' } }, [
              h('span', { key: 'lbl' }, t('ob.progress', { done, total, pct })),
              allReady ? h('span', { key: 'ok', style: { color: 'var(--dsw-alias-state-success-primary, #10b981)', fontWeight: 600 } }, '✓ 5 / 5 就绪') : null,
            ]),
            h('div', { key: 'track', style: { height: '8px', borderRadius: '999px', overflow: 'hidden', background: 'var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.2))' } }, [
              h('div', { key: 'fill', style: { height: '100%', width: `${ob.running ? Math.max(20, pct) : pct}%`, background: barColor, borderRadius: '999px', transition: 'width 0.25s ease' } }),
            ]),
          ]),
        ]

        const nowText = ob.running ? t('ob.runningNow') : (data ? data.currentWhat : '')
        const nextText = ob.running ? t('ob.runningNext') : (data ? data.nextTodo : '')
        if (nowText || nextText) {
          const actionButtons = []
          if (!ob.running && blocking) {
            if (blocking.actionType === 'open_download' && blocking.actionUrl) {
              actionButtons.push(h('a', {
                key: 'dl', href: blocking.actionUrl, target: '_blank', rel: 'noopener noreferrer',
                style: { ...secondaryBtn, display: 'inline-flex', alignItems: 'center', textDecoration: 'none' },
              }, t('ob.btn.download')))
            } else if (blocking.actionType === 'agy_login') {
              actionButtons.push(h('button', { key: 'login', type: 'button', onClick: triggerAgyLogin, style: secondaryBtn }, t('ob.btn.agyLogin')))
            } else if (blocking.actionType === 'focus_key') {
              actionButtons.push(h('button', { key: 'fk', type: 'button', onClick: focusSubscriptionKey, style: secondaryBtn }, t('ob.btn.focusKey')))
            }
          }
          cardNodes.push(h('div', {
            key: 'guidance',
            style: {
              marginTop: '10px', padding: '10px 12px', borderRadius: '10px',
              background: allReady ? 'color-mix(in srgb, var(--dsw-alias-state-success-primary, #10b981) 10%, var(--dsw-alias-bg-layer-2))' : 'var(--dsw-alias-bg-layer-2)',
              borderLeft: `3px solid ${barColor}`,
              fontSize: '12px', lineHeight: '1.65',
            },
          }, [
            nowText ? h('div', { key: 'now', style: { color: 'var(--dsw-alias-label-primary)', fontWeight: 600 } }, `${t('ob.nowLabel')}：${nowText}`) : null,
            nextText ? h('div', { key: 'next', style: { marginTop: '3px', color: 'var(--dsw-alias-label-secondary)' } }, `${t('ob.nextLabel')}：${nextText}`) : null,
            actionButtons.length > 0 ? h('div', { key: 'acts', style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '8px' } }, actionButtons) : null,
          ]))
        }

        if (ob.error) cardNodes.push(h('div', { key: 'err', role: 'status', style: noticeStyle('error') }, ob.error))
        if (ob.notice) cardNodes.push(h('div', { key: 'ntc', role: 'status', style: noticeStyle(ob.notice.tone) }, ob.notice.text))
        if (data && Array.isArray(data.appliedActions) && data.appliedActions.length > 0) {
          cardNodes.push(h('div', { key: 'applied', style: { marginTop: '8px', fontSize: '11.5px', color: 'var(--dsw-alias-state-success-primary, #10b981)', lineHeight: '1.6' } }, `${t('ob.appliedTitle')}${data.appliedActions.join(' · ')}`))
        }

        if (data && Array.isArray(data.steps)) {
          const stepRows = data.steps.map((s) => {
            const color = s.status === 'done'
              ? 'var(--dsw-alias-state-success-primary, #10b981)'
              : s.status === 'action_required'
                ? 'var(--dsw-alias-state-warn-primary, #f59e0b)'
                : 'var(--dsw-alias-label-secondary)'
            const badgeText = s.status === 'done' ? t('ob.stepDone') : s.status === 'action_required' ? t('ob.stepAction') : t('ob.stepPending')
            return h('div', { key: s.id, style: { display: 'flex', alignItems: 'baseline', gap: '8px', padding: '5px 0', borderBottom: '1px solid var(--dsw-alias-border-l1)', fontSize: '12px' } }, [
              h('span', { key: 'ic', style: { color, fontWeight: 700, width: '16px', flex: 'none' } }, s.status === 'done' ? '✓' : String(s.index)),
              h('span', { key: 'tt', style: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)', flex: 'none' } }, s.title),
              h('span', { key: 'sm', style: { color: 'var(--dsw-alias-label-secondary)', flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' } }, s.summary),
              h('span', { key: 'bg', style: { color, fontSize: '11px', flex: 'none' } }, badgeText),
            ])
          })
          cardNodes.push(h('details', { key: 'steps', open: !allReady, style: { marginTop: '10px' } }, [
            h('summary', { key: 'sum', style: { fontSize: '11.5px', cursor: 'pointer', color: 'var(--dsw-alias-label-secondary)' } }, t('ob.detailsToggle', { done, total })),
            h('div', { key: 'list', style: { marginTop: '6px' } }, stepRows),
          ]))
        }

        return h('div', { key: 'onboarding-section', style: { ...cardStyle, marginTop: '14px' } }, cardNodes)
      })()

      const minimaxCard = h('div', { style: cardStyle }, [
        h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } }, [
          h('div', { key: 'title', style: { fontSize: '15px', fontWeight: 600 } }, 'MiniMax'),
          h('div', { key: 'status', style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, credentialStatusText(cred.minimax)),
        ]),
        h('div', { key: 'key-row', style: { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px', flexWrap: 'wrap' } }, [
          h('input', {
            key: 'key',
            id: 'setup-minimax-key',
            type: 'password',
            value: miniKey,
            autoComplete: 'off',
            spellCheck: false,
            placeholder: t('setup.minimax.keyPlaceholder'),
            onChange: (event) => setMiniKey(event.target.value),
            style: { ...inputStyle, flex: '1 1 240px', width: 'auto', marginTop: 0 },
          }),
          h('button', { key: 'save', type: 'button', disabled: busy !== null, onClick: () => saveKey('minimax'), style: primaryBtn }, busy === 'minimax' ? t('setup.saving') : t('ob.saveAndConnect')),
          cred.minimax && cred.minimax.configured ? h('button', { key: 'clear', type: 'button', disabled: busy !== null, onClick: () => clearKey('minimax'), style: secondaryBtn }, busy === 'clear:minimax' ? t('setup.clearing') : t('setup.clear')) : null,
          h('a', { key: 'get', href: 'https://platform.minimax.cn/console/plan', target: '_blank', rel: 'noopener noreferrer', style: linkStyle }, `${t('setup.minimax.getKey')} ↗`),
        ]),
        notice.minimax ? h('div', { key: 'notice', role: 'status', style: noticeStyle(notice.minimax.tone) }, notice.minimax.text) : null,
        h('div', { key: 'quota-title', style: sectionTitleStyle }, t('setup.quotaTitle.minimax')),
        miniQuota
          ? h('div', { key: 'quota' }, [
              h(QuotaWindowRow, { key: 'five', win: miniQuota.fiveHour, label: t('window.fiveHour'), t }),
              h(QuotaWindowRow, { key: 'week', win: miniQuota.weekly, label: t('window.weekly'), t }),
            ])
          : h('div', { key: 'quota-na', style: { marginTop: '8px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } },
              miniQuotaError
                ? (miniQuotaError.code === 'MISSING_CREDENTIAL' ? t('setup.quotaNotAvailable') : errorText(miniQuotaError, t))
                : t('pill.loading')),
        h('details', { key: 'mv-wrap', style: { marginTop: '12px' } }, [
          h('summary', { key: 'sum', style: { fontSize: '12px', cursor: 'pointer', color: 'var(--dsw-alias-label-secondary)' } }, t('ob.modelFilterToggle', { provider: t('provider.minimax') })),
          modelVisibilitySection('minimax', t('provider.minimax')),
        ]),
      ])

      const activeLogin = ['launching', 'waiting', 'saving'].includes(login.state)
      const loginLabel = login.state === 'launching'
        ? t('login.launching')
        : login.state === 'waiting'
          ? t('login.waiting')
          : login.state === 'saving'
            ? t('login.saving')
            : (cred.qianfanCookie && cred.qianfanCookie.configured ? t('login.relogin') : t('login.oneClick'))

      const qianfanCard = h('div', { style: cardStyle }, [
        h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } }, [
          h('div', { key: 'title', style: { fontSize: '15px', fontWeight: 600 } }, '百度千帆 Token Plan'),
          h('div', { key: 'status', style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, credentialStatusText(cred.qianfan)),
        ]),
        h('div', { key: 'key-row', style: { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px', flexWrap: 'wrap' } }, [
          h('input', {
            key: 'key',
            id: 'setup-qianfan-key',
            type: 'password',
            value: qianfanKey,
            autoComplete: 'off',
            spellCheck: false,
            placeholder: t('setup.qianfan.keyPlaceholder'),
            onChange: (event) => setQianfanKey(event.target.value),
            style: { ...inputStyle, flex: '1 1 240px', width: 'auto', marginTop: 0 },
          }),
          h('button', { key: 'save', type: 'button', disabled: busy !== null, onClick: () => saveKey('qianfan'), style: primaryBtn }, busy === 'qianfan' ? t('setup.saving') : t('ob.saveAndConnect')),
          cred.qianfan && cred.qianfan.configured ? h('button', { key: 'clear', type: 'button', disabled: busy !== null, onClick: () => clearKey('qianfan'), style: secondaryBtn }, busy === 'clear:qianfan' ? t('setup.clearing') : t('setup.clear')) : null,
          h('a', { key: 'get', href: 'https://console.bce.baidu.com/qianfan/resource/token-plan', target: '_blank', rel: 'noopener noreferrer', style: linkStyle }, `${t('setup.qianfan.getKey')} ↗`),
        ]),
        notice.qianfan ? h('div', { key: 'notice', role: 'status', style: noticeStyle(notice.qianfan.tone) }, notice.qianfan.text) : null,
        h('div', { key: 'cookie-row', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginTop: '14px', paddingTop: '12px', borderTop: '1px solid var(--dsw-alias-border-l1)' } }, [
          h('span', { key: 'cs', style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } },
            `${t('setup.qianfan.cookieSection')}：${cred.qianfanCookie && cred.qianfanCookie.configured ? t('setup.qianfan.cookieConfigured') : t('setup.qianfan.cookieNotConfigured')}`),
          h('div', { key: 'la', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
            h('button', {
              key: 'go', type: 'button', disabled: activeLogin, onClick: startLogin,
              style: { ...secondaryBtn, borderColor: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-brand-primary)', opacity: activeLogin ? 0.65 : 1 },
            }, loginLabel),
            activeLogin ? h('button', { key: 'cancel', type: 'button', onClick: cancelLogin, style: secondaryBtn }, t('login.cancel')) : null,
          ]),
        ]),
        activeLogin ? h('div', {
          key: 'waiting', role: 'status',
          style: { marginTop: '10px', padding: '10px 12px', borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-2)', fontSize: '12px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' },
        }, t('login.waitingHint')) : null,
        login.state === 'saved' ? h('div', { key: 'saved', role: 'status', style: noticeStyle('ok') }, t('login.success'))
          : login.state === 'failed' ? h('div', { key: 'failed', role: 'alert', style: noticeStyle('error') }, loginErrorText(login.code, login.message, t))
            : login.state === 'cancelled' ? h('div', { key: 'cancelled', role: 'status', style: noticeStyle('info') }, t('login.cancelled'))
              : null,
        h('div', { key: 'quota-title', style: { marginTop: '12px', fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' } }, t('setup.quotaTitle.qianfan')),
        qfQuota
          ? h('div', { key: 'quota', style: { marginTop: '4px' } }, h(QianfanPlanBody, { data: qfQuota, t }))
          : (qfQuotaNotice ? h('div', { key: 'quota-notice', role: 'status', style: noticeStyle(qfQuotaNotice.tone) }, qfQuotaNotice.text) : null),
        h('details', { key: 'mv-wrap', style: { marginTop: '12px' } }, [
          h('summary', { key: 'sum', style: { fontSize: '12px', cursor: 'pointer', color: 'var(--dsw-alias-label-secondary)' } }, t('ob.modelFilterToggle', { provider: t('provider.qianfan') })),
          modelVisibilitySection('qianfan', t('provider.qianfan')),
        ]),
        h('details', { key: 'advanced', style: { marginTop: '14px', paddingTop: '12px', borderTop: '1px solid var(--dsw-alias-border-l1)' } }, [
          h('summary', { key: 'summary', style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer' } }, t('login.advanced')),
          h('div', { key: 'manual', style: { marginTop: '10px' } }, [
            h('label', { key: 'label', htmlFor: 'minimax-quota-cookie-input', style: { display: 'block', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('login.cookieLabel')),
            h('textarea', {
              key: 'cookie',
              id: 'minimax-quota-cookie-input',
              value: cookie,
              rows: 4,
              spellCheck: false,
              autoComplete: 'off',
              placeholder: t('login.cookiePlaceholder'),
              onChange: (event) => setCookie(event.target.value),
              style: {
                display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '6px', padding: '8px 10px',
                border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '8px',
                background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
                fontSize: '12px', lineHeight: '1.6', fontFamily: 'inherit', resize: 'vertical', outline: 'none',
              },
            }),
            h('div', { key: 'actions', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '10px' } }, [
              h('button', { key: 'save', type: 'button', disabled: manualBusy, onClick: saveManualCookie, style: secondaryBtn }, t('login.save')),
              h('button', { key: 'clear', type: 'button', disabled: manualBusy, onClick: clearManualCookie, style: secondaryBtn }, t('login.clear')),
            ]),
            manualNotice ? h('div', { key: 'manual-notice', role: 'status', style: noticeStyle(manualNotice.tone) }, manualNotice.text) : null,
          ]),
        ]),
        h('div', { key: 'hint', style: { marginTop: '12px', fontSize: '11px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' } }, t('login.hint')),
      ])


      const agModeSection = (() => {
        const m = agMode
        const draft = m.draft || DEFAULT_AG_MODE
        const saved = m.saved
        const disabled = m.loading === true || m.busy === true
        const unchanged = Boolean(saved)
          && saved.mode === draft.mode
          && saved.checkinEveryNSteps === draft.checkinEveryNSteps
          && saved.errorCheckinThreshold === draft.errorCheckinThreshold
          && saved.maxCheckinsPerTurn === draft.maxCheckinsPerTurn
          && Boolean(saved.liveWatchErrorCheckin) === Boolean(draft.liveWatchErrorCheckin)
        const saveDisabled = disabled || unchanged
        const modeOptions = ['both', 'auto_checkin', 'live_watch']
        const selectStyle = {
          height: '28px', padding: '0 8px', borderRadius: '6px',
          border: '1px solid var(--dsw-alias-border-l1)',
          background: 'var(--dsw-alias-bg-layer-2)',
          color: 'var(--dsw-alias-label-primary)',
          fontSize: '12px', fontFamily: 'inherit',
        }
        const nodes = [
          h('div', { key: 'heading', style: { fontSize: '15px', fontWeight: 600 } }, t('agMode.label')),
          h('div', { key: 'desc', style: { marginTop: '4px', fontSize: '12px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' } }, t('agMode.hint')),
        ]
        if (m.loading) {
          nodes.push(h('div', { key: 'loading', style: { marginTop: '10px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('agMode.loading')))
        } else {
          if (m.error) nodes.push(h('div', { key: 'error', role: 'status', style: noticeStyle('warn') }, m.error))
          nodes.push(h('div', { key: 'options', role: 'radiogroup', 'aria-label': t('agMode.label'), style: { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '10px' } }, modeOptions.map((opt) => {
            const active = draft.mode === opt
            return h('label', {
              key: opt,
              style: {
                display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '12px 14px', boxSizing: 'border-box',
                border: active ? '1px solid var(--dsw-alias-state-info-primary, #3b82f6)' : '1px solid var(--dsw-alias-border-l1)',
                borderRadius: '10px',
                background: active ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
                cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.65 : 1,
              },
            }, [
              h('input', {
                key: 'radio', type: 'radio', name: 'ag-commander-mode', value: opt, checked: active, disabled,
                onChange: () => updateAgMode((prev) => ({ draft: { ...prev.draft, mode: opt }, notice: null })),
                style: { flex: '0 0 auto', margin: '3px 0 0', cursor: disabled ? 'default' : 'pointer' },
              }),
              h('span', { key: 'body', style: { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 } }, [
                h('span', { key: 'title', style: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, t(`agMode.option.${opt}.title`)),
                h('span', { key: 'desc', style: { fontSize: '12px', lineHeight: '1.6', color: 'var(--dsw-alias-label-secondary)' } }, t(`agMode.option.${opt}.desc`)),
              ]),
            ])
          })))
          const showStepParams = draft.mode === 'auto_checkin' || draft.mode === 'both'
          const paramItems = []
          if (showStepParams) {
            paramItems.push(h('label', { key: 'steps', style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, [
              h('span', { key: 'lbl' }, t('agMode.stepsLabel')),
              h('select', {
                key: 'sel', value: String(draft.checkinEveryNSteps), disabled, style: selectStyle,
                onChange: (e) => updateAgMode((prev) => ({ draft: { ...prev.draft, checkinEveryNSteps: Number(e.target.value) || 4 }, notice: null })),
              }, [2, 4, 6, 8, 10].map((n) => h('option', { key: n, value: String(n) }, t('agMode.stepsUnit', { n })))),
            ]))
            paramItems.push(h('label', { key: 'errors', style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, [
              h('span', { key: 'lbl' }, t('agMode.errorsLabel')),
              h('select', {
                key: 'sel', value: String(draft.errorCheckinThreshold), disabled, style: selectStyle,
                onChange: (e) => updateAgMode((prev) => ({ draft: { ...prev.draft, errorCheckinThreshold: Number(e.target.value) || 2 }, notice: null })),
              }, [1, 2, 3, 5].map((n) => h('option', { key: n, value: String(n) }, t('agMode.errorsUnit', { n })))),
            ]))
            paramItems.push(h('label', { key: 'max', style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, [
              h('span', { key: 'lbl' }, t('agMode.maxCheckinsLabel')),
              h('select', {
                key: 'sel', value: String(draft.maxCheckinsPerTurn), disabled, style: selectStyle,
                onChange: (e) => updateAgMode((prev) => ({ draft: { ...prev.draft, maxCheckinsPerTurn: Number(e.target.value) || 6 }, notice: null })),
              }, [3, 6, 10].map((n) => h('option', { key: n, value: String(n) }, t('agMode.timesUnit', { n })))),
            ]))
          } else {
            paramItems.push(h('label', { key: 'lw-err', style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--dsw-alias-label-primary)', cursor: disabled ? 'default' : 'pointer' } }, [
              h('input', {
                key: 'cb', type: 'checkbox', checked: Boolean(draft.liveWatchErrorCheckin), disabled,
                onChange: (e) => updateAgMode((prev) => ({ draft: { ...prev.draft, liveWatchErrorCheckin: e.target.checked }, notice: null })),
              }),
              h('span', { key: 'lbl' }, t('agMode.liveWatchErrorFallback')),
            ]))
            if (draft.liveWatchErrorCheckin) {
              paramItems.push(h('label', { key: 'errors', style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, [
                h('span', { key: 'lbl' }, t('agMode.errorsLabel')),
                h('select', {
                  key: 'sel', value: String(draft.errorCheckinThreshold), disabled, style: selectStyle,
                  onChange: (e) => updateAgMode((prev) => ({ draft: { ...prev.draft, errorCheckinThreshold: Number(e.target.value) || 2 }, notice: null })),
                }, [1, 2, 3, 5].map((n) => h('option', { key: n, value: String(n) }, t('agMode.errorsUnit', { n })))),
              ]))
            }
          }
          nodes.push(h('div', { key: 'params', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px 16px', marginTop: '12px', padding: '10px 12px', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-2)' } }, paramItems))
          if (saved && saved.mode) {
            nodes.push(h('div', { key: 'status-line', style: { marginTop: '8px', fontSize: '11px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' } }, t('agMode.current', { label: t(`agMode.option.${saved.mode}.title`) })))
          }
          nodes.push(h('div', { key: 'actions', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '10px' } }, [
            h('button', { key: 'save', type: 'button', disabled: saveDisabled, onClick: saveAgMode, style: { ...primaryBtn, opacity: saveDisabled ? 0.55 : 1, cursor: saveDisabled ? 'default' : 'pointer' } }, m.busy ? t('agMode.saving') : t('agMode.save')),
            h('button', { key: 'reset', type: 'button', disabled: saveDisabled, onClick: () => updateAgMode((prev) => ({ draft: prev.saved ? { ...prev.saved } : { ...DEFAULT_AG_MODE }, notice: null })), style: { ...secondaryBtn, opacity: saveDisabled ? 0.55 : 1, cursor: saveDisabled ? 'default' : 'pointer' } }, t('agMode.reset')),
          ]))
          if (m.notice) nodes.push(h('div', { key: 'notice', role: 'status', style: noticeStyle(m.notice.tone) }, m.notice.text))
        }
        return h('div', { key: 'ag-mode-section', style: { marginTop: '16px', padding: '20px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '14px', background: 'var(--dsw-alias-bg-layer-1)', boxSizing: 'border-box' } }, nodes)
      })()

      const agModelsSection = (() => {
        const ag = agModels
        const models = Array.isArray(ag.models) ? ag.models : []
        const checked = Array.isArray(ag.checked) ? ag.checked : []
        const saved = Array.isArray(ag.saved) ? ag.saved : []
        const sources = ag.sources && typeof ag.sources === 'object' ? ag.sources : {}
        const sourceLabel = (row) => {
          if (row && typeof row.source === 'string' && row.source) return row.source
          if (row && row.provider && typeof sources[row.provider] === 'string' && sources[row.provider]) return sources[row.provider]
          return row && row.provider ? row.provider : ''
        }
        const groups = []
        const groupByProvider = new Map()
        for (const row of models) {
          if (!agKey(row)) continue
          const pid = row.provider
          if (!groupByProvider.has(pid)) {
            const group = { provider: pid, source: sourceLabel(row), rows: [] }
            groupByProvider.set(pid, group)
            groups.push(group)
          }
          groupByProvider.get(pid).rows.push(row)
        }
        const keys = []
        for (const group of groups) for (const row of group.rows) keys.push(agKey(row))
        const known = new Set(keys)
        for (const key of checked) if (key && !known.has(key)) { known.add(key); keys.push(key) }
        const checkedSet = new Set(checked)
        const allSelected = keys.length > 0 && keys.every((key) => checkedSet.has(key))
        const unchanged = checked.length === saved.length && checked.every((key, index) => key === saved[index])
        const disabled = ag.loading === true || ag.refreshing === true || ag.busy === true
        const saveDisabled = disabled || unchanged
        const buttonStyle = (off) => ({ ...secondaryBtn, opacity: off ? 0.55 : 1, cursor: off ? 'default' : 'pointer' })
        const toggleChecked = (key, on) => updateAgModels((current) => {
          const next = new Set(current.checked)
          if (on) next.add(key)
          else next.delete(key)
          return { checked: keys.filter((value) => next.has(value)), notice: null }
        })
        const effectiveText = ag.effective && ag.effective.provider && ag.effective.model ? `${ag.effective.provider}/${ag.effective.model}` : t('agModels.unrestricted')
        const nodes = [
          h('div', { key: 'heading', style: { fontSize: '15px', fontWeight: 600 } }, t('agModels.label')),
          h('div', { key: 'desc', style: { marginTop: '4px', fontSize: '12px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' } }, t('agModels.hint')),
        ]
        if (ag.loading) {
          nodes.push(h('div', { key: 'loading', style: { marginTop: '10px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('agModels.loading')))
        } else if (ag.error) {
          nodes.push(h('div', { key: 'error', role: 'status', style: noticeStyle('warn') }, ag.error))
        } else {
          if (models.length === 0) {
            nodes.push(h('div', { key: 'empty', style: { marginTop: '10px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('agModels.noModels')))
          } else {
            const groupNodes = []
            for (const group of groups) {
              const groupRows = group.rows.map((row) => {
                const key = agKey(row)
                const isChecked = checkedSet.has(key)
                return h('label', {
                  key,
                  style: {
                    display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 10px', boxSizing: 'border-box',
                    border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px',
                    background: isChecked ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
                    cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1,
                  },
                }, [
                  h('input', {
                    key: 'checkbox', type: 'checkbox', checked: isChecked, disabled,
                    'aria-label': `${group.source} ${row.name || row.id}`,
                    onChange: (event) => toggleChecked(key, event.target.checked),
                    style: { flex: '0 0 auto', margin: '3px 0 0', cursor: disabled ? 'default' : 'pointer' },
                  }),
                  h('span', { key: 'text', style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } }, [
                    h('span', { key: 'name', style: { fontSize: '12px', lineHeight: '1.5', color: 'var(--dsw-alias-label-primary)' } }, row.name || row.id),
                    h('span', { key: 'id', style: { fontSize: '11px', lineHeight: '1.5', fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', color: 'var(--dsw-alias-label-secondary)', wordBreak: 'break-all' } }, row.id),
                  ]),
                ])
              })
              groupNodes.push(h('div', { key: `group-${group.provider}`, style: { display: 'flex', flexDirection: 'column', gap: '4px' } }, [
                h('div', { key: 'group-head', style: { display: 'flex', alignItems: 'baseline', gap: '8px', margin: '8px 0 2px' } }, [
                  h('span', { key: 'source', style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, group.source),
                  h('span', { key: 'pid', style: { fontSize: '11px', fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', color: 'var(--dsw-alias-label-secondary)' } }, group.provider),
                ]),
                ...groupRows,
              ]))
            }
            nodes.push(h('div', { key: 'model-options', role: 'group', 'aria-label': t('agModels.label'), style: { display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '10px', maxHeight: '440px', overflowY: 'auto', paddingRight: '4px' } }, groupNodes))
          }
          const configuredText = ag.configured && ag.configured.provider && ag.configured.model ? `${ag.configured.provider}/${ag.configured.model}` : ''
          nodes.push(h('div', { key: 'status-line', style: { marginTop: '8px', fontSize: '11px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' } }, [
            h('span', { key: 'count', style: { marginRight: '12px' } }, t('agModels.checkedCount', { count: checked.length, total: keys.length })),
            configuredText ? h('span', { key: 'effective', style: { marginRight: '12px' } }, t('agModels.effective', { value: effectiveText })) : null,
          ]))
          nodes.push(h('div', { key: 'actions', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '10px' } }, [
            h('button', { key: 'save', type: 'button', disabled: saveDisabled, onClick: saveAgModels, style: { ...primaryBtn, opacity: saveDisabled ? 0.55 : 1, cursor: saveDisabled ? 'default' : 'pointer' } }, ag.busy ? t('agModels.saving') : t('agModels.save')),
            h('button', { key: 'all', type: 'button', disabled: disabled || allSelected, onClick: () => updateAgModels({ checked: keys.slice(), notice: null }), style: buttonStyle(disabled || allSelected) }, t('agModels.selectAll')),
            h('button', { key: 'clear', type: 'button', disabled: disabled || checked.length === 0, onClick: () => updateAgModels({ checked: [], notice: null }), style: buttonStyle(disabled || checked.length === 0) }, t('agModels.clear')),
            h('button', { key: 'refresh', type: 'button', disabled: disabled, onClick: () => refreshAgModels(true), style: buttonStyle(disabled) }, ag.refreshing ? t('agModels.refreshing') : t('agModels.refresh')),
          ]))
          if (ag.notice) nodes.push(h('div', { key: 'notice', role: 'status', style: noticeStyle(ag.notice.tone) }, ag.notice.text))
        }
        return h('div', { key: 'ag-models-section', style: { marginTop: '16px', padding: '20px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '14px', background: 'var(--dsw-alias-bg-layer-1)', boxSizing: 'border-box' } }, nodes)
      })()

      const agActivitySection = (() => {
        const a = agActivity
        const data = a.data
        const analytics = data && data.analytics && typeof data.analytics === 'object' ? data.analytics : null
        const globalCommander = data && data.commander && typeof data.commander === 'object' ? data.commander : null
        const jobs = data && Array.isArray(data.jobs) ? data.jobs : []
        const summary = data && data.summary ? data.summary : null
        const sectionStyle = { marginTop: '16px', padding: '20px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '14px', background: 'var(--dsw-alias-bg-layer-1)', boxSizing: 'border-box' }
        const subCardStyle = { padding: '14px', borderRadius: '12px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-2)', boxSizing: 'border-box' }
        const freshStyle = { ...secondaryBtn, opacity: a.refreshing ? 0.55 : 1, cursor: a.refreshing ? 'default' : 'pointer' }

        const C_AG = '#8b5cf6'
        const C_GUIDED = '#a855f7'
        const C_DSH = '#3b82f6'
        const C_SUB = '#10b981'

        const pctOf = (part, total) => (total > 0 && part > 0 ? Math.round((part / total) * 1000) / 10 : 0)
        const fmtPct = (v) => `${(Number(v) || 0).toFixed(1)}%`
        const phaseKey = {
          idle: 'idle', expected: 'expected', sent: 'sent', participated: 'participated',
          awaiting_confirm: 'awaiting_confirm', approved_dsh: 'approved_dsh', cancelled: 'cancelled',
        }
        const statusColor = {
          participated: 'var(--dsw-alias-state-success-primary)',
          awaiting_confirm: 'var(--dsw-alias-state-error-primary)',
          approved_dsh: '#c2410c',
          cancelled: '#6b7280',
          expected: '#b45309',
          sent: '#b45309',
        }
        const unitShort = t(`agViz.unitShort.${agVizUnit}`)

        const unitBtn = (u) => {
          const active = agVizUnit === u
          return h('button', {
            key: `unit-${u}`, type: 'button',
            onClick: () => setAgVizUnit(u),
            style: {
              height: '26px', padding: '0 10px', borderRadius: '6px', fontSize: '11px', fontFamily: 'inherit', cursor: 'pointer',
              border: active ? `1px solid ${C_AG}` : '1px solid var(--dsw-alias-border-l1)',
              background: active ? `color-mix(in srgb, ${C_AG} 16%, transparent)` : 'transparent',
              color: active ? C_AG : 'var(--dsw-alias-label-secondary)',
              fontWeight: active ? 600 : 400,
            },
          }, t(`agViz.unit.${u}`))
        }

        const renderMiniBar = (p) => {
          const agW = p && p.total > 0 ? Math.max(0, Math.min(100, p.agPct)) : 0
          const dshW = p && p.total > 0 ? Math.max(0, Math.min(100 - agW, p.dshPct)) : 0
          const subW = p && p.total > 0 ? Math.max(0, Math.min(100 - agW - dshW, p.subagentPct)) : 0
          return h('div', { style: { display: 'flex', height: '6px', width: '100%', borderRadius: '999px', overflow: 'hidden', background: 'var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.18))' } }, [
            agW > 0 ? h('div', { key: 'ag', style: { width: `${agW}%`, background: C_AG } }) : null,
            dshW > 0 ? h('div', { key: 'dsh', style: { width: `${dshW}%`, background: C_DSH } }) : null,
            subW > 0 ? h('div', { key: 'sub', style: { width: `${subW}%`, background: C_SUB } }) : null,
          ])
        }

        const renderDonutSvg = (triple) => {
          const r = 46
          const circ = 2 * Math.PI * r
          const total = triple ? Number(triple.total) || 0 : 0
          const agFrac = total > 0 ? (Number(triple.antigravity) || 0) / total : 0
          const dshFrac = total > 0 ? (Number(triple.dshSelf) || 0) / total : 0
          const subFrac = total > 0 ? (Number(triple.subagent) || 0) / total : 0
          const segs = [
            { key: 'ag', frac: agFrac, color: C_AG },
            { key: 'dsh', frac: dshFrac, color: C_DSH },
            { key: 'sub', frac: subFrac, color: C_SUB },
          ]
          let acc = 0
          const circles = [
            h('circle', { key: 'track', cx: '60', cy: '60', r: String(r), fill: 'none', stroke: 'var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.18))', strokeWidth: '14' }),
          ]
          for (const seg of segs) {
            if (seg.frac <= 0) continue
            const len = seg.frac * circ
            const offset = -acc * circ
            circles.push(h('circle', {
              key: seg.key, cx: '60', cy: '60', r: String(r), fill: 'none',
              stroke: seg.color, strokeWidth: '14',
              strokeDasharray: `${len.toFixed(2)} ${(circ - len).toFixed(2)}`,
              strokeDashoffset: offset.toFixed(2),
              transform: 'rotate(-90 60 60)',
            }))
            acc += seg.frac
          }
          return h('svg', { key: 'donut', width: '148', height: '148', viewBox: '0 0 120 120', style: { flex: 'none' } }, [
            ...circles,
            h('text', { key: 't1', x: '60', y: '49', textAnchor: 'middle', fill: 'var(--dsw-alias-label-secondary)', fontSize: '9.5' }, t('agViz.centerLabel')),
            h('text', { key: 't2', x: '60', y: '66', textAnchor: 'middle', fill: 'var(--dsw-alias-label-primary)', fontSize: '18', fontWeight: '700' }, fmtPct(triple ? triple.agPct : 0)),
            h('text', { key: 't3', x: '60', y: '80', textAnchor: 'middle', fill: 'var(--dsw-alias-label-secondary)', fontSize: '9' }, `${total} ${unitShort}`),
          ])
        }

        const combineSessions = (list) => {
          let sAg = 0, sDsh = 0, sSub = 0, tAg = 0, tDsh = 0, tSub = 0, oAg = 0, oDsh = 0, oSub = 0
          let dispatches = 0, checkins = 0, steers = 0, bridgeCalls = 0
          const agMap = new Map()
          const dshMap = new Map()
          const subs = []
          for (const s of list) {
            const p = s.participation || {}
            sAg += p.steps?.antigravity || 0; sDsh += p.steps?.dshSelf || 0; sSub += p.steps?.subagent || 0
            tAg += p.turns?.antigravity || 0; tDsh += p.turns?.dshSelf || 0; tSub += p.turns?.subagent || 0
            oAg += p.tools?.antigravity || 0; oDsh += p.tools?.dshSelf || 0; oSub += p.tools?.subagent || 0
            dispatches += p.breakdown?.agDirectDispatches || 0
            checkins += p.breakdown?.checkinCount || 0
            steers += p.breakdown?.steerCount || 0
            bridgeCalls += p.breakdown?.agBridgeToolCalls || 0
            for (const m of Array.isArray(s.antigravityModels) ? s.antigravityModels : []) {
              const cur = agMap.get(m.id) || { id: m.id, name: m.name || m.id, steps: 0, turns: 0, tools: 0, dispatches: 0 }
              cur.steps += m.steps || 0; cur.turns += m.turns || 0; cur.tools += m.tools || 0; cur.dispatches += m.dispatches || 0
              agMap.set(m.id, cur)
            }
            for (const m of Array.isArray(s.dshModels) ? s.dshModels : []) {
              const cur = dshMap.get(m.key) || {
                key: m.key, provider: m.provider, model: m.model,
                mainSteps: 0, guidedSteps: 0, subagentSteps: 0, totalSteps: 0,
                mainTurns: 0, subagentTurns: 0, totalTurns: 0,
                mainTools: 0, guidedTools: 0, subagentTools: 0, totalTools: 0,
              }
              cur.mainSteps += m.mainSteps || 0; cur.guidedSteps += m.guidedSteps || 0; cur.subagentSteps += m.subagentSteps || 0; cur.totalSteps += m.totalSteps || 0
              cur.mainTurns += m.mainTurns || 0; cur.subagentTurns += m.subagentTurns || 0; cur.totalTurns += m.totalTurns || 0
              cur.mainTools += m.mainTools || 0; cur.guidedTools += m.guidedTools || 0; cur.subagentTools += m.subagentTools || 0; cur.totalTools += m.totalTools || 0
              dshMap.set(m.key, cur)
            }
            for (const sub of Array.isArray(s.subagents) ? s.subagents : []) subs.push(sub)
          }
          const mk = (ag, dsh, sub) => {
            const total = ag + dsh + sub
            return { antigravity: ag, dshSelf: dsh, subagent: sub, total, agPct: pctOf(ag, total), dshPct: pctOf(dsh, total), subagentPct: pctOf(sub, total) }
          }
          subs.sort((x, y) => (y.steps || 0) - (x.steps || 0))
          return {
            participation: {
              steps: mk(sAg, sDsh, sSub),
              turns: mk(tAg, tDsh, tSub),
              tools: mk(oAg, oDsh, oSub),
              breakdown: { agDirectDispatches: dispatches, agBridgeToolCalls: bridgeCalls, checkinCount: checkins, steerCount: steers, subagentCount: subs.length },
            },
            antigravityModels: [...agMap.values()].sort((x, y) => (y.steps + y.dispatches * 5 + y.turns * 3) - (x.steps + x.dispatches * 5 + x.turns * 3)),
            dshModels: [...dshMap.values()].sort((x, y) => (y.totalSteps - x.totalSteps) || (y.totalTools - x.totalTools)),
            subagents: subs,
          }
        }

        const nodes = [
          h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' } }, [
            h('div', { key: 'title-wrap', style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, [
              h('div', { key: 'title', style: { fontSize: '15px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, t('agActivity.title')),
              h('div', { key: 'sub', style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.subtitle')),
            ]),
            h('div', { key: 'controls', style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } }, [
              unitBtn('steps'),
              unitBtn('turns'),
              unitBtn('tools'),
              h('button', { key: 'refresh', type: 'button', disabled: a.refreshing, onClick: () => refreshAgActivity(true), style: freshStyle }, a.refreshing ? t('agActivity.refreshing') : t('agActivity.refresh')),
            ]),
          ]),
        ]
        if (a.error) nodes.push(h('div', { key: 'error', role: 'status', style: noticeStyle('error') }, t('agActivity.loadFailed', { message: a.error })))
        if (!data) {
          nodes.push(h('div', { key: 'loading', style: { marginTop: '10px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('agActivity.loading')))
          return h('div', { key: 'ag-activity-section', style: sectionStyle }, nodes)
        }

        const allSessions = analytics && Array.isArray(analytics.sessions) ? analytics.sessions : []
        const modelCats = analytics && Array.isArray(analytics.modelCategories) ? analytics.modelCategories : []
        const wsTotals = analytics && analytics.workspaceTotals ? analytics.workspaceTotals : null

        if (wsTotals) {
          nodes.push(h('div', { key: 'ws-note', style: { marginTop: '8px', fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.workspaceNote', { users: wsTotals.totalUserSessions || 0, ag: wsTotals.antigravitySessionCount || 0, subs: wsTotals.totalSubagentSessions || 0 })))
        }

        if (allSessions.length === 0) {
          nodes.push(h('div', { key: 'no-sessions', style: { marginTop: '12px', padding: '14px', borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-2)', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.noSessions')))
        } else {
          // Category filter pills
          const withSubCount = allSessions.filter((s) => s.categories && s.categories.hasSubagents).length
          const pillStyle = (active) => ({
            height: '26px', padding: '0 10px', borderRadius: '999px', fontSize: '11px', fontFamily: 'inherit', cursor: 'pointer',
            border: active ? `1px solid ${C_AG}` : '1px solid var(--dsw-alias-border-l1)',
            background: active ? `color-mix(in srgb, ${C_AG} 16%, transparent)` : 'transparent',
            color: active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
            fontWeight: active ? 600 : 400,
          })
          const filterPills = [
            h('button', { key: 'cat-all', type: 'button', style: pillStyle(agVizCategory === 'all'), onClick: () => { setAgVizCategory('all'); setAgVizSessionId('__all__') } }, t('agViz.filter.all', { count: allSessions.length })),
            withSubCount > 0 ? h('button', { key: 'cat-sub', type: 'button', style: pillStyle(agVizCategory === 'with_subagents'), onClick: () => { setAgVizCategory('with_subagents'); setAgVizSessionId('__all__') } }, t('agViz.filter.withSubagents', { count: withSubCount })) : null,
            ...modelCats.map((mc) => h('button', {
              key: `cat-${mc.id}`, type: 'button', style: pillStyle(agVizCategory === mc.id),
              onClick: () => { setAgVizCategory(mc.id); setAgVizSessionId('__all__') },
            }, `${mc.name} (${mc.sessionCount})`)),
          ]
          nodes.push(h('div', { key: 'cat-bar', style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '12px' } }, filterPills))

          const filteredSessions = allSessions.filter((s) => {
            if (agVizCategory === 'all') return true
            if (agVizCategory === 'with_subagents') return Boolean(s.categories && s.categories.hasSubagents)
            return Boolean(s.categories && Array.isArray(s.categories.agModelIds) && s.categories.agModelIds.includes(agVizCategory))
          })

          const validSelected = agVizSessionId === '__all__' ? null : (filteredSessions.find((s) => s.sessionId === agVizSessionId) || null)
          const activeData = validSelected || combineSessions(filteredSessions)
          const activeTriple = activeData.participation[agVizUnit] || { antigravity: 0, dshSelf: 0, subagent: 0, total: 0, agPct: 0, dshPct: 0, subagentPct: 0 }
          const activeBreakdown = activeData.participation.breakdown || {}

          // Session selector cards
          const aggTriple = combineSessions(filteredSessions).participation[agVizUnit]
          const cardBase = (selected) => ({
            display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px 12px', textAlign: 'left',
            borderRadius: '10px', cursor: 'pointer', fontFamily: 'inherit', minWidth: '0',
            border: selected ? `1px solid ${C_AG}` : '1px solid var(--dsw-alias-border-l1)',
            background: selected ? `color-mix(in srgb, ${C_AG} 10%, var(--dsw-alias-bg-layer-2))` : 'var(--dsw-alias-bg-layer-2)',
          })
          const sessionCards = [
            h('button', { key: '__all__', type: 'button', style: cardBase(!validSelected), onClick: () => setAgVizSessionId('__all__') }, [
              h('div', { key: 't', style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, t('agViz.allSummaryTitle')),
              h('div', { key: 's', style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.allSummarySub', { count: filteredSessions.length, subCount: activeBreakdown.subagentCount || 0 })),
              renderMiniBar(aggTriple),
              h('div', { key: 'l', style: { fontSize: '10.5px', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.miniLegend', { ag: aggTriple.agPct, dsh: aggTriple.dshPct, sub: aggTriple.subagentPct })),
            ]),
            ...filteredSessions.map((s) => {
              const p = s.participation[agVizUnit]
              const isSel = Boolean(validSelected && validSelected.sessionId === s.sessionId)
              const tags = (s.antigravityModels || []).slice(0, 2).map((m) => m.name)
              return h('button', { key: s.sessionId, type: 'button', style: cardBase(isSel), onClick: () => setAgVizSessionId(s.sessionId) }, [
                h('div', { key: 't', title: s.title, style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', width: '100%' } }, s.title || s.sessionId),
                h('div', { key: 'tags', style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } }, [
                  ...(tags.length ? tags.map((nm, i) => h('span', { key: `m-${i}`, style: { fontSize: '10px', padding: '1px 6px', borderRadius: '999px', background: `color-mix(in srgb, ${C_AG} 18%, transparent)`, color: C_AG } }, nm)) : [h('span', { key: 'b', style: { fontSize: '10px', padding: '1px 6px', borderRadius: '999px', background: 'var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.2))', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.filter.bridgeOnly'))]),
                  s.categories && s.categories.hasSubagents ? h('span', { key: 'sub', style: { fontSize: '10px', padding: '1px 6px', borderRadius: '999px', background: `color-mix(in srgb, ${C_SUB} 18%, transparent)`, color: C_SUB } }, t('agViz.miniSub', { count: s.subagents.length })) : null,
                ]),
                renderMiniBar(p),
                h('div', { key: 'l', style: { fontSize: '10.5px', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.miniLegend', { ag: p.agPct, dsh: p.dshPct, sub: p.subagentPct })),
              ])
            }),
          ]
          nodes.push(h('div', { key: 'session-grid', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '8px', marginTop: '12px' } }, sessionCards))

          // Main Participation Overview (Donut + Stacked Bar + 3 Role Metrics)
          const roleRow = (color, label, value, pct, subText) => h('div', {
            key: label,
            style: { display: 'flex', flexDirection: 'column', gap: '2px', padding: '8px 10px', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-1)', borderLeft: `3px solid ${color}` },
          }, [
            h('div', { key: 'top', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
              h('span', { key: 'lbl', style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, label),
              h('span', { key: 'val', style: { fontSize: '13px', fontWeight: 700, color } }, `${fmtPct(pct)}`),
            ]),
            h('div', { key: 'bot', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' } }, [
              h('span', { key: 'sub' }, subText),
              h('span', { key: 'cnt', style: { whiteSpace: 'nowrap', fontFamily: 'ui-monospace, Consolas, monospace' } }, `${value} ${unitShort}`),
            ]),
          ])

          nodes.push(h('div', { key: 'overview-card', style: { ...subCardStyle, marginTop: '12px' } }, [
            h('div', { key: 'flex', style: { display: 'flex', alignItems: 'center', gap: '18px', flexWrap: 'wrap' } }, [
              renderDonutSvg(activeTriple),
              h('div', { key: 'right', style: { flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '8px' } }, [
                renderMiniBar(activeTriple),
                roleRow(C_AG, t('agViz.role.ag'), activeTriple.antigravity, activeTriple.agPct, t('agViz.roleSub.ag', { dispatches: activeBreakdown.agDirectDispatches || 0, checkins: activeBreakdown.checkinCount || 0, steers: activeBreakdown.steerCount || 0 })),
                roleRow(C_DSH, t('agViz.role.dsh'), activeTriple.dshSelf, activeTriple.dshPct, t('agViz.roleSub.dsh')),
                roleRow(C_SUB, t('agViz.role.sub'), activeTriple.subagent, activeTriple.subagentPct, t('agViz.roleSub.sub', { count: activeBreakdown.subagentCount || 0 })),
              ]),
            ]),
          ]))

          // 2-column Model Charts
          const agModelsArr = Array.isArray(activeData.antigravityModels) ? activeData.antigravityModels : []
          const agMetricVal = (m) => (agVizUnit === 'turns' ? m.turns : agVizUnit === 'tools' ? m.tools : m.steps) || 0
          const agMax = agModelsArr.reduce((mx, m) => Math.max(mx, agMetricVal(m) || m.dispatches || 0), 1)
          const agSum = agModelsArr.reduce((sm, m) => sm + agMetricVal(m), 0)

          const agModelCard = h('div', { key: 'ag-models-chart', style: subCardStyle }, [
            h('div', { key: 'h', style: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)', marginBottom: '10px' } }, t('agViz.agModelsTitle')),
            ...(agModelsArr.length === 0
              ? [h('div', { key: 'empty', style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.agModelsEmpty'))]
              : agModelsArr.map((m) => {
                const v = agMetricVal(m)
                const barPct = agMax > 0 ? Math.max(4, Math.min(100, ((v || m.dispatches || 0) / agMax) * 100)) : 0
                const share = agSum > 0 ? `${pctOf(v, agSum).toFixed(1)}%` : `${m.dispatches}x`
                return h('div', { key: m.id, style: { marginBottom: '10px' } }, [
                  h('div', { key: 'r1', style: { display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '11.5px', marginBottom: '4px' } }, [
                    h('span', { key: 'nm', style: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, m.name || m.id),
                    h('span', { key: 'st', style: { whiteSpace: 'nowrap', color: 'var(--dsw-alias-label-secondary)', fontFamily: 'ui-monospace, Consolas, monospace' } }, `${share} · ${v} ${unitShort}`),
                  ]),
                  h('div', { key: 'track', style: { height: '8px', borderRadius: '999px', overflow: 'hidden', background: 'var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.18))' } }, [
                    h('div', { key: 'fill', style: { height: '100%', width: `${barPct}%`, background: C_AG, borderRadius: '999px' } }),
                  ]),
                  m.dispatches > 0 ? h('div', { key: 'd', style: { marginTop: '3px', fontSize: '10.5px', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.agModelDispatch', { count: m.dispatches })) : null,
                ])
              })),
          ])

          const dshModelsArr = Array.isArray(activeData.dshModels) ? activeData.dshModels : []
          const dshParts = (m) => {
            if (agVizUnit === 'turns') return { main: m.mainTurns || 0, guided: 0, sub: m.subagentTurns || 0, total: m.totalTurns || 0 }
            if (agVizUnit === 'tools') return { main: m.mainTools || 0, guided: m.guidedTools || 0, sub: m.subagentTools || 0, total: m.totalTools || 0 }
            return { main: m.mainSteps || 0, guided: m.guidedSteps || 0, sub: m.subagentSteps || 0, total: m.totalSteps || 0 }
          }
          const dshMax = dshModelsArr.reduce((mx, m) => Math.max(mx, dshParts(m).total), 1)
          const dshSum = dshModelsArr.reduce((sm, m) => sm + dshParts(m).total, 0)

          const legendDot = (color, label) => h('span', { key: label, style: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', color: 'var(--dsw-alias-label-secondary)' } }, [
            h('span', { key: 'd', style: { width: '7px', height: '7px', borderRadius: '2px', background: color } }),
            h('span', { key: 't' }, label),
          ])

          const dshModelCard = h('div', { key: 'dsh-models-chart', style: subCardStyle }, [
            h('div', { key: 'h', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' } }, [
              h('span', { key: 'title', style: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, t('agViz.dshModelsTitle')),
              h('div', { key: 'leg', style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, [
                legendDot(C_DSH, t('agViz.legend.main')),
                legendDot(C_GUIDED, t('agViz.legend.guided')),
                legendDot(C_SUB, t('agViz.legend.sub')),
              ]),
            ]),
            ...(dshModelsArr.length === 0
              ? [h('div', { key: 'empty', style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.dshModelsEmpty'))]
              : dshModelsArr.slice(0, 8).map((m) => {
                const pt = dshParts(m)
                const wMain = dshMax > 0 ? (pt.main / dshMax) * 100 : 0
                const wGuided = dshMax > 0 ? (pt.guided / dshMax) * 100 : 0
                const wSub = dshMax > 0 ? (pt.sub / dshMax) * 100 : 0
                const share = dshSum > 0 ? `${pctOf(pt.total, dshSum).toFixed(1)}%` : '0.0%'
                return h('div', { key: m.key, style: { marginBottom: '10px' } }, [
                  h('div', { key: 'r1', style: { display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '11.5px', marginBottom: '4px' } }, [
                    h('span', { key: 'nm', title: m.key, style: { fontWeight: 500, color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'ui-monospace, Consolas, monospace' } }, m.key),
                    h('span', { key: 'st', style: { whiteSpace: 'nowrap', color: 'var(--dsw-alias-label-secondary)', fontFamily: 'ui-monospace, Consolas, monospace' } }, `${share} · ${pt.total}`),
                  ]),
                  h('div', { key: 'track', style: { display: 'flex', height: '8px', borderRadius: '999px', overflow: 'hidden', background: 'var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.18))' } }, [
                    wMain > 0 ? h('div', { key: 'm', style: { width: `${wMain}%`, background: C_DSH } }) : null,
                    wGuided > 0 ? h('div', { key: 'g', style: { width: `${wGuided}%`, background: C_GUIDED } }) : null,
                    wSub > 0 ? h('div', { key: 's', style: { width: `${wSub}%`, background: C_SUB } }) : null,
                  ]),
                ])
              })),
          ])

          nodes.push(h('div', { key: 'models-grid', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '12px', marginTop: '12px' } }, [agModelCard, dshModelCard]))

          // Subagent Breakdown Card
          const subs = Array.isArray(activeData.subagents) ? activeData.subagents : []
          const subVal = (s) => (agVizUnit === 'turns' ? s.turns : agVizUnit === 'tools' ? s.tools : s.steps) || 0
          const subMax = subs.reduce((mx, s) => Math.max(mx, subVal(s)), 1)
          nodes.push(h('div', { key: 'subagents-card', style: { ...subCardStyle, marginTop: '12px' } }, [
            h('div', { key: 'h', style: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)', marginBottom: '8px' } }, t('agViz.subagentsTitle', { count: subs.length })),
            ...(subs.length === 0
              ? [h('div', { key: 'empty', style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.subagentsEmpty'))]
              : subs.slice(0, 12).map((sub) => {
                const v = subVal(sub)
                const w = subMax > 0 ? Math.max(4, (v / subMax) * 100) : 0
                return h('div', { key: sub.sessionId, style: { marginBottom: '8px' } }, [
                  h('div', { key: 'r1', style: { display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '11.5px', marginBottom: '3px' } }, [
                    h('span', { key: 'nm', title: sub.title, style: { color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `${sub.title || sub.sessionId} (${sub.primaryModel})`),
                    h('span', { key: 'val', style: { whiteSpace: 'nowrap', color: 'var(--dsw-alias-label-secondary)', fontFamily: 'ui-monospace, Consolas, monospace' } }, `${v} ${unitShort}`),
                  ]),
                  h('div', { key: 'track', style: { height: '6px', borderRadius: '999px', overflow: 'hidden', background: 'var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.18))' } }, [
                    h('div', { key: 'fill', style: { height: '100%', width: `${w}%`, background: C_SUB, borderRadius: '999px' } }),
                  ]),
                  !validSelected && sub.parentTitle ? h('div', { key: 'parent', style: { marginTop: '2px', fontSize: '10px', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.subagentFrom', { parent: sub.parentTitle })) : null,
                ])
              })),
          ]))
        }

        // Gate status banner (selected session's commander state or global latest)
        const activeSessionObj = analytics && Array.isArray(analytics.sessions) && agVizSessionId !== '__all__'
          ? analytics.sessions.find((s) => s.sessionId === agVizSessionId)
          : null
        const commander = (activeSessionObj && activeSessionObj.commander) || globalCommander
        if (commander) {
          const phase = phaseKey[commander.phase] ? commander.phase : 'idle'
          const key = phaseKey[phase]
          const color = statusColor[phase] || 'var(--dsw-alias-label-secondary)'
          const reason = typeof commander.reason === 'string' ? commander.reason.trim() : ''
          const modelName = commander.commanderModel || t('agActivity.unknownModel')
          const descKey = phase === 'awaiting_confirm' && !reason
            ? 'agActivity.desc.awaiting_confirm_plain'
            : phase === 'participated' && commander.needsCheckin
              ? 'agActivity.desc.participated_checkin'
              : `agActivity.desc.${key}`
          const banner = [
            h('div', { key: 'status-line', style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } }, [
              h('span', { key: 'dot', 'aria-hidden': 'true', style: { width: '10px', height: '10px', borderRadius: '50%', background: color, flex: 'none' } }),
              h('span', { key: 'label', style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('agViz.gateTitle')),
              h('span', { key: 'status', style: { fontSize: '14px', fontWeight: 600, color } }, t(`agActivity.phase.${key}`)),
            ]),
            h('div', { key: 'desc', style: { marginTop: '6px', fontSize: '12px', lineHeight: '1.7', color: 'var(--dsw-alias-label-primary)' } }, t(descKey, { model: modelName, reason })),
          ]
          if (phase === 'awaiting_confirm') {
            banner.push(h('div', { key: 'next', style: { marginTop: '8px', padding: '8px 10px', borderRadius: '8px', background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent)', fontSize: '12px', lineHeight: '1.7', color: 'var(--dsw-alias-label-primary)' } }, t('agActivity.nextStep')))
          }
          const meta = []
          if (commander.commanderModel) meta.push(t('agActivity.modelLabel', { model: commander.commanderModel }))
          if (commander.executor && commander.executor.model) meta.push(t('agActivity.executorLabel', { model: commander.executor.provider ? `${commander.executor.provider} / ${commander.executor.model}` : commander.executor.model }))
          meta.push(t('agActivity.statsLabel', { steps: commander.execSteps || 0, checkins: commander.checkinCount || 0, steers: commander.steerCount || 0 }))
          if (commander.updatedAt) meta.push(t('agActivity.updatedLabel', { time: formatDateTime(commander.updatedAt) }))
          banner.push(h('div', { key: 'meta', style: { marginTop: '6px', fontSize: '11px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' } }, meta.join(' · ')))
          nodes.push(h('div', { key: 'status-banner', 'data-phase': phase, style: { marginTop: '12px', padding: '12px 14px', borderLeft: `4px solid ${color}`, borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-2)' } }, banner))
          const history = Array.isArray(commander.history) ? commander.history : []
          const recent = history.slice(-5).reverse()
          if (recent.length > 0) {
            nodes.push(h('div', { key: 'history-title', style: { marginTop: '12px', fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, t('agActivity.historyTitle')))
            for (const [i, item] of recent.entries()) {
              nodes.push(h('div', { key: `history-${i}`, style: { display: 'flex', gap: '10px', marginTop: '4px', fontSize: '11.5px', lineHeight: '1.6' } }, [
                h('span', { key: 'at', style: { flex: 'none', color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' } }, formatDateTime(item.at)),
                h('span', { key: 'text', style: { color: 'var(--dsw-alias-label-primary)', overflowWrap: 'anywhere' } }, item.text || ''),
              ]))
            }
          }
        }

        const shownJobs = activeSessionObj && Array.isArray(activeSessionObj.recentJobs) ? activeSessionObj.recentJobs : jobs
        if (summary && summary.total > 0) {
          const rows = shownJobs.slice(0, 12).map((job, i) => h('div', { key: `job-${i}`, style: { display: 'flex', gap: '8px', marginTop: '6px', fontSize: '11px', lineHeight: '1.6', color: 'var(--dsw-alias-label-secondary)' } }, [
            h('span', { key: 'at', style: { flex: 'none' } }, formatDateTime(job.createdAt)),
            h('span', { key: 'st', style: { flex: 'none' } }, t(`agActivity.jobState.${job.state || 'pending'}`)),
            h('span', { key: 'md', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '1 1 0', minWidth: '0' } }, job.model || ''),
            job.preview ? h('span', { key: 'pv', title: job.preview, style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '2 1 0', minWidth: '0' } }, job.preview) : null,
          ]))
          nodes.push(h('details', { key: 'details', style: { marginTop: '12px' } }, [
            h('summary', { key: 'summary', style: { fontSize: '12px', cursor: 'pointer', color: 'var(--dsw-alias-label-secondary)' } }, t('agActivity.details', { total: summary.total, ok: summary.ok, error: summary.error })),
            ...rows,
          ]))
        }
        return h('div', { key: 'ag-activity-section', style: sectionStyle }, nodes)
      })()

      return h('div', {
        style: { height: '100%', overflowY: 'auto', boxSizing: 'border-box', background: 'var(--dsw-alias-bg-base)' },
      }, h('div', {
        style: { maxWidth: '940px', margin: '0 auto', padding: '24px 20px 36px', boxSizing: 'border-box' },
      }, [
        back ? h('button', {
          key: 'back',
          type: 'button',
          onClick: back,
          style: {
            height: '30px', padding: '0 10px', marginBottom: '12px', border: '1px solid var(--dsw-alias-border-l1)',
            borderRadius: '8px', background: 'transparent', color: 'var(--dsw-alias-label-secondary)',
            fontSize: '12px', fontFamily: 'inherit', cursor: 'pointer',
          },
        }, t('login.back')) : null,
        h('div', { key: 'title', style: { fontSize: '18px', fontWeight: 600 } }, t('setup.title')),
        h('div', { key: 'desc', style: { marginTop: '6px', fontSize: '13px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' } }, t('setup.description')),
        onboardingSection,
        tabs,
        h('div', { key: 'card-wrap', style: { marginTop: '12px' } }, active === 'minimax' ? minimaxCard : active === 'copilot' ? h('div', { style: cardStyle }, [
          h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } }, [
            h('div', { key: 'title', style: { fontSize: '15px', fontWeight: 600 } }, 'GitHub Copilot'),
            h('button', { key: 'ref', type: 'button', onClick: () => { refreshCopilotQuota(); refreshOnboarding(false) }, style: secondaryBtn }, t('agActivity.refresh')),
          ]),
          copilotQuota
            ? h(CopilotPlanBody, { key: 'body', data: copilotQuota, t })
            : h('div', { key: 'hint', style: { marginTop: '10px', fontSize: '12px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' } },
              copilotError && copilotError.code && copilotError.code !== 'COPILOT_NOT_LOGGED_IN'
                ? errorText(copilotError, t)
                : t('ob.copilotHint')),
        ]) : qianfanCard),
        agModeSection,
        agModelsSection,
        agActivitySection,
      ]))
    }
    function MiniMaxQuota(props) {
      const t = props && props.t
      if (typeof t !== 'function') throw new Error('Quota widget requires its translation function')
      const useMediaQuery = props && props.useMediaQuery
      const compact = typeof useMediaQuery === 'function' ? useMediaQuery('(max-width: 480px)') : false
      const useProjection = props && props.useProjection
      const modelSelection = typeof useProjection === 'function' ? useProjection('modelSelection') : undefined
      const selectedModel = modelSelection && (modelSelection.next || modelSelection.lastUsed)
      const selectedProvider = selectedModel && typeof selectedModel.provider === 'string' ? selectedModel.provider : undefined
      const trackedProvider = selectedProvider === 'qianfan'
        ? 'qianfan'
        : selectedProvider === 'minimax-cn'
          ? 'minimax'
          : selectedProvider === 'github-copilot'
            ? 'copilot'
            : null

      const [activeProvider, setActiveProvider] = useState(trackedProvider || 'minimax')
      const previousTracked = useRef(trackedProvider)
      useEffect(() => {
        if (trackedProvider && trackedProvider !== previousTracked.current) {
          setActiveProvider(trackedProvider)
        }
        previousTracked.current = trackedProvider
      }, [trackedProvider])

      const [snapshot, setSnapshot] = useState({ for: null, data: null, error: null, loading: true })
      const [open, setOpen] = useState(false)
      const [position, setPosition] = useState(null)
      const [refreshing, setRefreshing] = useState(false)
      const buttonRef = useRef(null)
      const panelRef = useRef(null)
      const abortRef = useRef(null)

      const load = useCallback(async () => {
        const targetProvider = activeProvider
        if (abortRef.current) abortRef.current.abort()
        const controller = new AbortController()
        abortRef.current = controller
        setRefreshing(true)
        try {
          const response = await fetch(requestUrl(USAGE_PATHS[targetProvider]), {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
            signal: controller.signal,
          })
          let body = null
          try {
            body = await response.json()
          } catch {
            body = null
          }
          if (controller.signal.aborted) return
          if (!response.ok || !body || body.ok !== true) {
            const error = {
              code: (body && body.code) || `HTTP_${response.status}`,
              message: (body && body.message) || `HTTP ${response.status}`,
              status: body && body.status,
            }
            setSnapshot((prev) => ({
              for: targetProvider,
              data: prev.for === targetProvider ? prev.data : null,
              error,
              loading: false,
            }))
            return
          }
          setSnapshot({ for: targetProvider, data: body, error: null, loading: false })
        } catch (error) {
          if (controller.signal.aborted || (error && error.name === 'AbortError')) return
          setSnapshot((prev) => ({
            for: targetProvider,
            data: prev.for === targetProvider ? prev.data : null,
            error: { code: 'NETWORK', message: error && error.message ? error.message : String(error) },
            loading: false,
          }))
        } finally {
          if (abortRef.current === controller) {
            abortRef.current = null
            if (!controller.signal.aborted) setRefreshing(false)
          }
        }
      }, [activeProvider])

      useEffect(() => {
        load()
        const timer = window.setInterval(() => {
          if (!globalThis.document || globalThis.document.visibilityState === 'visible') load()
        }, POLL_MS)
        const onVisibility = () => {
          if (globalThis.document && globalThis.document.visibilityState === 'visible') load()
        }
        const onRefresh = () => load()
        if (globalThis.document) globalThis.document.addEventListener('visibilitychange', onVisibility)
        window.addEventListener(REFRESH_EVENT, onRefresh)
        return () => {
          window.clearInterval(timer)
          if (globalThis.document) globalThis.document.removeEventListener('visibilitychange', onVisibility)
          window.removeEventListener(REFRESH_EVENT, onRefresh)
          if (abortRef.current) abortRef.current.abort()
        }
      }, [load])

      useEffect(() => {
        if (!open) return undefined
        const panel = panelRef.current
        if (panel) {
          const first = typeof panel.querySelector === 'function' ? panel.querySelector('button:not([disabled])') : null
          const target = first || panel
          try {
            target.focus({ preventScroll: true })
          } catch {
            try {
              target.focus()
            } catch {}
          }
        }
        const onPointerDown = (event) => {
          const button = buttonRef.current
          const panel = panelRef.current
          if ((button && button.contains(event.target)) || (panel && panel.contains(event.target))) return
          setOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            setOpen(false)
            if (buttonRef.current) buttonRef.current.focus()
          }
        }
        const onResize = () => setOpen(false)
        const onScroll = (event) => {
          const current = panelRef.current
          if (current && event.target && typeof current.contains === 'function' && current.contains(event.target)) return
          setOpen(false)
        }
        globalThis.document.addEventListener('pointerdown', onPointerDown)
        globalThis.document.addEventListener('keydown', onKeyDown)
        globalThis.document.addEventListener('scroll', onScroll, true)
        window.addEventListener('resize', onResize)
        return () => {
          globalThis.document.removeEventListener('pointerdown', onPointerDown)
          globalThis.document.removeEventListener('keydown', onKeyDown)
          globalThis.document.removeEventListener('scroll', onScroll, true)
          window.removeEventListener('resize', onResize)
        }
      }, [open])

      const openPanel = () => {
        const button = buttonRef.current
        if (button && typeof button.getBoundingClientRect === 'function') {
          const rect = button.getBoundingClientRect()
          const viewportWidth = window.innerWidth || 360
          const viewportHeight = window.innerHeight || 640
          const width = Math.min(340, viewportWidth - 24)
          let left = rect.left
          if (left + width > viewportWidth - 12) left = viewportWidth - width - 12
          if (left < 12) left = 12
          const bottom = Math.max(12, viewportHeight - rect.top + 8)
          const maxHeight = Math.max(140, rect.top - 16)
          setPosition({ left, bottom, width, maxHeight })
        }
        setOpen(true)
        load()
      }

      const snap = snapshot.for === activeProvider
        ? snapshot
        : { data: null, error: null, loading: true }
      const data = snap.data
      const error = snap.error
      const stale = Boolean(data && error)
      let summary = pillSummary(activeProvider, data, error, t)
      if (stale) summary = `${summary} · ${t('pill.stale')}`

      const pillStyle = {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        height: '24px',
        padding: '0 9px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '999px',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: error ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
        lineHeight: '1',
        fontFamily: 'inherit',
        whiteSpace: 'nowrap',
        cursor: 'pointer',
      }

      const icon = h('svg', {
        width: 12,
        height: 12,
        viewBox: '0 0 12 12',
        'aria-hidden': true,
        style: { flexShrink: 0, color: 'var(--dsw-alias-brand-primary)' },
      }, [
        h('rect', { key: 't', x: 1, y: 2, width: 10, height: 3, rx: 1.5, fill: 'currentColor', opacity: 0.3 }),
        h('rect', { key: 'tf', x: 1, y: 2, width: 6.5, height: 3, rx: 1.5, fill: 'currentColor' }),
        h('rect', { key: 'b', x: 1, y: 7, width: 10, height: 3, rx: 1.5, fill: 'currentColor', opacity: 0.3 }),
        h('rect', { key: 'bf', x: 1, y: 7, width: 3.5, height: 3, rx: 1.5, fill: 'currentColor' }),
      ])

      const button = h('button', {
        ref: buttonRef,
        type: 'button',
        title: t('a11y.open'),
        'aria-haspopup': 'dialog',
        'aria-expanded': open ? 'true' : 'false',
        onClick: () => {
          if (open) setOpen(false)
          else openPanel()
        },
        style: pillStyle,
      }, [
        icon,
        compact ? null : h('span', {
          key: 'title',
          style: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
        }, t(`pill.title.${activeProvider}`)),
        h('span', {
          key: 'summary',
          style: {
            fontVariantNumeric: 'tabular-nums',
            color: stale ? 'var(--dsw-alias-state-warn-primary)' : undefined,
          },
        }, summary),
      ])

      let panel = null
      if (open && position && globalThis.document && globalThis.document.body) {
        const children = []
        children.push(h('div', {
          key: 'header',
          style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' },
        }, [
          h('div', { key: 'titles', style: { minWidth: 0 } }, [
            h('div', { key: 'title', style: { fontSize: '14px', fontWeight: 600 } }, t('panel.title')),
            h('div', {
              key: 'subtitle',
              style: { marginTop: '2px', fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' },
            }, t(`panel.subtitle.${activeProvider}`)),
          ]),
          h('div', { key: 'actions', style: { display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 } }, [
            h('button', {
              key: 'refresh',
              type: 'button',
              disabled: refreshing,
              onClick: () => { load() },
              style: {
                height: '24px',
                padding: '0 8px',
                border: '1px solid var(--dsw-alias-border-l1)',
                borderRadius: '6px',
                background: 'transparent',
                color: 'var(--dsw-alias-label-secondary)',
                fontSize: '12px',
                fontFamily: 'inherit',
                cursor: refreshing ? 'default' : 'pointer',
                opacity: refreshing ? 0.6 : 1,
              },
            }, refreshing ? t('panel.refreshing') : t('panel.refresh')),
            h('button', {
              key: 'close',
              type: 'button',
              'aria-label': t('a11y.close'),
              onClick: () => {
                setOpen(false)
                if (buttonRef.current) buttonRef.current.focus()
              },
              style: {
                width: '24px',
                height: '24px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: 'none',
                borderRadius: '6px',
                background: 'transparent',
                color: 'var(--dsw-alias-label-secondary)',
                fontSize: '16px',
                lineHeight: '1',
                fontFamily: 'inherit',
                cursor: 'pointer',
              },
            }, '×'),
          ]),
        ]))

        children.push(h('div', {
          key: 'tabs',
          role: 'tablist',
          'aria-label': t('provider.switchAria'),
          style: {
            display: 'flex',
            gap: '2px',
            marginTop: '10px',
            padding: '2px',
            borderRadius: '8px',
            background: 'var(--dsw-alias-bg-layer-2)',
          },
        }, QUOTA_PROVIDERS.map((provider) => {
          const active = provider === activeProvider
          return h('button', {
            key: provider,
            type: 'button',
            role: 'tab',
            'aria-selected': active ? 'true' : 'false',
            onClick: () => setActiveProvider(provider),
            style: {
              flex: '1 1 0',
              height: '24px',
              padding: '0 10px',
              border: active ? '1px solid var(--dsw-alias-border-l1)' : '1px solid transparent',
              borderRadius: '6px',
              background: active ? 'var(--dsw-alias-bg-overlay)' : 'transparent',
              color: active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
              fontSize: '12px',
              fontWeight: active ? 600 : 400,
              fontFamily: 'inherit',
              cursor: 'pointer',
            },
          }, t(`provider.${provider}`))
        })))

        if (error && !data) {
          children.push(h('div', {
            key: 'error',
            role: 'alert',
            style: {
              marginTop: '12px',
              fontSize: '12px',
              color: 'var(--dsw-alias-state-error-primary)',
              lineHeight: '1.6',
              overflowWrap: 'anywhere',
            },
          }, [
            h('div', { key: 'text' }, errorText(error, t)),
            h('button', {
              key: 'retry',
              type: 'button',
              onClick: () => { load() },
              style: {
                marginTop: '8px',
                height: '26px',
                padding: '0 10px',
                border: '1px solid var(--dsw-alias-border-l2)',
                borderRadius: '6px',
                background: 'var(--dsw-alias-bg-layer-2)',
                color: 'var(--dsw-alias-label-primary)',
                fontSize: '12px',
                fontFamily: 'inherit',
                cursor: 'pointer',
              },
            }, t('error.retry')),
          ]))
        } else if (data) {
          if (error) {
            children.push(h('div', {
              key: 'stale',
              role: 'status',
              style: {
                marginTop: '12px',
                padding: '6px 8px',
                borderRadius: '6px',
                background: 'var(--dsw-alias-bg-layer-2)',
                color: 'var(--dsw-alias-state-warn-primary)',
                fontSize: '12px',
                lineHeight: '1.5',
                overflowWrap: 'anywhere',
              },
            }, t('error.stale', { message: errorText(error, t) })))
          }
          if (activeProvider === 'copilot') {
            children.push(h(CopilotPlanBody, { key: 'copilot', data, t }))
          } else if (activeProvider === 'qianfan') {
            children.push(h(QianfanPlanBody, { key: 'qianfan', data, t }))
          } else {
            children.push(h(QuotaWindowRow, { key: 'five', win: data.fiveHour, label: t('window.fiveHour'), t }))
            children.push(h(QuotaWindowRow, { key: 'week', win: data.weekly, label: t('window.weekly'), t }))
          }
        } else {
          children.push(h('div', {
            key: 'loading',
            style: { marginTop: '12px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
          }, t('pill.loading')))
        }

        children.push(h('div', {
          key: 'footer',
          style: {
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            gap: '4px 12px',
            marginTop: '12px',
            paddingTop: '10px',
            borderTop: '1px solid var(--dsw-alias-border-l1)',
            fontSize: '11px',
            color: 'var(--dsw-alias-label-secondary)',
          },
        }, [
          h('span', { key: 'updated' }, data && data.fetchedAt ? t('panel.updated', { time: formatClock(data.fetchedAt, false) }) : '—'),
          h('span', { key: 'auto' }, t('panel.auto')),
        ]))

        const panelStyle = {
          position: 'fixed',
          left: `${position.left}px`,
          bottom: `${position.bottom}px`,
          width: `${position.width}px`,
          maxHeight: position.maxHeight ? `${position.maxHeight}px` : undefined,
          overflowY: 'auto',
          zIndex: 9999,
          boxSizing: 'border-box',
          padding: '12px 14px',
          border: '1px solid var(--dsw-alias-border-l2)',
          borderRadius: '12px',
          background: 'var(--dsw-alias-bg-overlay)',
          color: 'var(--dsw-alias-label-primary)',
          boxShadow: '0 6px 24px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent)',
          fontSize: '13px',
          lineHeight: '1.5',
          fontFamily: 'inherit',
          outline: 'none',
        }

        panel = ReactDOM.createPortal(
          h('div', {
            ref: panelRef,
            tabIndex: -1,
            role: 'dialog',
            'aria-label': t('panel.title'),
            style: panelStyle,
          }, children),
          globalThis.document.body,
        )
      }

      return h(React.Fragment, null, button, panel)
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'minimax-quota: locale')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'minimax-quota',
          order: 20,
          locale: NS,
          inject: () => ({ t }),
        }, MiniMaxQuota))
        const backToConversation = () => {
          const layout = typeof ctx.get === 'function' ? ctx.get('layout') : undefined
          if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(null)
        }
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'minimax-quota-login',
          order: 70,
          label: () => t('login.action'),
          locale: NS,
        }, QianfanPanelIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'minimax-quota-login',
          locale: NS,
          inject: () => ({ t, backToConversation }),
        }, ThirdPartySetupPage))
      },
    }
  },
})
