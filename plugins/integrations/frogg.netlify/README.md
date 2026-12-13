# Netlify for Frogg

Draft-preview and production deploys from a workspace, builds, deploy status and failed-deploy
alerts. Plugin API v2, daemon scope. Talks to the Netlify API directly: no Netlify CLI, no
`process.spawn`.

| Feature | How |
|---|---|
| Draft preview | Session action **Deploy draft preview to Netlify** (Default site, Publish directory), or agent tool `deploy`; returns the unique preview URL. Always a draft from the session action |
| Stable preview URL | `deploy {alias: "my-feature"}` → `my-feature--<site>.netlify.app` |
| Production deploy | `deploy {production: true}`; needs **Let agents deploy to production** as well |
| Upload | File-digest deploy: SHA-1 of every file is sent, only files Netlify doesn't already have are uploaded (6 in parallel, retried on 5xx/429). Dotfiles/dot-dirs (except `.well-known`), `node_modules` and symlinks are skipped; paths can't leave the workspace |
| Builds | `trigger_build {site, clearCache}` for sites with a linked repo (gated like deploys) |
| Status | `sites`, `deploys {site, limit}`, `deploy_status {id}` (state, error message, summary messages, URLs) |
| Env vars | `env_list {site}`: keys, scopes, contexts, secret flag. Values are never returned |
| Panel + alerts | **Netlify** panel lists recent deploys of watched sites and deploys run from Frogg. Every *Check deploys every* minutes a newly failed deploy raises a toast, a panel entry and a badge (once per deploy) |

## Set up

1. Create a **personal access token**: app.netlify.com → User settings → Applications →
   **Personal access tokens** → New access token. Set an expiry.
2. Plugins → Netlify → **Settings**: paste it as *Personal access token*; set *Default site*
   (name, `*.netlify.app` domain, custom domain or site id) and *Publish directory*.
3. Run **Netlify: check access token**.

### Credential and scopes

Netlify personal access tokens **have no scopes**: a token acts with the full permissions of the
user who creates it, on every team that user belongs to. To keep it least-privilege:

- Create the token from a dedicated Netlify user that is a member of only the team(s) Frogg should
  touch, with the lowest role that works: **Developer** (deploy, build, read env var names) — not
  Owner. Reader/viewer roles are enough if agent deploys stay off.
- Give it an expiry and rotate it.
- Leave **Let agents deploy** off unless you want agents uploading drafts or starting builds;
  **Let agents deploy to production** is a separate switch.

API calls used: `GET /user`, `GET /sites`, `GET /sites/{id}/deploys`, `GET /deploys/{id}`,
`POST /sites/{id}/deploys`, `PUT /deploys/{id}/files/*`, `POST /sites/{id}/builds`,
`GET /accounts/{account}/env?site_id=`.

## Capabilities

`network` (Netlify API), `filesystem.workspace` (read the publish directory), `settings.store`,
`ui.contribute`, `rpc` (commands, panel, agent tools), `agent.read` and `workspaces.read` (find
the calling agent's workspace). No `process.spawn`, no `agent.write`/`agent.manage`.

## Not yet

- Netlify Functions and Edge Functions in deploys (static files only; use `trigger_build` for
  repo-linked sites that have functions).
- Build logs (Netlify has no public REST endpoint); `deploy_status` returns the error message
  and summary instead.
- Outgoing-webhook alerts: needs an inbound endpoint; deploys are polled instead.
- Site creation and env var writes.

## Develop

```bash
npm test          # node --test, no network
npm run typecheck
npm run build     # dist/daemon.js
```
