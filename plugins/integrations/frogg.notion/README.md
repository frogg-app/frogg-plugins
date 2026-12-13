# Notion for Frogg

Agents read your specs, runbooks and task boards in Notion and, when you allow it, write back.
Plugin API v2, daemon scope.

| Feature | How |
|---|---|
| Find docs | Agent tool `search` (title search over everything shared with the integration) |
| Read a page | `read_page`: Markdown body (400 blocks, two nesting levels) plus flattened properties; a database id returns its schema and select/status options |
| Task boards | `query_database` with Notion filter/sort syntax; defaults to the **Tasks database** setting |
| Write pages | `create_page` (child page or database row, Markdown body), `append_to_page`: off until **Let agents edit Notion** |
| Update tasks | `update_properties` on a database row (title, text, number, select, status, multi-select, date, checkbox, url, email, phone): off until **Let agents edit Notion** |
| Comment | `add_comment`: off until **Let agents comment** |
| Session log | Session action **Log session to Notion**: title, provider/model, branch, diff stat, status and last message, as a row in the Tasks database or a page under the default parent |
| Command | **Notion: check integration token** |

**Writable roots** narrows writes and comments to listed pages/databases and their descendants
(checked by walking each target's parents), on top of what you share with the integration.

## Credential

One **internal integration secret** (`ntn_…`, older ones `secret_…`). No OAuth, no user token.

1. notion.so/profile/integrations → **New integration** → type **Internal**, pick the workspace.
2. **Capabilities** — tick only what you use:

   | Plugin feature | Notion capability |
   |---|---|
   | search, read_page, query_database, session log lookups | Read content |
   | create_page, session log | Insert content |
   | append_to_page, update_properties | Update content (append also needs Insert content) |
   | add_comment | Insert comments (Read comments not needed) |
   | — | User information: **No user information** |

   Read-only use needs just **Read content**.
3. Copy the **Internal Integration Secret** into Plugins → Notion → **Settings → Integration token**.
4. Share pages with it: on each top-level page or database, **⋯ → Connections → add the integration**.
   It sees only those pages and their children.
5. Optionally set **Default parent page**, **Tasks database** and **Writable roots** (ids or URLs),
   then run **Notion: check integration token**.

## Capabilities

`network` (api.notion.com), `settings.store`, `ui.contribute` (command, session action, toasts),
`rpc` (agent tools), `agent.read` (session log reads the agent's title, branch, diff stat and last
message). No `agent.write`, `process.spawn` or filesystem access.

## Not yet

- Rich text formatting (bold, links, mentions) is flattened to plain text both ways.
- People, relation, files properties are read-only.
- Notion API version `2022-06-28`; databases with multiple data sources are not supported yet.

## Develop

```bash
npm test          # node --test, no network
npm run typecheck
npm run build     # dist/daemon.js
```
