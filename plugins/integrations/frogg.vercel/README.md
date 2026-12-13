# Vercel for Frogg

Deployments, build logs, env var names, failure alerts and CLI deploys. Plugin API v2, daemon scope.

| Feature | How |
|---|---|
| Projects | Agent tool `projects {search?}`: name, id, framework, production URL |
| Deployments | Agent tool `deployments {project?, state?, target?, branch?, limit?}` and the **Vercel** panel (state, target, branch, URL) |
| Deployment details | `deployment {id}`: id (`dpl_…`) or URL; state, error code/message, aliases, git ref/sha |
| Build logs | `build_logs {id, lines?, errorsOnly?}`: tail of the build output, for debugging a failed build |
| Env var names | `env_list {project?}`: keys, targets and types. Values are never requested or returned |
| Failure alerts | Every *Check deployments every* minutes, a deployment that newly reaches `ERROR` raises a toast and a panel entry (existing failures are not re-alerted on start) |
| Deploys | Session action **Deploy preview to Vercel** (always preview), or agent tool `deploy {path?, production?}`: runs `vercel deploy --yes [--prod] [--scope <team>]` in the workspace; off until **Let agents deploy previews**; production also needs **Let agents deploy to production** |

The panel badge shows `…` while a deployment is building.

## Credential

One **Vercel access token** (setting **Access token**, stored as a secret).

1. vercel.com → Account Settings → **Tokens** → Create.
2. **Scope**: pick the single team the projects live in (or your personal account). Vercel tokens
   have no finer-grained permissions; the scope is what limits them, so don't use a token scoped
   to every team.
3. **Expiration**: set one.
4. Plugins → Vercel → **Settings**: paste the token, set **Team ID or slug** to the same team
   (`team_…` or the slug; empty for a personal account), optionally a **Default project**.
   Run **Vercel: check access token**.

API calls made (all read-only):

| Endpoint | Used by |
|---|---|
| `GET /v2/user` | token check |
| `GET /v9/projects`, `GET /v9/projects/{id}` | `projects`, project name → id |
| `GET /v6/deployments` | `deployments`, panel, alerts |
| `GET /v13/deployments/{id}` | `deployment` |
| `GET /v3/deployments/{id}/events` | `build_logs` |
| `GET /v10/projects/{id}/env?decrypt=false` | `env_list` (values dropped before returning) |

Writes happen only through the Vercel CLI deploy, which uses the same token, passed as
`VERCEL_TOKEN` in the child's environment (not on the command line) and redacted from output.

## Settings

| Setting | Default | |
|---|---|---|
| Access token | — | Required, secret |
| Team ID or slug | personal account | Sent as `teamId`/`slug` on API calls and `--scope` on deploys |
| Default project | all projects | Used by the panel, `deployments` and `env_list` when no project is given |
| Let agents deploy previews | off | |
| Let agents deploy to production | off | Needs the above too |
| Alert on failed deployments | on | |
| Check deployments every | 5 minutes | `Never` turns polling off |
| Vercel CLI command | `npx --yes vercel@latest` | Needs Node on the daemon host. The workspace (or `path`) must be linked (`.vercel/project.json`) or deploys create/link a project from the directory name |

## Capabilities

`network` (api.vercel.com), `process.spawn` (Vercel CLI), `filesystem.workspace` (deploy directory,
kept inside the workspace), `settings.store`, `ui.contribute`, `rpc`, `agent.read` and
`workspaces.read` (resolve the calling agent's workspace directory). No `agent.write`.

## Development

```sh
npm run typecheck && npm test && npm run build
```
