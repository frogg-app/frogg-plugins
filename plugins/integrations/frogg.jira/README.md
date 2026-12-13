# Jira for Frogg

Jira Cloud issues in a Frogg workspace. Plugin API v2, daemon scope. Capabilities: `network`,
`settings.store`, `ui.contribute`, `rpc` — no filesystem, process or agent access.

| Feature | How |
|---|---|
| My issues panel | **Jira** panel: unresolved issues assigned to you (default project only, when set), badge with the count, refreshed on the chosen interval |
| Search | Agent tool `jira_search {jql, limit}` |
| Read an issue | `jira_issue {key, comments}`: description and comments as plain text (ADF flattened), subtasks, links, parent, and the transitions available now |
| My issues (agent) | `jira_my_issues` |
| Comment | `jira_comment {key, body}` — off until **Let agents comment and transition** |
| Transition | `jira_transition {key, to, comment?}`; `to` is a transition name, target status or id — same switch |
| Create | `jira_create_issue {summary, description?, project?, type?, parent?, labels?}` — off until **Let agents create issues** |
| Commands | **Jira: check credentials** (`/myself`), **Jira: refresh** |

Writes are off by default; reads are always allowed for whatever the credential's user can see.

## Credentials

Jira Cloud REST v3 with HTTP basic auth: **Atlassian account email + API token**. The plugin acts
as that user, so use a dedicated bot account with access to only the projects agents should see.

### Scoped API token (recommended)

id.atlassian.com → Security → API tokens → **Create API token with scopes** → app **Jira**:

| Feature | Scope |
|---|---|
| Check credentials, panel, search, read issues | `read:jira-work`, `read:jira-user` |
| Comment, transition, create | `write:jira-work` |

Read-only use needs only the two `read:` scopes. Scoped tokens only work through the API gateway,
so also set **Cloud ID** (the `cloudId` in `https://<site>.atlassian.net/_edge/tenant_info`).

### Classic API token

**Create API token** (no scopes) works with **Cloud ID** left empty; requests go to the site URL.
It carries all of the user's permissions, so prefer a scoped token.

## Settings

| Setting | Notes |
|---|---|
| Site URL | `https://acme.atlassian.net` (https only) |
| Atlassian account email | Owner of the token |
| API token | Secret |
| Cloud ID | Required for scoped tokens |
| Default project key | Filters My issues; default for creation |
| Default issue type | `Task` |
| Let agents comment and transition / create issues | Off by default |
| Refresh My issues every | Never / 5 / 10 / 30 minutes |

Jira Server / Data Center is not supported (it uses PATs and REST v2).

## Develop

```bash
npm run typecheck && npm test && npm run build
```
