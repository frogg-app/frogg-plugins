# Zapier (`frogg.zapier`)

Connects Frogg agents to your Zaps through **Webhooks by Zapier** catch hooks.

- **Agent events**: when an agent finishes, errors or asks for permission, POST a flat JSON event to your event hook (route it to Slack, email, Jira, a sheet…).
- **Session summary**: session action *Send session summary to Zapier*.
- **Agent-triggered Zaps**: the `webhook_trigger` tool posts a JSON payload to an allowed hook (e.g. "open a ticket", "post release notes"). Off by default.
- **Zap list** (optional): the `zaps` tool and panel show your Zaps and whether they are on.

## Credentials

| Setting | What it is | Needed for |
| --- | --- | --- |
| **Catch hooks** (secret, required) | `name=https://hooks.zapier.com/hooks/catch/<account>/<hook>/` per line. Create a Zap → trigger **Webhooks by Zapier → Catch Hook** → copy the URL. | Everything |
| **Workflow API token** (secret, optional) | Zapier Workflow API OAuth access token with **only the `zap` scope** (read Zaps). | `zaps` tool, panel Zap list |

The catch hook URL is the credential: anyone holding it can start that Zap. It is stored as a secret, never shown to agents (`webhook_list` returns names only) and never included in error messages. Only `https://hooks.zapier.com/hooks/catch/…` URLs are accepted, so the plugin cannot be pointed at another host. No Zapier account password or full-access key is used; the plugin never creates, edits or turns Zaps on/off.

## Settings

| Setting | Default | Notes |
| --- | --- | --- |
| Event hook | empty | Hook name for agent events and session summaries. Empty: nothing is sent. |
| Send agent events for | finished, errors | Or errors only, or add permission requests, or none. |
| Include the agent's last message | off | Off: only title, status, provider, model, branch and diff size leave the host. On: also the last assistant message (truncated to 4,000 chars). |
| Let agents trigger Zaps | off | Master switch for `webhook_trigger`. |
| Hooks agents may trigger | empty | Comma-separated names, or `*`. Empty means none even with the switch on. |

## Event payload

```json
{ "event": "agent.finished", "at": "…", "host": "devbox", "agent_id": "…", "agent_title": "Fix login",
  "agent_status": "idle", "provider": "claude", "model": "…", "branch": "fix/login",
  "additions": 42, "deletions": 7, "message": "…only when enabled…" }
```

`event` is one of `agent.finished`, `agent.error`, `agent.permission`, `session.summary`, `test`.

## Agent tools

| Tool | Does |
| --- | --- |
| `webhook_list` | Hook names the agent may trigger. |
| `webhook_trigger` | `{ hook, payload }` → POST payload (JSON object, ≤ 64 KB) to the hook. |
| `zaps` | Lists Zaps (needs the Workflow API token). |

## Capabilities

`network` (Zapier only), `settings.store`, `ui.contribute`, `rpc`, `agent.read` (events, diff size, last message). No filesystem, process or agent-write access.

## Development

```
npm run typecheck -w frogg.zapier
npm test -w frogg.zapier
npm run build -w frogg.zapier
```
