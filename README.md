# MiniMax / Qianfan / GitHub Copilot quota

A local DSH bundle that shows subscription quota in the composer dock, beside the shell's own session statistics. It supports three providers in one widget:

- **MiniMax M Plan** — the 5-hour window and the weekly window.
- **Baidu Qianfan Token Plan (personal)** — credits or tokens used, remaining, plan status, expiry and next reset.
- **GitHub Copilot** — the account's Copilot plan, chat and completions quota, premium interactions / AI Credits and the monthly reset date.

## Switching and model following

- The readout follows the model selected in the current session: `minimax-cn` shows MiniMax, `qianfan` shows Qianfan, and `github-copilot` shows GitHub Copilot. When another provider is selected, the last view stays visible.
- Open the panel and use the **MiniMax / 千帆 / Copilot** tabs to switch manually at any time.
- The readout refreshes automatically every 60 seconds while the page is visible and immediately when the page becomes visible again.

## Sidebar: third-party subscriptions

In the left sidebar navigation there is a **第三方订阅 / Third-party subscriptions** entry that opens a page with **MiniMax / 千帆** tabs. Each tab has its own subscription key field and its own save/clear/verify flow; keys are stored only in the local DSH credential store and never returned to the browser.

### MiniMax tab

- Shows whether `MINIMAX_CN_API_KEY` is configured (masked preview only) and the current 5-hour / weekly quota.
- Accepts a MiniMax subscription key (`sk-cp-...`). **保存并验证 / Save and verify** stores it as `MINIMAX_CN_API_KEY`, calls the MiniMax quota endpoint to verify it, and refreshes the quota display and the composer readout.
- Keys with other prefixes are refused for this subscription field; pay-as-you-go handling belongs in the model settings.

### Qianfan tab

- Shows whether the Token Plan dedicated API key (`QIANFAN_TOKEN_PLAN_API_KEY`) and the console Cookie (`QIANFAN_CONSOLE_COOKIE`) are configured.
- Accepts the Token Plan dedicated API key (`bce-v3/ALTAKSP-...`). **保存并验证 / Save and verify** stores it as `QIANFAN_TOKEN_PLAN_API_KEY` and verifies it against the Token Plan models endpoint.
- Quota reads need the console Cookie. The **一键登录并读取额度 / One-click sign in and read quota** button:
  1. launches a dedicated Chrome or Edge window (its own profile directory under `~/.dsh/cache/minimax-quota-browser`) at the official Baidu Cloud console page;
  2. you sign in to your Baidu account in that window; the plugin never sees your password, and QR codes/passwords/verification stay on Baidu's page;
  3. the Host reads the console cookies through the browser's temporary loopback-only DevTools endpoint, verifies them against the Qianfan quota endpoint, saves them as `QIANFAN_CONSOLE_COOKIE`, closes the window and refreshes the quota display.

The login attempt can be cancelled; it also stops automatically after 3 minutes or when the login window is closed. A collapsed **高级：手动粘贴 Cookie / Advanced** section keeps the official console link, Cookie paste, save and clear as a fallback.

Baidu's login page cannot be embedded in DSH: it sets `frame-ancestors 'self' console.bce.baidu.com …` and `X-Frame-Options`, and its login cookie is HttpOnly. That is why the one-click flow uses a separate dedicated browser window instead of an iframe.

### Official subscription sign-in (OAuth)

At the bottom of the Third-party subscriptions page there is an **Official subscription sign-in (OAuth)** card. It drives the Host's `ctx.authorization` service using the OAuth flows DSH's pi-ai adapter already registers, so the provider's own flow writes the credential record. This plugin only relays prompts, notices and state; it never receives or displays the token.

- **Available providers**: GitHub Copilot, OpenAI Codex (ChatGPT Plus/Pro), Claude (Anthropic) and Google AI Ultra. A provider is shown as unavailable when the running DSH does not register its flow.
- **GitHub Copilot**: choose **Sign in with GitHub**. The first prompt asks for a GitHub Enterprise URL/domain; leave it blank for a personal `github.com` account and choose **Continue**. The card then shows the device code and an **Open sign-in page** link (`https://github.com/login/device`). Enter the code there and authorize; the card updates to signed in automatically. The record written is `llm-pi-ai/github-copilot`.
- For the other providers the card renders whichever prompt (text, secret or select), link or code their official flow emits. Only one sign-in runs at a time; **Cancel sign-in** aborts the attempt.
- Signing in does not select a model. After a successful sign-in open **Settings → Models → Add model provider**, choose the same provider, leave the API key blank (native OAuth authentication), save, and then pick one of its models in the model selector. A subscription without entitlement to a particular model fails when that model is requested.
- The attempt lives in the Host process: refreshing the browser page resumes showing it, but restarting DSH discards it and the sign-in has to be started again.

## Data sources

### MiniMax

The Host resolves `MINIMAX_CN_API_KEY` from the DSH credential service (the same credential the MiniMax CN model provider uses) and calls `https://api.minimax.cn/backend/account/token_plan/remains_percent`. The key never leaves the Host.

### Baidu Qianfan

Qianfan's standard `/v2` API key cannot read subscription quota; the quota is only available from the logged-in console. The Host resolves `QIANFAN_CONSOLE_COOKIE` from the DSH credential service and calls `https://console.bce.baidu.com/api/qianfan/charge/tokenPlanPersonal/resource` with that cookie. Only the normalized numbers are returned to the browser. The console cookie is sent only to `console.bce.baidu.com`.

The console cookie usually expires after about 30 minutes. When it is missing or expired, the Qianfan tab says so; model calls are unaffected. Token Plan personal also requires its dedicated plan API key, which is different from a standard Qianfan `/v2` API key.

### GitHub Copilot

The Host reads the `llm-pi-ai/github-copilot` credential record written by the official OAuth sign-in card, takes its GitHub OAuth token and calls `https://api.github.com/copilot_internal/user` (for a GitHub Enterprise record, `https://api.<enterprise>/copilot_internal/user`). Only the Copilot plan, quota snapshots and reset date are returned to the browser; the GitHub token is never returned or logged.

The quota card shows the plan from `access_type_sku` and each usable snapshot:

- **Copilot Free** — chat and completions allowances (for example chat 200 and completions 2,000 on the current Free plan). The zero-entitlement premium snapshot is hidden.
- **Paid plans (Pro / Pro+ / Max / Business / Enterprise)** — the `premium_interactions` snapshot carries the monthly AI Credits allowance, credits used and remaining; chat/completions may be unlimited and are shown as such.
- The reset date comes from `quota_reset_date_utc` (monthly, on the 1st at 00:00 UTC).

This is an internal GitHub API, not a documented public billing API; the fields or URL can change. The card shows a clear "not signed in" or "authorization expired" state instead of failing silently.

## Error and loading states

The widget shows loading, missing credential, expired cookie, no plan, Copilot not signed in / authorization expired, stale-data and network-error states. A failed refresh keeps the last successful reading marked as stale. Errors are localized in Chinese and English.

## Privacy and limitations

- No conversation content is sent; only quota endpoint requests are made.
- The MiniMax API key, the Qianfan Token Plan API key and the Qianfan console cookie stay on the Host and are never returned to the browser.
- OAuth tokens obtained through the sign-in card are written by the provider flow into the local DSH credential store; they never pass through this plugin's routes or browser UI.
- The Copilot quota reader uses the stored GitHub OAuth token only inside the Host request to GitHub's usage endpoint; it is never included in the browser response. The response strips `login`, tokens and the raw account object, keeping only the plan name and quota numbers.
- Standard pay-as-you-go Qianfan accounts do not expose a subscription quota window; this widget only reads Token Plan (personal) quota.
- The Qianfan quota reader relies on the same console endpoint used by the Qianfan console page; if Baidu changes that endpoint the Qianfan tab may stop working until updated.
- Third-party OAuth for subscription models (for example GitHub Copilot from a non-GitHub client) is not an officially supported generic subscription surface; availability, model access and limits depend on the provider and the account's plan.

## Configuration

The bundle's `cordis.patch.yml` row accepts these optional `config` fields:

| Field | Default | Meaning |
|---|---|---|
| `endpoint` | MiniMax `remains_percent` URL | MiniMax quota endpoint |
| `credentialRef` | `MINIMAX_CN_API_KEY` | MiniMax credential reference |
| `qianfanEndpoint` | console `tokenPlanPersonal/resource` URL | Qianfan quota endpoint |
| `qianfanCredentialRef` | `QIANFAN_CONSOLE_COOKIE` | Qianfan console cookie reference |
| `qianfanApiKeyCredentialRef` | `QIANFAN_TOKEN_PLAN_API_KEY` | Qianfan Token Plan dedicated API key reference |
| `qianfanModelsEndpoint` | Token Plan personal `models` URL | Endpoint used to verify the Qianfan API key |
| `copilotUsageEndpoint` | `https://api.github.com/copilot_internal/user` (or `api.<enterprise>` for a GitHub Enterprise OAuth record) | Endpoint used to read GitHub Copilot plan quota |
| `browserPath` | auto-detect Chrome, then Edge (Windows paths) | Browser used for the one-click login window |
| `browserProfileDir` | `~/.dsh/cache/minimax-quota-browser` | Dedicated browser profile directory for the login window |

## Uninstall

Disable or uninstall the bundle in **Plugins**. Uninstalling does not remove credentials from `~/.dsh/.credentials.yaml` and does not change the model provider configuration.
