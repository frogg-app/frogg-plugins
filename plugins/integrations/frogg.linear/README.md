# Linear for Frogg

Linear issues for developer agents. Plugin API v2, daemon scope.

| Feature | How |
|---|---|
| Issue behind the branch | Agent tool `issue_current`, or session action **Show Linear issue for this branch**: finds `ENG-123` in the workspace branch (e.g. `eng-123-fix-login`, Linear's own branch format) and returns title, description, state, labels, project and comments |
| Read issues | `issue_get {id}`; `issue_search {query?, team?, state?, mine?, limit?}` (open issues unless `state` is given); `teams_list` (team keys and workflow states) |
| Comment | `issue_comment {id, body}` (on by default; **Let agents comment**) |
| Create issues | `issue_create {title, description?, team?, priority?, assignToMe?}` (off until **Let agents create issues**) |
| Update issues | `issue_update {id, state?, title?, description?, priority?, assignToMe?}`; `state` is a state name (`In Review`) or type (`started`) (off until **Let agents update issues**) |
| Panel | **Linear** panel lists your open assigned issues; badge shows the count. Refreshed on a timer (setting) or with **Linear: refresh** |

Agents can only assign issues to the key owner (or unassign); they cannot delete or archive anything.

## Credentials

One **Linear personal API key** (`lin_api_…`), stored as a secret setting and sent as the
`Authorization` header to `https://api.linear.app/graphql`. Actions run as the key's owner.

Create it at Linear → **Settings → Account → Security & access → Personal API keys → New API key**.
Choose the narrowest scopes and, where offered, restrict it to the teams agents should see:

| Feature | Scope |
|---|---|
| Everything read-only (panel, `issue_get`, `issue_current`, `issue_search`, `teams_list`, key check) | **Read** |
| `issue_comment` | **Create comments** |
| `issue_create` | **Create issues** |
| `issue_update` (state, fields, assignment) | **Write** |

Never grant **Admin**. Read + Create comments is enough for the default settings. Workspaces that
disable member API keys need an admin to allow them.

## Set up

1. Create the key as above.
2. Plugins → Linear → **Settings**: paste the key, optionally set **Default team** and turn on the
   agent actions you want. Run **Linear: check API key**.

## Capabilities

`network` (Linear API), `settings.store`, `ui.contribute` (panel, badge, toasts), `rpc` (commands,
panel, agent tools), `agent.read` and `workspaces.read` (the calling agent's workspace branch). No
`process.spawn`, no filesystem access, no `agent.write`.

## Not yet

- Webhooks (live updates): need an inbound endpoint; the panel polls instead.
- OAuth app install; a personal API key is used.
- Projects, cycles and attachments (e.g. linking PRs as attachments); paste PR URLs in a comment.

## Develop

```bash
npm test          # node --test, no network
npm run typecheck
npm run build     # dist/daemon.js
```
