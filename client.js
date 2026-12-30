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
    const PROVIDERS = ['minimax', 'qianfan', 'gemini']
    const QUOTA_PROVIDERS = ['minimax', 'qianfan', 'copilot']
    const USAGE_PATHS = {
      minimax: '/plugins/minimax-quota/usage',
      qianfan: '/plugins/minimax-quota/qianfan-usage',
      copilot: '/plugins/minimax-quota/copilot-usage',
    }
    const COOKIE_PATH = '/plugins/minimax-quota/qianfan-cookie'
    const CREDENTIALS_PATH = '/plugins/minimax-quota/credentials'
    const OAUTH_STATUS_PATH = '/plugins/minimax-quota/oauth/status'
    const OAUTH_START_PATH = '/plugins/minimax-quota/oauth/start'
    const OAUTH_ANSWER_PATH = '/plugins/minimax-quota/oauth/answer'
    const OAUTH_CANCEL_PATH = '/plugins/minimax-quota/oauth/cancel'
    const GEMINI_STATUS_PATH = '/plugins/minimax-quota/gemini-status'
    const GEMINI_VISIBLE_MODELS_PATH = '/plugins/minimax-quota/gemini-visible-models'
    const REFRESH_EVENT = 'minimax-quota:refresh'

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
      'provider.gemini': 'Gemini',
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
      'error.copilotNotLoggedIn': '尚未登录 GitHub Copilot。请在左侧「第三方订阅」→「官方订阅登录（OAuth）」中使用 GitHub 登录。',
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
      'oauth.title': '官方订阅登录（OAuth）',
      'oauth.description': '直接通过官方账号登录订阅，无需在配置文件中填写 API Key。GitHub Copilot 使用设备码登录：点「使用 GitHub 登录」后，在 GitHub 页面输入验证码即可。',
      'oauth.provider.configured': '已登录',
      'oauth.provider.notConfigured': '未登录',
      'oauth.provider.unavailable': '当前 DSH 未注册该登录流程',
      'oauth.login': '登录',
      'oauth.loginGithub': '使用 GitHub 登录',
      'oauth.relogin': '重新登录',
      'oauth.starting': '正在发起登录…',
      'oauth.waiting': '等待在浏览器中完成登录…',
      'oauth.cancelling': '正在取消…',
      'oauth.openLink': '打开登录页面',
      'oauth.copyCode': '复制验证码',
      'oauth.copied': '已复制',
      'oauth.codeHint': '在 GitHub 登录页输入这个验证码完成授权；完成后这里会自动更新。',
      'oauth.enterpriseHint': '个人 GitHub 账号请留空，直接点「继续」；只有 GitHub Enterprise 才填写域名。',
      'oauth.continue': '继续',
      'oauth.cancel': '取消登录',
      'oauth.success': '登录成功，授权已保存。',
      'oauth.successNext': '下一步：打开 设置 → 模型 → 添加模型提供商，选择 {provider}，API Key 留空保存，然后在模型选择器中选择模型。',
      'oauth.cancelled': '已取消登录。',
      'oauth.failed': '登录失败：{message}',
      'oauth.startFailed': '无法发起登录：{message}',
      'oauth.answerFailed': '提交失败：{message}',
      'oauth.alreadyRunning': '已有登录流程进行中，请先完成或取消。',
      'oauth.unavailable': '当前 DSH 无法使用该 OAuth 登录流程。',
      'oauth.hostUnreachable': '无法连接插件 Host，请刷新页面重试。',
      'gemini.title': 'Gemini 状态',
      'gemini.description': 'Google Gemini Developer API：复用凭据库中的 GOOGLE_API_KEY（与 Gemini 模型提供商共用），验证 Key、列出可用的文本生成模型，并从 Google Cloud Quotas 读取项目免费层上限（不含已用量）。勾选要显示的 Gemini 模型后，DSH 对话框下方的模型选择器只列出勾选项。',
      'gemini.keyLabel': 'API Key（GOOGLE_API_KEY）',
      'gemini.verified': '验证通过',
      'gemini.unverified': '未验证',
      'gemini.checking': '检查中…',
      'gemini.modelCount': '可用文本模型：{count} 个（接口共返回 {total} 个）',
      'gemini.modelLabel': '对话框显示的 Gemini 模型',
      'gemini.modelHint': '在 DSH 对话框下方的模型选择器中只显示勾选的 Gemini 模型，保存后生效。此设置不会切换当前会话或默认模型。',
      'gemini.checkedCount': '已勾选 {count} / {total}',
      'gemini.selectAll': '全选',
      'gemini.resetChecked': '还原',
      'gemini.save': '保存并应用',
      'gemini.saving': '应用中…',
      'gemini.saved': '已应用：对话框显示 {count} 个 Gemini 模型',
      'gemini.visibleCount': '已保存：对话框显示 {count} 个 Gemini 模型',
      'gemini.noneSelected': '至少勾选一个模型。',
      'gemini.noModels': '当前 DSH Gemini 提供商没有可用模型。',
      'gemini.visibilityUnavailable': '暂时读不到 DSH 模型目录，或配置编辑器不可用；模型显示筛选暂未启用。',
      'gemini.invalidModels': '所选模型不在当前 DSH Gemini 模型目录中，请刷新后重试。',
      'gemini.updateFailed': '更新 DSH 模型目录失败：{message}',
      'gemini.verifyFailed': '配置已提交，但模型目录尚未刷新到预期结果：{message}',
      'gemini.refresh': '刷新状态',
      'gemini.refreshing': '刷新中…',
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
      'gemini.keyMissing': '未找到 GOOGLE_API_KEY，请先在 DSH 的模型设置中配置 Gemini，或把 Key 写入凭据库。',
      'gemini.invalidKey': 'Gemini API Key 无效或未授权。',
      'gemini.upstreamHttp': 'Gemini 接口返回 HTTP {status}。',
      'gemini.unreachable': '无法连接 Gemini 模型接口：{message}',
      'gemini.empty': 'Gemini 接口没有返回可用的文本生成模型。',
      'gemini.invalidModel': '该模型不在当前 Key 的可用列表中。',
      'gemini.keyRequired': '尚未配置 Gemini API Key。',
      'gemini.saveFailed': '保存模型选择失败：{message}',
      'gemini.quotaTitle': '免费层限额（Cloud Quotas）',
      'gemini.quotaLoading': '正在读取 Cloud Quotas 免费层上限…',
      'gemini.quotaSource': '项目 {project} · Google Cloud Quotas 返回的免费层上限，只含上限，不含已用量和剩余量。',
      'gemini.quotaMatched': '匹配到 Cloud Quotas 模型：{model}',
      'gemini.quotaAlias': '当前模型 {model} 是别名或未在 Cloud Quotas 中单独列出。下面是当前 Key 可用模型中能匹配到的免费层上限：',
      'gemini.quotaNoMatch': 'Cloud Quotas 没有返回当前 Key 可用模型的免费层数值（Pro、实验或预览模型常为空）。',
      'gemini.quotaRpm': 'RPM',
      'gemini.quotaTpm': 'TPM',
      'gemini.quotaRpd': 'RPD',
      'gemini.quotaTpd': '每日 Token',
      'gemini.quotaUnlimited': '不限',
      'gemini.quotaRpmUnit': '次/分钟',
      'gemini.quotaRpdUnit': '次/天',
      'gemini.quotaTpmUnit': 'tokens/分钟',
      'gemini.quotaTpdUnit': 'tokens/天',
      'gemini.quotaNote': '说明：数值是 Google Cloud Quotas 返回的免费层上限；「不限」表示配额值为 -1。部分模型或别名没有数值。已用量和剩余量需要项目开通结算后由 Cloud Monitoring 提供，本页尚未接入。',
      'gemini.quotaKeyMissing': '未找到只读服务账号凭据 GOOGLE_CLOUD_QUOTA_KEY，未加载免费层限额。',
      'gemini.quotaKeyInvalid': 'GOOGLE_CLOUD_QUOTA_KEY 不是有效的服务账号 JSON 密钥。',
      'gemini.quotaPermission': '读取 Cloud Quotas 被拒绝（HTTP {status}）：{message}',
      'gemini.quotaAuthFailed': '服务账号换取 Google 访问令牌失败：{message}',
      'gemini.quotaTimeout': '读取 Cloud Quotas 超时。',
      'gemini.quotaUnreachable': '连接 Cloud Quotas 失败：{message}',
      'gemini.quotaHttp': 'Cloud Quotas 返回 HTTP {status}。',
      'gemini.quotaEmpty': 'Cloud Quotas 没有返回可用的免费层配额。',
      'gemini.quotaGeneric': '读取 Cloud Quotas 失败：{message}',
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
      'provider.gemini': 'Gemini',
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
      'error.copilotNotLoggedIn': 'GitHub Copilot is not signed in. Open the sidebar "Third-party subscriptions" → "Official subscription sign-in (OAuth)" and sign in with GitHub.',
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
      'oauth.title': 'Official subscription sign-in (OAuth)',
      'oauth.description': 'Sign in to official subscription accounts without entering an API key in settings. GitHub Copilot uses a device code: choose Sign in with GitHub, then enter the code on the GitHub page.',
      'oauth.provider.configured': 'Signed in',
      'oauth.provider.notConfigured': 'Not signed in',
      'oauth.provider.unavailable': 'This sign-in flow is not registered in DSH',
      'oauth.login': 'Sign in',
      'oauth.loginGithub': 'Sign in with GitHub',
      'oauth.relogin': 'Sign in again',
      'oauth.starting': 'Starting sign-in…',
      'oauth.waiting': 'Waiting for you to finish signing in…',
      'oauth.cancelling': 'Cancelling…',
      'oauth.openLink': 'Open sign-in page',
      'oauth.copyCode': 'Copy code',
      'oauth.copied': 'Copied',
      'oauth.codeHint': 'Enter this code on the GitHub sign-in page to authorize; this panel updates automatically when finished.',
      'oauth.enterpriseHint': 'For a personal GitHub account, leave this blank and choose Continue. Only GitHub Enterprise needs a domain.',
      'oauth.continue': 'Continue',
      'oauth.cancel': 'Cancel sign-in',
      'oauth.success': 'Signed in; the authorization has been saved.',
      'oauth.successNext': 'Next: open Settings → Models → Add model provider, choose {provider}, leave the API key blank and save, then pick a model in the model selector.',
      'oauth.cancelled': 'Sign-in was cancelled.',
      'oauth.failed': 'Sign-in failed: {message}',
      'oauth.startFailed': 'Could not start sign-in: {message}',
      'oauth.answerFailed': 'Could not submit: {message}',
      'oauth.alreadyRunning': 'Another sign-in is already in progress; finish or cancel it first.',
      'oauth.unavailable': 'This OAuth sign-in flow is unavailable in the current DSH.',
      'oauth.hostUnreachable': 'Could not reach the plugin Host. Refresh the page and try again.',
      'gemini.title': 'Gemini status',
      'gemini.description': 'Google Gemini Developer API: reuses GOOGLE_API_KEY from the credential store (shared with the Gemini model provider), verifies the key, lists available text-generation models, and reads the project free-tier limits from Google Cloud Quotas (limits only, no usage). Ticked Gemini models are the only Google models listed in the DSH model picker below the message box.',
      'gemini.keyLabel': 'API key (GOOGLE_API_KEY)',
      'gemini.verified': 'Verified',
      'gemini.unverified': 'Not verified',
      'gemini.checking': 'Checking…',
      'gemini.modelCount': 'Available text models: {count} (API returned {total} in total)',
      'gemini.modelLabel': 'Gemini models shown in the message box',
      'gemini.modelHint': 'Only ticked Gemini models will appear in the DSH model picker below the message box after you save. This does not switch the current session or default model.',
      'gemini.checkedCount': 'Ticked {count} / {total}',
      'gemini.selectAll': 'Select all',
      'gemini.resetChecked': 'Reset',
      'gemini.save': 'Save and apply',
      'gemini.saving': 'Applying…',
      'gemini.saved': 'Applied: the message box lists {count} Gemini models',
      'gemini.visibleCount': 'Saved: the message box lists {count} Gemini models',
      'gemini.noneSelected': 'Tick at least one model.',
      'gemini.noModels': 'The DSH Google provider currently has no available models.',
      'gemini.visibilityUnavailable': 'The DSH model catalog or configuration editor is unavailable; model visibility is disabled.',
      'gemini.invalidModels': 'A selected model is not in the current DSH Gemini catalog. Refresh and try again.',
      'gemini.updateFailed': 'Could not update the DSH model catalog: {message}',
      'gemini.verifyFailed': 'The configuration was submitted, but the model catalog did not refresh to the expected result: {message}',
      'gemini.refresh': 'Refresh status',
      'gemini.refreshing': 'Refreshing…',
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
      'gemini.keyMissing': 'GOOGLE_API_KEY was not found. Configure Gemini in DSH model settings or add the key to the credential store first.',
      'gemini.invalidKey': 'The Gemini API key is invalid or unauthorized.',
      'gemini.upstreamHttp': 'The Gemini API returned HTTP {status}.',
      'gemini.unreachable': 'Could not reach the Gemini models API: {message}',
      'gemini.empty': 'The Gemini API returned no usable text-generation models.',
      'gemini.invalidModel': 'The model is not in the available list for this key.',
      'gemini.keyRequired': 'No Gemini API key is configured yet.',
      'gemini.saveFailed': 'Could not save the model choice: {message}',
      'gemini.quotaTitle': 'Free-tier limits (Cloud Quotas)',
      'gemini.quotaLoading': 'Loading free-tier limits from Cloud Quotas…',
      'gemini.quotaSource': 'Project {project} · free-tier limits from Google Cloud Quotas; ceilings only, no usage or remaining amount.',
      'gemini.quotaMatched': 'Matched Cloud Quotas model: {model}',
      'gemini.quotaAlias': '{model} is an alias or is not listed separately in Cloud Quotas. Free-tier limits matched to models available for this key are listed below:',
      'gemini.quotaNoMatch': 'Cloud Quotas returned no free-tier values for models available to this key (often empty for Pro, experimental or preview models).',
      'gemini.quotaRpm': 'RPM',
      'gemini.quotaTpm': 'TPM',
      'gemini.quotaRpd': 'RPD',
      'gemini.quotaTpd': 'Daily tokens',
      'gemini.quotaUnlimited': 'Unlimited',
      'gemini.quotaRpmUnit': 'requests/min',
      'gemini.quotaRpdUnit': 'requests/day',
      'gemini.quotaTpmUnit': 'tokens/min',
      'gemini.quotaTpdUnit': 'tokens/day',
      'gemini.quotaNote': 'Note: values are free-tier ceilings from Google Cloud Quotas; "Unlimited" means a quota value of -1. Some models or aliases have no value. Usage and remaining amounts come from Cloud Monitoring after billing is enabled on the project, and are not wired into this page yet.',
      'gemini.quotaKeyMissing': 'GOOGLE_CLOUD_QUOTA_KEY was not found; free-tier limits were not loaded.',
      'gemini.quotaKeyInvalid': 'GOOGLE_CLOUD_QUOTA_KEY is not a valid service-account JSON key.',
      'gemini.quotaPermission': 'Cloud Quotas refused the read (HTTP {status}): {message}',
      'gemini.quotaAuthFailed': 'The service account could not obtain a Google access token: {message}',
      'gemini.quotaTimeout': 'The Cloud Quotas read timed out.',
      'gemini.quotaUnreachable': 'Could not reach Cloud Quotas: {message}',
      'gemini.quotaHttp': 'Cloud Quotas returned HTTP {status}.',
      'gemini.quotaEmpty': 'Cloud Quotas returned no usable free-tier limits.',
      'gemini.quotaGeneric': 'Could not read Cloud Quotas: {message}',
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

    function geminiStatusErrorText(result, t) {
      const code = result && result.code
      if (code === 'MISSING_CREDENTIAL' || code === 'GEMINI_KEY_REQUIRED') return t('gemini.keyMissing')
      if (code === 'INVALID_KEY') return t('gemini.invalidKey')
      if (code === 'TIMEOUT') return t('error.timeout')
      if (code === 'UPSTREAM_UNREACHABLE' || code === 'NETWORK') {
        return t('gemini.unreachable', { message: (result && result.message) || t('error.network') })
      }
      if (typeof code === 'string' && code.startsWith('UPSTREAM_HTTP_')) {
        return t('gemini.upstreamHttp', { status: (result && result.status) || code.slice('UPSTREAM_HTTP_'.length) })
      }
      if (code === 'INVALID_MODEL' || code === 'MODEL_NOT_AVAILABLE') return t('gemini.invalidModel')
      if (code === 'EMPTY_RESPONSE') return t('gemini.empty')
      return t('error.generic', { message: (result && (result.message || result.code)) || 'unknown' })
    }

    function geminiVisibilityErrorText(result, t) {
      const code = result && result.code
      if (code === 'INVALID_MODELS') return t('gemini.invalidModels')
      if (code === 'VISIBILITY_UNAVAILABLE' || code === 'CATALOG_UNAVAILABLE') return t('gemini.visibilityUnavailable')
      if (code === 'VISIBILITY_UPDATE_FAILED' || code === 'STATE_WRITE_FAILED') {
        return t('gemini.updateFailed', { message: (result && result.message) || code })
      }
      if (code === 'VISIBILITY_VERIFY_FAILED') {
        return t('gemini.verifyFailed', { message: (result && result.message) || code })
      }
      return geminiStatusErrorText(result, t)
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

    function geminiQuotaModelMatch(modelId, quotaModel) {
      if (typeof modelId !== 'string' || typeof quotaModel !== 'string' || !modelId || !quotaModel) return false
      if (modelId === quotaModel) return true
      const base = modelId
        .replace(/-preview(?:-[a-z0-9]+)*$/i, '')
        .replace(/-it$/i, '')
      return base === quotaModel
    }

    function geminiQuotaValueText(value, t) {
      if (value === null || value === undefined || value === '') return null
      const n = Number(value)
      if (!Number.isFinite(n)) return null
      if (n === -1) return t('gemini.quotaUnlimited')
      return formatAmount(n)
    }

    function geminiQuotaMetricItems(row, t) {
      if (!row) return []
      return [
        { key: 'rpm', label: t('gemini.quotaRpm'), unit: t('gemini.quotaRpmUnit'), value: geminiQuotaValueText(row.rpm, t) },
        { key: 'tpm', label: t('gemini.quotaTpm'), unit: t('gemini.quotaTpmUnit'), value: geminiQuotaValueText(row.tpm, t) },
        { key: 'rpd', label: t('gemini.quotaRpd'), unit: t('gemini.quotaRpdUnit'), value: geminiQuotaValueText(row.rpd, t) },
        { key: 'tpd', label: t('gemini.quotaTpd'), unit: t('gemini.quotaTpdUnit'), value: geminiQuotaValueText(row.tpd, t) },
      ].filter((item) => item.value !== null)
    }

    function geminiQuotaSummaryText(row, t) {
      return geminiQuotaMetricItems(row, t).map((item) => (
        item.value === t('gemini.quotaUnlimited')
          ? `${item.label} ${item.value}`
          : `${item.label} ${item.value} ${item.unit}`
      )).join(' · ')
    }

    function geminiQuotaErrorText(quota, t) {
      const code = quota && quota.code
      if (code === 'QUOTA_KEY_MISSING') return t('gemini.quotaKeyMissing')
      if (code === 'QUOTA_KEY_INVALID') return t('gemini.quotaKeyInvalid')
      if (code === 'QUOTA_PERMISSION_DENIED') {
        return t('gemini.quotaPermission', { status: (quota && quota.status) || 403, message: (quota && quota.message) || '' })
      }
      if (code === 'QUOTA_AUTH_FAILED') return t('gemini.quotaAuthFailed', { message: (quota && quota.message) || '' })
      if (code === 'QUOTA_TIMEOUT') return t('gemini.quotaTimeout')
      if (code === 'QUOTA_UNREACHABLE') return t('gemini.quotaUnreachable', { message: (quota && quota.message) || t('error.network') })
      if (typeof code === 'string' && code.startsWith('QUOTA_HTTP_')) {
        return t('gemini.quotaHttp', { status: (quota && quota.status) || code.slice('QUOTA_HTTP_'.length) })
      }
      if (code === 'QUOTA_EMPTY' || code === 'QUOTA_BAD_RESPONSE') return t('gemini.quotaEmpty')
      return t('gemini.quotaGeneric', { message: (quota && (quota.message || quota.code)) || 'unknown' })
    }

    function qianfanQuotaNoticeFromBody(body, t) {
      const code = body && body.code
      if (code === 'QIANFAN_COOKIE_REQUIRED') return { tone: 'info', text: t('login.status.missing') }
      if (code === 'QIANFAN_COOKIE_EXPIRED') return { tone: 'warn', text: t('qianfan.cookieExpired') }
      if (code === 'QIANFAN_NO_PLAN') return { tone: 'warn', text: t('qianfan.noPlan') }
      return { tone: 'error', text: errorText({ code: code || 'UNKNOWN', message: (body && body.message) || '', status: body && body.status }, t) }
    }

    function OfficialOAuthCard(props) {
      const t = props && props.t
      if (typeof t !== 'function') throw new Error('OAuth card requires its translation function')
      const [snapshot, setSnapshot] = useState({ status: 'idle', provider: null, method: null, notices: [], prompt: null, error: null, providers: [] })
      const [answer, setAnswer] = useState('')
      const [busy, setBusy] = useState(false)
      const [actionError, setActionError] = useState(null)
      const [copied, setCopied] = useState(false)
      const running = snapshot.status === 'running' || snapshot.status === 'cancelling'
      const promptId = snapshot.prompt ? snapshot.prompt.id : null

      const fetchStatus = async () => {
        try {
          const response = await fetch(requestUrl(OAUTH_STATUS_PATH), { credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body || body.ok !== true) {
            const code = body && body.code
            setActionError(code === 'OAUTH_UNAVAILABLE' ? t('oauth.unavailable') : (body && body.message) || `HTTP ${response.status}`)
            return
          }
          setSnapshot((prev) => ({
            status: typeof body.status === 'string' ? body.status : prev.status,
            provider: body.provider === undefined ? prev.provider : body.provider,
            method: body.method === undefined ? prev.method : body.method,
            notices: Array.isArray(body.notices) ? body.notices : [],
            prompt: body.prompt || null,
            error: body.error || null,
            providers: Array.isArray(body.providers) ? body.providers : prev.providers,
          }))
          setActionError(null)
        } catch {
          setActionError(t('oauth.hostUnreachable'))
        }
      }

      useEffect(() => {
        fetchStatus()
      }, [])

      useEffect(() => {
        if (!running) return undefined
        const timer = window.setInterval(fetchStatus, 1000)
        return () => window.clearInterval(timer)
      }, [running])

      useEffect(() => {
        setAnswer('')
        setCopied(false)
      }, [promptId])

      async function postJson(path, payload) {
        try {
          const response = await fetch(requestUrl(path), {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(payload || {}),
          })
          const body = await response.json().catch(() => null)
          return { response, body }
        } catch (error) {
          return { response: null, body: null, error }
        }
      }

      async function startOAuth(providerId) {
        setBusy(true)
        setActionError(null)
        const { response, body, error } = await postJson(OAUTH_START_PATH, { provider: providerId, method: 'oauth' })
        if (!response) {
          setActionError(t('oauth.startFailed', { message: error && error.message ? error.message : String(error) }))
          setBusy(false)
          return
        }
        if (!response.ok || !body || body.ok !== true) {
          const code = body && body.code
          const message = code === 'ALREADY_IN_FLIGHT' ? t('oauth.alreadyRunning')
            : (code === 'OAUTH_FLOW_MISSING' || code === 'OAUTH_UNAVAILABLE') ? t('oauth.unavailable')
              : (body && body.message) || code || `HTTP ${response.status}`
          setActionError(t('oauth.startFailed', { message }))
        } else if (body.state) {
          setSnapshot((prev) => ({
            status: body.state.status || 'running',
            provider: body.state.provider || providerId,
            method: body.state.method || 'oauth',
            notices: Array.isArray(body.state.notices) ? body.state.notices : [],
            prompt: body.state.prompt || null,
            error: body.state.error || null,
            providers: prev.providers,
          }))
        }
        setBusy(false)
        fetchStatus()
      }

      async function submitAnswer() {
        const prompt = snapshot.prompt
        if (!prompt) return
        setActionError(null)
        const { response, body, error } = await postJson(OAUTH_ANSWER_PATH, { promptId: prompt.id, value: answer })
        if (!response) {
          setActionError(t('oauth.answerFailed', { message: error && error.message ? error.message : String(error) }))
          return
        }
        if (!response.ok || !body || body.ok !== true) {
          setActionError(t('oauth.answerFailed', { message: (body && body.code) || `HTTP ${response.status}` }))
          return
        }
        setAnswer('')
        fetchStatus()
      }

      async function cancelOAuth() {
        setActionError(null)
        const { response } = await postJson(OAUTH_CANCEL_PATH, {})
        if (!response) setActionError(t('oauth.hostUnreachable'))
        fetchStatus()
      }

      function copy(value) {
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(value).then(() => {
              setCopied(true)
              window.setTimeout(() => setCopied(false), 1500)
            }).catch(() => {})
          }
        } catch {}
      }

      const providers = Array.isArray(snapshot.providers) ? snapshot.providers : []
      const activeLabel = (providerId) => {
        const found = providers.find((item) => item.id === providerId)
        return (found && found.label) || providerId || ''
      }
      const cardStyle = {
        marginTop: '16px', padding: '20px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '14px',
        background: 'var(--dsw-alias-bg-layer-1)', boxSizing: 'border-box',
      }
      const btn = (primary) => ({
        height: '34px', padding: '0 14px',
        border: primary ? '1px solid var(--dsw-alias-brand-primary)' : '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '8px', background: primary ? 'transparent' : 'var(--dsw-alias-bg-layer-2)',
        color: primary ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-primary)',
        fontSize: '12px', fontWeight: primary ? 600 : 400, fontFamily: 'inherit', cursor: 'pointer',
      })
      const codeStyle = {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '18px', fontWeight: 700, letterSpacing: '2px',
        padding: '6px 10px', borderRadius: '8px', background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-primary)', userSelect: 'all',
      }

      const children = [
        h('div', { key: 'title', style: { fontSize: '15px', fontWeight: 600 } }, t('oauth.title')),
        h('div', { key: 'desc', style: { marginTop: '4px', fontSize: '12px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' } }, t('oauth.description')),
        h('div', { key: 'providers', style: { marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' } },
          providers.length > 0
            ? providers.map((provider) => h('div', {
                key: provider.id,
                style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '10px 12px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-2)' },
              }, [
                h('div', { key: 'info', style: { minWidth: 0 } }, [
                  h('div', { key: 'label', style: { fontSize: '13px', fontWeight: 600 } }, provider.label || provider.id),
                  h('div', { key: 'state', style: { marginTop: '2px', fontSize: '11px', color: provider.configured ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-label-secondary)' } },
                    !provider.available ? t('oauth.provider.unavailable') : (provider.configured ? t('oauth.provider.configured') : t('oauth.provider.notConfigured'))),
                ]),
                h('button', {
                  key: 'signin',
                  type: 'button',
                  disabled: busy || running || !provider.available,
                  onClick: () => startOAuth(provider.id),
                  style: btn(true),
                }, provider.id === 'github-copilot' ? t('oauth.loginGithub') : (provider.configured ? t('oauth.relogin') : t('oauth.login'))),
              ]))
            : h('div', { key: 'loading', style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('pill.loading')),
        ),
      ]
      if (actionError) {
        children.push(h('div', { key: 'action-error', role: 'alert', style: { marginTop: '10px', fontSize: '12px', lineHeight: '1.6', color: 'var(--dsw-alias-state-error-primary)', overflowWrap: 'anywhere' } }, actionError))
      }
      if (running) {
        const statusLabel = snapshot.status === 'cancelling' ? t('oauth.cancelling') : t('oauth.waiting')
        const activeChildren = [
          h('div', { key: 'active-title', style: { fontSize: '12px', fontWeight: 600 } }, activeLabel(snapshot.provider) + ' · ' + statusLabel),
        ]
        snapshot.notices.forEach((notice, index) => {
          activeChildren.push(h('div', { key: 'notice-' + index, style: { marginTop: '8px', fontSize: '12px', lineHeight: '1.6', color: 'var(--dsw-alias-label-secondary)' } }, [
            h('div', { key: 'message' }, notice.message || ''),
            notice.url ? h('div', { key: 'url', style: { marginTop: '6px' } }, h('a', {
              href: notice.url, target: '_blank', rel: 'noopener noreferrer',
              style: { display: 'inline-flex', alignItems: 'center', height: '30px', padding: '0 12px', boxSizing: 'border-box', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)', fontSize: '12px', textDecoration: 'none' },
            }, t('oauth.openLink'))) : null,
            notice.code ? h('div', { key: 'code-row', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '6px' } }, [
              h('div', { key: 'code', style: codeStyle }, notice.code),
              h('button', { key: 'copy', type: 'button', onClick: () => copy(notice.code), style: btn(false) }, copied ? t('oauth.copied') : t('oauth.copyCode')),
            ]) : null,
            notice.code ? h('div', { key: 'hint', style: { marginTop: '6px', fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' } }, t('oauth.codeHint')) : null,
          ]))
        })
        if (snapshot.prompt) {
          activeChildren.push(h('div', { key: 'prompt', style: { marginTop: '10px' } }, [
            h('div', { key: 'message', style: { fontSize: '12px', lineHeight: '1.6', color: 'var(--dsw-alias-label-primary)' } }, snapshot.prompt.message || ''),
            snapshot.provider === 'github-copilot' && snapshot.prompt.kind === 'text'
              ? h('div', { key: 'hint', style: { marginTop: '4px', fontSize: '12px', lineHeight: '1.6', color: 'var(--dsw-alias-label-secondary)' } }, t('oauth.enterpriseHint'))
              : null,
            snapshot.prompt.kind === 'select' && Array.isArray(snapshot.prompt.options)
              ? h('select', {
                  key: 'select', value: answer, onChange: (event) => setAnswer(event.target.value),
                  style: { display: 'block', width: '100%', height: '34px', marginTop: '6px', padding: '0 8px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '8px', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: '12px', fontFamily: 'inherit' },
                }, [h('option', { key: 'blank', value: '' }, '—'), ...snapshot.prompt.options.map((option) => h('option', { key: option.id, value: option.id }, option.label || option.id))])
              : h('input', {
                  key: 'input', type: snapshot.prompt.kind === 'secret' ? 'password' : 'text', value: answer,
                  placeholder: snapshot.prompt.placeholder || '', autoComplete: 'off', spellCheck: false,
                  onChange: (event) => setAnswer(event.target.value),
                  onKeyDown: (event) => { if (event.key === 'Enter') submitAnswer() },
                  style: { display: 'block', width: '100%', height: '34px', boxSizing: 'border-box', marginTop: '6px', padding: '0 10px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '8px', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: '12px', fontFamily: 'inherit', outline: 'none' },
                }),
            h('div', { key: 'prompt-actions', style: { marginTop: '8px' } }, h('button', { type: 'button', onClick: submitAnswer, style: btn(true) }, t('oauth.continue'))),
          ]))
        }
        activeChildren.push(h('div', { key: 'cancel-row', style: { marginTop: '10px' } }, h('button', {
          type: 'button', disabled: snapshot.status === 'cancelling', onClick: cancelOAuth, style: btn(false),
        }, snapshot.status === 'cancelling' ? t('oauth.cancelling') : t('oauth.cancel'))))
        children.push(h('div', { key: 'active', style: { marginTop: '12px', padding: '12px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '10px', background: 'var(--dsw-alias-bg-base)' } }, activeChildren))
      } else if (snapshot.status === 'authorized') {
        children.push(h('div', { key: 'authorized', role: 'status', style: { marginTop: '12px', padding: '10px 12px', borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-2)', fontSize: '12px', lineHeight: '1.7', color: 'var(--dsw-alias-state-success-primary)' } }, [
          h('div', { key: 'ok', style: { fontWeight: 600 } }, t('oauth.success')),
          h('div', { key: 'next', style: { marginTop: '4px', color: 'var(--dsw-alias-label-secondary)' } }, t('oauth.successNext', { provider: activeLabel(snapshot.provider) })),
        ]))
      } else if (snapshot.status === 'failed') {
        children.push(h('div', { key: 'failed', role: 'alert', style: { marginTop: '12px', fontSize: '12px', lineHeight: '1.6', color: 'var(--dsw-alias-state-error-primary)', overflowWrap: 'anywhere' } }, t('oauth.failed', { message: snapshot.error || 'unknown' })))
      } else if (snapshot.status === 'cancelled') {
        children.push(h('div', { key: 'cancelled', role: 'status', style: { marginTop: '12px', fontSize: '12px', lineHeight: '1.6', color: 'var(--dsw-alias-label-secondary)' } }, t('oauth.cancelled')))
      }
      return h('div', { style: cardStyle }, children)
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
      const [gemini, setGemini] = useState({
        loading: true, configured: false, masked: null, verified: false, models: [],
        modelCount: 0, totalModelCount: 0, selectedModel: '', code: null, message: null, status: null, fetchedAt: 0,
        quotaLimits: null, visibilitySupported: false, visibilityExplicit: false,
        availableModels: [], visibleModels: [], visibilityError: null,
      })
      const [geminiChecked, setGeminiChecked] = useState([])
      const [geminiNotice, setGeminiNotice] = useState(null)
      const [geminiBusy, setGeminiBusy] = useState(false)
      const [geminiRefreshing, setGeminiRefreshing] = useState(false)
      const [extraVisibility, setExtraVisibility] = useState(() => ({
        minimax: { loading: true, refreshing: false, busy: false, availableModels: [], visibleModels: [], visibilitySupported: false, checked: [], notice: null, error: null },
        qianfan: { loading: true, refreshing: false, busy: false, availableModels: [], visibleModels: [], visibilitySupported: false, checked: [], notice: null, error: null },
      }))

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

      const refreshGemini = async (force) => {
        setGeminiRefreshing(true)
        setGemini((prev) => ({ ...prev, loading: true, code: null, message: null, status: null }))
        try {
          const response = await fetch(requestUrl(GEMINI_STATUS_PATH + (force === true ? '?refresh=1' : '')), { credentials: 'same-origin', headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true) {
            const visible = Array.isArray(body.visibleModels)
              ? body.visibleModels.filter((id) => typeof id === 'string')
              : []
            setGemini({
              loading: false,
              availableModels: Array.isArray(body.availableModels) ? body.availableModels : [],
              visibleModels: visible,
              ...body,
            })
            setGeminiChecked(visible)
          } else {
            setGemini((prev) => ({
              ...prev,
              loading: false,
              verified: false,
              code: (body && body.code) || `HTTP_${response.status}`,
              message: (body && body.message) || '',
              status: (body && body.status) || response.status,
            }))
          }
        } catch (error) {
          setGemini((prev) => ({
            ...prev,
            loading: false,
            verified: false,
            code: 'NETWORK',
            message: error && error.message ? error.message : String(error),
          }))
        } finally {
          setGeminiRefreshing(false)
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
        refreshCredentials()
        refreshMiniQuota()
        refreshQianfanQuota()
        refreshGemini()
        refreshExtraVisibility('minimax')
        refreshExtraVisibility('qianfan')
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

      async function saveGeminiVisibleModels() {
        const models = geminiChecked.slice()
        if (models.length === 0) {
          setGeminiNotice({ tone: 'error', text: t('gemini.noneSelected') })
          return
        }
        setGeminiBusy(true)
        setGeminiNotice(null)
        try {
          const response = await fetch(requestUrl(GEMINI_VISIBLE_MODELS_PATH), {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ models }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body || body.ok !== true) {
            setGeminiNotice({
              tone: 'error',
              text: geminiVisibilityErrorText(body || { code: `HTTP_${response.status}`, status: response.status }, t),
            })
            return
          }
          const visible = Array.isArray(body.visibleModels)
            ? body.visibleModels.filter((id) => typeof id === 'string')
            : models
          setGemini((prev) => ({
            ...prev,
            visibleModels: visible,
            availableModels: Array.isArray(body.availableModels) ? body.availableModels : prev.availableModels,
            visibilitySupported: true,
            visibilityExplicit: true,
          }))
          setGeminiChecked(visible)
          setGeminiNotice({ tone: 'ok', text: t('gemini.saved', { count: visible.length }) })
        } catch (error) {
          setGeminiNotice({
            tone: 'error',
            text: t('gemini.saveFailed', { message: error && error.message ? error.message : String(error) }),
          })
        } finally {
          setGeminiBusy(false)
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
              ? h('span', { key: 'checked-count', style: { fontSize: '11px', fontWeight: 400 } }, t('gemini.checkedCount', { count: checked.length, total: available.length }))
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
            }, t('gemini.selectAll')),
            h('button', {
              key: 'reset', type: 'button', disabled: resetDisabled, onClick: resetChecked, style: buttonStyle(resetDisabled),
            }, t('gemini.resetChecked')),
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

      const minimaxCard = h('div', { style: cardStyle }, [
        h('div', { key: 'title', style: { fontSize: '15px', fontWeight: 600 } }, 'MiniMax'),
        h('div', { key: 'desc', style: { marginTop: '4px', fontSize: '12px', lineHeight: '1.6', color: 'var(--dsw-alias-label-secondary)' } }, t('setup.minimax.description')),
        h('div', { key: 'status', style: { marginTop: '10px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, credentialStatusText(cred.minimax)),
        h('label', { key: 'label', htmlFor: 'setup-minimax-key', style: labelStyle }, t('setup.minimax.keyLabel')),
        h('input', {
          key: 'key',
          id: 'setup-minimax-key',
          type: 'password',
          value: miniKey,
          autoComplete: 'off',
          spellCheck: false,
          placeholder: t('setup.minimax.keyPlaceholder'),
          onChange: (event) => setMiniKey(event.target.value),
          style: inputStyle,
        }),
        h('div', { key: 'actions', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '10px' } }, [
          h('button', { key: 'save', type: 'button', disabled: busy !== null, onClick: () => saveKey('minimax'), style: primaryBtn }, busy === 'minimax' ? t('setup.saving') : t('setup.save')),
          h('button', { key: 'clear', type: 'button', disabled: busy !== null, onClick: () => clearKey('minimax'), style: secondaryBtn }, busy === 'clear:minimax' ? t('setup.clearing') : t('setup.clear')),
          h('a', { key: 'get', href: 'https://platform.minimax.cn/console/plan', target: '_blank', rel: 'noopener noreferrer', style: linkStyle }, t('setup.minimax.getKey')),
        ]),
        notice.minimax ? h('div', { key: 'notice', role: 'status', style: noticeStyle(notice.minimax.tone) }, notice.minimax.text) : null,
        modelVisibilitySection('minimax', t('provider.minimax')),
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
        h('div', { key: 'title', style: { fontSize: '15px', fontWeight: 600 } }, '百度千帆 Token Plan'),
        h('div', { key: 'desc', style: { marginTop: '4px', fontSize: '12px', lineHeight: '1.6', color: 'var(--dsw-alias-label-secondary)' } }, t('setup.qianfan.description')),
        h('div', { key: 'status', style: { marginTop: '10px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, credentialStatusText(cred.qianfan)),
        h('label', { key: 'label', htmlFor: 'setup-qianfan-key', style: labelStyle }, t('setup.qianfan.keyLabel')),
        h('input', {
          key: 'key',
          id: 'setup-qianfan-key',
          type: 'password',
          value: qianfanKey,
          autoComplete: 'off',
          spellCheck: false,
          placeholder: t('setup.qianfan.keyPlaceholder'),
          onChange: (event) => setQianfanKey(event.target.value),
          style: inputStyle,
        }),
        h('div', { key: 'actions', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '10px' } }, [
          h('button', { key: 'save', type: 'button', disabled: busy !== null, onClick: () => saveKey('qianfan'), style: primaryBtn }, busy === 'qianfan' ? t('setup.saving') : t('setup.save')),
          h('button', { key: 'clear', type: 'button', disabled: busy !== null, onClick: () => clearKey('qianfan'), style: secondaryBtn }, busy === 'clear:qianfan' ? t('setup.clearing') : t('setup.clear')),
          h('a', { key: 'get', href: 'https://console.bce.baidu.com/qianfan/resource/token-plan', target: '_blank', rel: 'noopener noreferrer', style: linkStyle }, t('setup.qianfan.getKey')),
        ]),
        notice.qianfan ? h('div', { key: 'notice', role: 'status', style: noticeStyle(notice.qianfan.tone) }, notice.qianfan.text) : null,
        modelVisibilitySection('qianfan', t('provider.qianfan')),
        h('div', { key: 'cookie-title', style: sectionTitleStyle }, t('setup.qianfan.cookieSection')),
        h('div', { key: 'cookie-status', style: { marginTop: '8px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } },
          cred.qianfanCookie && cred.qianfanCookie.configured ? t('setup.qianfan.cookieConfigured') : t('setup.qianfan.cookieNotConfigured')),
        h('div', { key: 'login-actions', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '10px' } }, [
          h('button', {
            key: 'go',
            type: 'button',
            disabled: activeLogin,
            onClick: startLogin,
            style: {
              height: '34px',
              padding: '0 14px',
              border: '1px solid var(--dsw-alias-brand-primary)',
              borderRadius: '8px',
              background: 'transparent',
              color: 'var(--dsw-alias-brand-primary)',
              fontSize: '12px',
              fontWeight: 600,
              fontFamily: 'inherit',
              cursor: activeLogin ? 'default' : 'pointer',
              opacity: activeLogin ? 0.65 : 1,
            },
          }, loginLabel),
          activeLogin ? h('button', {
            key: 'cancel',
            type: 'button',
            onClick: cancelLogin,
            style: {
              height: '34px', padding: '0 12px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '8px',
              background: 'transparent', color: 'var(--dsw-alias-label-secondary)', fontSize: '12px', fontFamily: 'inherit', cursor: 'pointer',
            },
          }, t('login.cancel')) : null,
        ]),
        activeLogin ? h('div', {
          key: 'waiting',
          role: 'status',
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

      const geminiModels = Array.isArray(gemini.models) ? gemini.models : []
      const geminiAvailable = Array.isArray(gemini.availableModels)
        ? gemini.availableModels.filter((item) => item && typeof item.id === 'string')
        : []
      const geminiAvailableIds = geminiAvailable.map((item) => item.id)
      const geminiSavedVisible = Array.isArray(gemini.visibleModels)
        ? gemini.visibleModels.filter((id) => typeof id === 'string')
        : []
      const geminiSavedSet = new Set(geminiSavedVisible)
      const geminiCheckedSet = new Set(geminiChecked)
      const geminiDirty = geminiChecked.length !== geminiSavedVisible.length
        || geminiChecked.some((id) => !geminiSavedSet.has(id))
      const geminiVisibilityDisabled = gemini.loading || geminiBusy || geminiRefreshing
        || !gemini.visibilitySupported || geminiAvailable.length === 0
      const geminiAllChecked = geminiAvailable.length > 0 && geminiAvailableIds.every((id) => geminiCheckedSet.has(id))
      const geminiSaveDisabled = geminiVisibilityDisabled || !geminiDirty || geminiChecked.length === 0
      const geminiSelectAllDisabled = geminiVisibilityDisabled || geminiAllChecked
      const geminiResetDisabled = geminiVisibilityDisabled || !geminiDirty
      const toggleGeminiChecked = (id, checked) => {
        setGeminiNotice(null)
        setGeminiChecked((prev) => {
          const next = new Set(checked ? [...prev, id] : prev.filter((item) => item !== id))
          return geminiAvailableIds.filter((candidate) => next.has(candidate))
        })
      }
      const selectAllGemini = () => {
        setGeminiNotice(null)
        setGeminiChecked(geminiAvailableIds.slice())
      }
      const resetGeminiChecked = () => {
        setGeminiNotice(null)
        setGeminiChecked(geminiSavedVisible.slice())
      }
      const geminiQuota = gemini.quotaLimits && typeof gemini.quotaLimits === 'object' ? gemini.quotaLimits : null
      const geminiQuotaNodes = [
        h('div', { key: 'quota-title', style: sectionTitleStyle }, t('gemini.quotaTitle')),
      ]
      if (!geminiQuota) {
        if (gemini.loading || geminiRefreshing) {
          geminiQuotaNodes.push(h('div', {
            key: 'quota-loading', role: 'status',
            style: { marginTop: '8px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
          }, t('gemini.quotaLoading')))
        }
      } else if (geminiQuota.ok !== true) {
        geminiQuotaNodes.push(h('div', { key: 'quota-error', role: 'status', style: noticeStyle('error') }, geminiQuotaErrorText(geminiQuota, t)))
      } else {
        const freeTierRows = Array.isArray(geminiQuota.freeTier)
          ? geminiQuota.freeTier.filter((row) => row && typeof row.model === 'string')
          : []
        const quotaModel = gemini.selectedModel || ''
        const matchedQuota = freeTierRows.find((row) => geminiQuotaModelMatch(quotaModel, row.model)) || null
        geminiQuotaNodes.push(h('div', {
          key: 'quota-source',
          style: { marginTop: '8px', fontSize: '11px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' },
        }, t('gemini.quotaSource', { project: geminiQuota.projectId || '—' })))
        if (matchedQuota) {
          if (matchedQuota.model !== quotaModel) {
            geminiQuotaNodes.push(h('div', {
              key: 'quota-matched',
              style: { marginTop: '6px', fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' },
            }, t('gemini.quotaMatched', { model: matchedQuota.model })))
          }
          geminiQuotaNodes.push(h('div', {
            key: 'quota-metrics',
            style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '10px' },
          }, geminiQuotaMetricItems(matchedQuota, t).map((item) => h('div', {
            key: item.key,
            style: {
              minWidth: '124px', padding: '8px 10px', boxSizing: 'border-box', borderRadius: '10px',
              border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-2)',
            },
          }, [
            h('div', { key: 'label', style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' } }, `${item.label} · ${item.unit}`),
            h('div', { key: 'value', style: { marginTop: '2px', fontSize: '15px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, item.value),
          ]))))
        } else {
          if (quotaModel) {
            geminiQuotaNodes.push(h('div', {
              key: 'quota-alias',
              style: { marginTop: '6px', fontSize: '11px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' },
            }, t('gemini.quotaAlias', { model: quotaModel })))
          }
          const matchedAvailable = freeTierRows
            .filter((row) => geminiModels.some((item) => geminiQuotaModelMatch(item.id, row.model)))
            .slice()
            .sort((a, b) => a.model.localeCompare(b.model))
          if (matchedAvailable.length === 0) {
            geminiQuotaNodes.push(h('div', {
              key: 'quota-nomatch',
              style: { marginTop: '8px', fontSize: '11px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' },
            }, t('gemini.quotaNoMatch')))
          } else {
            geminiQuotaNodes.push(h('div', {
              key: 'quota-list',
              style: { display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '8px' },
            }, matchedAvailable.map((row) => h('div', {
              key: row.model,
              style: {
                display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '2px 12px',
                padding: '6px 8px', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-2)',
                fontSize: '11px', lineHeight: '1.7',
              },
            }, [
              h('span', { key: 'model', style: { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', color: 'var(--dsw-alias-label-primary)' } }, row.model),
              h('span', { key: 'limits', style: { color: 'var(--dsw-alias-label-secondary)' } }, geminiQuotaSummaryText(row, t)),
            ]))))
          }
        }
      }
      const geminiCard = h('div', { style: cardStyle }, [
        h('div', { key: 'title', style: { fontSize: '15px', fontWeight: 600 } }, t('gemini.title')),
        h('div', { key: 'desc', style: { marginTop: '4px', fontSize: '12px', lineHeight: '1.6', color: 'var(--dsw-alias-label-secondary)' } }, t('gemini.description')),
        h('div', { key: 'key-label', style: sectionTitleStyle }, t('gemini.keyLabel')),
        h('div', { key: 'key-status', style: { marginTop: '8px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, credentialStatusText(gemini.loading ? null : gemini)),
        gemini.loading
          ? h('div', { key: 'verify', role: 'status', style: noticeStyle('info') }, t('gemini.checking'))
          : gemini.verified
            ? h('div', { key: 'verify', role: 'status', style: noticeStyle('ok') }, t('gemini.verified'))
            : h('div', { key: 'verify', role: 'status', style: noticeStyle('error') }, geminiStatusErrorText(gemini, t)),
        !gemini.loading && gemini.verified && geminiModels.length > 0
          ? h('div', { key: 'count', style: { marginTop: '6px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } },
              t('gemini.modelCount', { count: gemini.modelCount || geminiModels.length, total: gemini.totalModelCount || geminiModels.length }))
          : null,
        h('div', { key: 'refresh-row', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '10px' } }, [
          h('button', {
            key: 'refresh', type: 'button', disabled: geminiRefreshing, onClick: () => refreshGemini(true),
            style: { ...secondaryBtn, opacity: geminiRefreshing ? 0.6 : 1, cursor: geminiRefreshing ? 'default' : 'pointer' },
          }, geminiRefreshing ? t('gemini.refreshing') : t('gemini.refresh')),
        ]),
        h('div', { key: 'model-section', style: { ...sectionTitleStyle, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
          h('span', { key: 'label' }, t('gemini.modelLabel')),
          geminiAvailable.length > 0
            ? h('span', { key: 'checked-count', style: { fontSize: '11px', fontWeight: 400, color: 'var(--dsw-alias-label-secondary)' } },
                t('gemini.checkedCount', { count: geminiChecked.length, total: geminiAvailable.length }))
            : null,
        ]),
        !gemini.loading && !gemini.visibilitySupported
          ? h('div', { key: 'visibility-unavailable', role: 'status', style: noticeStyle('warn') },
              t('gemini.visibilityUnavailable') + (gemini.visibilityError ? ` (${gemini.visibilityError})` : ''))
          : null,
        !gemini.loading && gemini.visibilitySupported && geminiAvailable.length === 0
          ? h('div', { key: 'no-models', style: { marginTop: '8px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, t('gemini.noModels'))
          : null,
        geminiAvailable.length > 0
          ? h('div', {
              key: 'model-options',
              role: 'group',
              'aria-label': t('gemini.modelLabel'),
              style: { display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '8px', maxHeight: '360px', overflowY: 'auto', paddingRight: '4px' },
            }, geminiAvailable.map((item) => {
              const checked = geminiCheckedSet.has(item.id)
              return h('label', {
                key: item.id,
                style: {
                  display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 10px', boxSizing: 'border-box',
                  border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px',
                  background: checked ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
                  cursor: geminiVisibilityDisabled ? 'default' : 'pointer', opacity: geminiVisibilityDisabled ? 0.6 : 1,
                },
              }, [
                h('input', {
                  key: 'checkbox', type: 'checkbox', checked, disabled: geminiVisibilityDisabled,
                  'aria-label': item.name || item.id,
                  onChange: (event) => toggleGeminiChecked(item.id, event.target.checked),
                  style: { flex: '0 0 auto', margin: '3px 0 0', cursor: geminiVisibilityDisabled ? 'default' : 'pointer' },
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
            }))
          : null,
        h('div', { key: 'model-hint', style: { marginTop: '6px', fontSize: '11px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' } }, t('gemini.modelHint')),
        h('div', { key: 'model-actions', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '10px' } }, [
          h('button', {
            key: 'save', type: 'button', disabled: geminiSaveDisabled, onClick: saveGeminiVisibleModels,
            style: { ...primaryBtn, opacity: geminiSaveDisabled ? 0.55 : 1, cursor: geminiSaveDisabled ? 'default' : 'pointer' },
          }, geminiBusy ? t('gemini.saving') : t('gemini.save')),
          h('button', {
            key: 'select-all', type: 'button', disabled: geminiSelectAllDisabled, onClick: selectAllGemini,
            style: { ...secondaryBtn, opacity: geminiSelectAllDisabled ? 0.55 : 1, cursor: geminiSelectAllDisabled ? 'default' : 'pointer' },
          }, t('gemini.selectAll')),
          h('button', {
            key: 'reset', type: 'button', disabled: geminiResetDisabled, onClick: resetGeminiChecked,
            style: { ...secondaryBtn, opacity: geminiResetDisabled ? 0.55 : 1, cursor: geminiResetDisabled ? 'default' : 'pointer' },
          }, t('gemini.resetChecked')),
        ]),
        gemini.visibilitySupported
          ? h('div', { key: 'saved', style: { marginTop: '8px', fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' } },
              t('gemini.visibleCount', { count: geminiSavedVisible.length }))
          : null,
        geminiNotice ? h('div', { key: 'notice', role: 'status', style: noticeStyle(geminiNotice.tone) }, geminiNotice.text) : null,
        ...geminiQuotaNodes,
        h('div', { key: 'quota-note', style: { marginTop: '14px', paddingTop: '12px', borderTop: '1px solid var(--dsw-alias-border-l1)', fontSize: '11px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary)' } }, t('gemini.quotaNote')),
      ])

      return h('div', {
        style: { height: '100%', overflowY: 'auto', boxSizing: 'border-box', background: 'var(--dsw-alias-bg-base)' },
      }, h('div', {
        style: { maxWidth: '760px', margin: '0 auto', padding: '24px 20px 36px', boxSizing: 'border-box' },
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
        tabs,
        h('div', { key: 'card-wrap', style: { marginTop: '12px' } }, active === 'minimax' ? minimaxCard : active === 'qianfan' ? qianfanCard : geminiCard),
        h('div', { key: 'oauth-card-wrap', style: { marginTop: '16px' } }, h(OfficialOAuthCard, { t })),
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
