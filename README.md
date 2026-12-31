# MiniMax / Qianfan / GitHub Copilot quota

A local DSH bundle that shows subscription quota in the composer dock, beside the shell's own session statistics. It supports three providers in one widget:

- **MiniMax M Plan** — the 5-hour window and the weekly window.
- **Baidu Qianfan Token Plan (personal)** — credits or tokens used, remaining, plan status, expiry and next reset.
- **GitHub Copilot** — the account's Copilot plan, chat and completions quota, premium interactions / AI Credits and the monthly reset date.

The **第三方订阅 / Third-party subscriptions** page has **MiniMax / 千帆** tabs. Both include a checkbox list controlling exactly which models appear in the DSH composer model selector.

## Switching and model following

- The readout follows the model selected in the current session: `minimax-cn` shows MiniMax, `qianfan` shows Qianfan, and `github-copilot` shows GitHub Copilot. When another provider is selected, the last view stays visible.
- Open the panel and use the **MiniMax / 千帆 / Copilot** tabs to switch manually at any time.
- The readout refreshes automatically every 60 seconds while the page is visible and immediately when the page becomes visible again.

## Sidebar: third-party subscriptions

In the left sidebar navigation there is a **第三方订阅 / Third-party subscriptions** entry that opens a page with **MiniMax / 千帆** tabs. Each subscription tab has its own key field and save/clear/verify flow; keys are stored only in the local DSH credential store and never returned to the browser.

### Model catalog caching

- Opening the page reads model catalogs from local files and the plugin's saved state. A normal warm open does not call the live DSH model catalog service or any upstream models endpoint.
- The first open on a new installation, an empty or unreadable cache, a previous refresh error, or **刷新列表 / Refresh list** triggers a catalog refresh. Manual refresh always tries the live catalog.
- If a refresh fails while a previous catalog exists, the checkbox list stays usable with the cached models and the error is shown. The failed state is saved, so the next open retries automatically; after a successful recovery, later opens return to cache-only reads.
- Saving still verifies against the live DSH catalog before reporting success. A failed save rolls back both the provider configuration and the saved choices.
- Quota reads are separate from model catalog caching and keep their existing refresh behavior.

### MiniMax tab

- Shows whether `MINIMAX_CN_API_KEY` is configured (masked preview only) and the current 5-hour / weekly quota.
- Accepts a MiniMax subscription key (`sk-cp-...`). **保存并验证 / Save and verify** stores it as `MINIMAX_CN_API_KEY`, calls the MiniMax quota endpoint to verify it, and refreshes the quota display and the composer readout.
- Keys with other prefixes are refused for this subscription field; pay-as-you-go handling belongs in the model settings.
- **对话框显示的 MiniMax 模型 / MiniMax models in the message box** reads the full discovered chat catalog from the installed `dsh-minimax-api` plugin's `~/.dsh/plugins/dsh-minimax-api/models.json`, not just the currently selected subset. **保存并应用 / Save and apply** writes the ticked IDs to the `minimax-api` entry's `modelOverrides` whitelist and polls the live `llm.listModels('minimax-api')` catalog until it contains exactly the selected set. Unchecked chat models remain available for re-selection; the plugin caches their original override metadata in `~/.dsh/plugins/minimax-quota/minimax-model-visibility.json`. A model that had no prior override is restored with its discovered ID and the MiniMax plugin's built-in classification defaults. If the live refresh fails or reports a different set, the previous provider list is restored and the tab shows an error. **全选 → 保存并应用** enables all 11 discovered chat models.
- The checkbox section follows the cache rules above. **刷新列表 / Refresh list** forces a live catalog read (`?refresh=1`); the regular page open uses the saved catalog unless a refresh failure is recorded.

### Qianfan tab

- Shows whether the Token Plan dedicated API key (`QIANFAN_TOKEN_PLAN_API_KEY`) and the console Cookie (`QIANFAN_CONSOLE_COOKIE`) are configured.
- Accepts the Token Plan dedicated API key (`bce-v3/ALTAKSP-...`). **保存并验证 / Save and verify** stores it as `QIANFAN_TOKEN_PLAN_API_KEY` and verifies it against the Token Plan models endpoint.
- **对话框显示的千帆模型 / Qianfan models in the message box** lists the installed DSH `llm-pi-ai` `qianfan` catalog with checkboxes. **保存并应用 / Save and apply** writes only the ticked model entries to that provider's `models` list, preserving their original metadata, and verifies the live model catalog before reporting success. Unchecked models stay in the checkbox list for re-selection. The full catalog, saved subset and each model entry's original metadata (name, context window, output limit, input modalities, reasoning efforts and compatibility fields) are cached in `~/.dsh/plugins/minimax-quota/qianfan-model-visibility.json`. **还原 / Reset** returns the checkboxes to the last saved set; **全选 → 保存并应用** restores all 12 models with their rich metadata. The separate `qianfan-aux` helper provider is not changed.
- The checkbox section follows the cache rules above. **刷新列表 / Refresh list** forces a live catalog read (`?refresh=1`); the regular page open uses the saved catalog unless a refresh failure is recorded.
- Quota reads need the console Cookie. The **一键登录并读取额度 / One-click sign in and read quota** button:
  1. launches a dedicated Chrome or Edge window (its own profile directory under `~/.dsh/cache/minimax-quota-browser`) at the official Baidu Cloud console page;
  2. you sign in to your Baidu account in that window; the plugin never sees your password, and QR codes/passwords/verification stay on Baidu's page;
  3. the Host reads the console cookies through the browser's temporary loopback-only DevTools endpoint, verifies them against the Qianfan quota endpoint, saves them as `QIANFAN_CONSOLE_COOKIE`, closes the window and refreshes the quota display.

The login attempt can be cancelled; it also stops automatically after 3 minutes or when the login window is closed. A collapsed **高级：手动粘贴 Cookie / Advanced** section keeps the official console link, Cookie paste, save and clear as a fallback.

Baidu's login page cannot be embedded in DSH: it sets `frame-ancestors 'self' console.bce.baidu.com …` and `X-Frame-Options`, and its login cookie is HttpOnly. That is why the one-click flow uses a separate dedicated browser window instead of an iframe.

### Antigravity allowed DSH models

At the bottom of the Third-party subscriptions page there is an **反重力可用的 DSH 模型 / DSH models Antigravity may use** card. It lists every non-`antigravity-*` model from the installed DSH LLM providers (`llm.listProviders()` + `llm.listModels(provider)`, cached for 10 minutes in `~/.dsh/plugins/minimax-quota/antigravity-models-catalog.json`). Tick the models the Antigravity Commander adapter may use as DSH executor models and click **保存并应用 / Save and apply**.

- The selection is stored in `~/.dsh/plugins/minimax-quota/antigravity-models.json` as `{ selected: [{ provider, model }] }` in tick order.
- Ticking nothing and saving removes the restriction: the adapter keeps the configured `executorProvider` / `executorModel` (`minimax-api / DeepSeek-Flash`).
- When the configured executor is among the ticked models it is kept; otherwise the first ticked model is used.
- Saving never switches the current session or default model. The Commander adapter reads the file on every forwarded turn, so a save applies to the next Antigravity Commander turn.
- Saving validates every ticked key against the live DSH model catalog (with one forced refresh fallback) and refuses unknown keys with `UNKNOWN_MODELS`.

## Data sources

### MiniMax

The Host resolves `MINIMAX_CN_API_KEY` from the DSH credential service (the same credential the MiniMax CN model provider uses) and calls `https://api.minimax.cn/backend/account/token_plan/remains_percent`. The key never leaves the Host.

### Baidu Qianfan

Qianfan's standard `/v2` API key cannot read subscription quota; the quota is only available from the logged-in console. The Host resolves `QIANFAN_CONSOLE_COOKIE` from the DSH credential service and calls `https://console.bce.baidu.com/api/qianfan/charge/tokenPlanPersonal/resource` with that cookie. Only the normalized numbers are returned to the browser. The console cookie is sent only to `console.bce.baidu.com`.

The console cookie usually expires after about 30 minutes. When it is missing or expired, the Qianfan tab says so; model calls are unaffected. Token Plan personal also requires its dedicated plan API key, which is different from a standard Qianfan `/v2` API key.

### GitHub Copilot

The Host reads the `llm-pi-ai/github-copilot` credential record already stored in the DSH credential store, takes its GitHub OAuth token and calls `https://api.github.com/copilot_internal/user` (for a GitHub Enterprise record, `https://api.<enterprise>/copilot_internal/user`). Only the Copilot plan, quota snapshots and reset date are returned to the browser; the GitHub token is never returned or logged.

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
- The plugin no longer offers any OAuth sign-in UI or routes; sign-in is handled by DSH itself.
- The Copilot quota reader uses the stored GitHub OAuth token only inside the Host request to GitHub's usage endpoint; it is never included in the browser response. The response strips `login`, tokens and the raw account object, keeping only the plan name and quota numbers.
- Standard pay-as-you-go Qianfan accounts do not expose a subscription quota window; this widget only reads Token Plan (personal) quota.
- The Qianfan quota reader relies on the same console endpoint used by the Qianfan console page; if Baidu changes that endpoint the Qianfan tab may stop working until updated.
- Saving a Qianfan subset changes only that provider's `models` list in the DSH profile. Saving a MiniMax subset changes only the `minimax-api` entry's `modelOverrides` whitelist. Other providers, credentials and the current session/default model are not changed. **全选 → 保存并应用** restores all models available to the installed catalog. Uninstalling the plugin leaves the saved provider model lists in place.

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
