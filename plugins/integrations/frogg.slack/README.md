# Slack for Frogg

Agent status in a Slack channel, and allowlisted Slack read/post tools for agents. Plugin API v2, daemon scope.

| Feature | How |
|---|---|
| Status notifications | When an agent finishes, fails or asks for permission, a message goes to **Notification channel** with title, branch, PR link and the first lines of its last reply. **Notify when an agent** picks all / problems only / never; skipped while a Frogg app is in active use unless **Notify while I'm using Frogg** is on |
| Post summary | Session action **Post summary to Slack**: title, branch, diff stat, PR and the agent's last reply to the notification channel |
| Agent read | `slack_channels`, `slack_read {channel, thread_ts?, limit?}`: history or one thread, only in **Channels agents may use** |
| Agent post | `slack_post {channel, text, thread_ts?}`, `slack_react {channel, ts, emoji}`: off until **Let agents post**; same allowlist |
| Panel | **Slack** panel: connection, notification target, agent channels, recent posts, last error |

Agent text is escaped (`&`, `<`, `>`), so agents can't `@channel`/`@here`, mention users or forge links; link unfurling is off.
With no channels listed, agents have no Slack access at all.

## Credential

One **Bot User OAuth Token** (`xoxb-…`). User tokens (`xoxp-`) are rejected.

1. api.slack.com/apps → **Create New App** → From scratch → pick the workspace.
2. **OAuth & Permissions** → *Bot Token Scopes*, add only what you use:

   | Feature | Bot scope |
   |---|---|
   | Notifications, Post summary, `slack_post` | `chat:write` |
   | Resolve channel names, `slack_channels` | `channels:read` (+ `groups:read` for private channels) |
   | `slack_read` | `channels:history` (+ `groups:history` for private channels) |
   | `slack_react` | `reactions:write` |

   Minimum for notifications only: `chat:write`, plus `channels:read` if you give the channel by name
   instead of id. Nothing else: no `users:*`, `im:*`, `files:*`, `admin` or user-token scopes.
3. **Install to Workspace**, copy the *Bot User OAuth Token*.
4. `/invite @your-app` in the notification channel and every channel agents may use (the bot only
   sees channels it's in for history and posting).
5. Frogg → Plugins → Slack → **Settings**: paste the token, set the notification channel and agent
   channels. Run **Slack: check bot token**, then **Slack: send a test notification**.

## Capabilities

`network` (slack.com Web API), `settings.store`, `ui.contribute`, `rpc` (commands, panel, agent
tools), `agent.read` (status events, last message, diff stat). No `agent.write`/`agent.manage`:
Slack messages can't drive agents through this plugin, and no files or processes are touched.

## Not yet

- Starting or steering agents from Slack (needs Socket Mode / an inbound endpoint and `agent.manage`).
- Permission approve/deny buttons in Slack (interactivity needs an inbound endpoint).
- Search (`search:read` exists only for user tokens; left out to keep a bot-only credential).

## Develop

```bash
npm test          # node --test, no network
npm run typecheck
npm run build     # dist/daemon.js
```
