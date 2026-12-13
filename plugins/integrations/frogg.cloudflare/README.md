# Cloudflare for Frogg

Tunnels, Pages/Workers deploys, DNS and analytics alerts. Plugin API v2, daemon scope.

| Feature | How |
|---|---|
| Share a dev server | Session action **Share dev server via Cloudflare Tunnel** (port from settings), or agent tool `tunnel_open {port}` |
| Share workspace files | Session action **Share workspace files**, or `tunnel_open {path}`: a read-only static server on 127.0.0.1 (no dotfiles, no `..`) behind the tunnel |
| Quick tunnels | `cloudflared tunnel --url`; random `*.trycloudflare.com` URL, no account needed |
| Named tunnels | Created through the API with a remote ingress rule and a proxied CNAME `<label>.<Tunnel domain>`; tunnel and record are deleted when it closes |
| Deploys | `wrangler pages deploy <dir> --project-name …` or `wrangler deploy`, run in the workspace; URL parsed from output; session action **Deploy to Cloudflare** or agent tool `deploy` (off until **Let agents deploy**) |
| Deploy status | Agent tool `deployments`: latest Pages deployments per project and Worker scripts; panel shows deploys run from Frogg |
| DNS | `dns_list` (zones, or records of a zone); `dns_write` create/update/delete (off until **Let agents change DNS**) |
| Analytics | `analytics` and the panel: requests, 4xx/5xx share, bandwidth, threats per zone, Worker invocations/errors (GraphQL Analytics API) |
| Alerts | Every *Check analytics every* minutes, a zone or Worker whose last-hour 5xx share exceeds the threshold raises a Frogg toast and a panel entry (once per hour per target) |

Tunnels are listed in the **Cloudflare** panel with their URLs, and a badge shows how many are open.
All tunnels close when the plugin is disabled.

## Set up

1. Install `cloudflared` on the daemon host (or set **cloudflared path**). Deploys need Node; the
   default wrangler command is `npx --yes wrangler@4`.
2. Create an API token at dash.cloudflare.com → My Profile → API Tokens → **Create Custom Token**,
   granting only what you'll use:

   | Feature | Permission |
   |---|---|
   | Token check, zone lookup | Zone → Zone → Read |
   | DNS list / write | Zone → DNS → Read / Edit |
   | Analytics | Zone → Analytics → Read; Account → Account Analytics → Read (Workers) |
   | Named tunnels | Account → Cloudflare Tunnel → Edit; Zone → DNS → Edit on the tunnel domain's zone |
   | Pages deploys / status | Account → Cloudflare Pages → Edit |
   | Workers deploys / status | Account → Workers Scripts → Edit |
   | Account auto-detect | Account → Account Settings → Read (or set **Account ID**) |

   Quick tunnels need no token permission at all.
3. Plugins → Cloudflare → **Settings**: paste the token; set Account ID, tunnel type/domain,
   Pages project as needed. Run **Cloudflare: check API token**.

## Capabilities

`network` (Cloudflare API), `process.spawn` (cloudflared, wrangler), `filesystem.workspace`
(file previews, Pages output dir), `settings.store`, `ui.contribute`, `rpc` (commands, panel,
agent tools), `agent.read` and `workspaces.read` (find the calling agent's workspace). No
`agent.write`/`agent.manage`: nothing outside Frogg can drive agents through this plugin.

## Not yet

- Cloudflare Notifications (webhook) alerts: needs an inbound endpoint; alerts are polled instead.
- Picking the dev server port per session in the UI; the session action uses the settings port
  (agents pass any port).
- Pages project creation; create the project once in the dashboard or with wrangler.

## Develop

```bash
npm test          # node --test, no network
npm run typecheck
npm run build     # dist/daemon.js
```
