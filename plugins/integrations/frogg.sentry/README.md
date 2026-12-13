# Sentry

Sentry for Frogg. Unresolved issues in a panel, a notification when a new issue appears, and agent tools for triaging and fixing errors from a workspace. Works with sentry.io (US and EU) and self-hosted Sentry.

## Credentials

One **auth token**, stored as a secret setting.

| Token type | Where |
|---|---|
| Personal token (recommended) | Sentry → Settings → Account → **Personal Tokens** → Create New Token |
| Internal integration token | Settings → Developer Settings → Custom Integrations → New Internal Integration |

Organization auth tokens (`org:ci`) **won't work**: they can't read issues.

### Scopes

| Scope | Needed for |
|---|---|
| `org:read` | Checking the token, reading the organization |
| `project:read` | Listing projects, resolving slugs, releases |
| `event:read` | Listing issues, reading events and stack traces |
| `event:write` | Only if **Let agents resolve and assign issues** is on |

Internal integrations: Organization *Read*, Project *Read*, Issue & Event *Read* (or *Read & Write* for issue changes).

Nothing else is needed. The plugin never deletes issues, never touches project, team, member or alert settings, and never creates releases.

## Settings

| Setting | Notes |
|---|---|
| Auth token | Secret, required |
| Organization slug | Required. `<slug>.sentry.io` or `/organizations/<slug>/` |
| Sentry URL | Default `https://sentry.io`; `https://de.sentry.io` for EU; your host for self-hosted. https only (http allowed for localhost) |
| Projects | Comma-separated slugs for the panel, alerts and default searches; empty = all visible |
| Environment | Default environment filter, e.g. `production` |
| Let agents resolve and assign issues | Off by default |
| Alert on issues matching | Sentry search; default `is:unresolved firstSeen:-24h` |
| Check for new issues every | Never / 5 / 15 / 60 minutes |

## Agent tools

| Tool | Does |
|---|---|
| `projects` | Projects in the organization |
| `issues` | Search issues (Sentry search syntax, project, environment, period, sort, limit) |
| `issue` | Issue plus its latest event: exceptions, innermost in-app frames with source context, tags, request, last 10 breadcrumbs |
| `issue_update` | Resolve, resolve in next release, unresolve, ignore, assign/unassign. Gated by the setting above |
| `releases` | Recent releases with new-issue counts |

## Commands and panel

- **Sentry: check auth token** — verifies the token and lists reachable projects.
- **Sentry: refresh** — reloads issues and checks for new ones.
- **Sentry** panel — top unresolved issues and recent new-issue alerts. The badge shows the unresolved count.

Plugin capabilities: `network`, `settings.store`, `ui.contribute`, `rpc`. No filesystem, process or agent access.

## Development

```sh
npm run typecheck
npm test
npm run build
```
