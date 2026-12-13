# Asana (`frogg.asana`)

Two-way sync between one Frogg project's to-dos and one Asana project, plus agents started from Asana.

## What it does

- **Tasks ↔ to-dos.** Title ↔ name, description ↔ notes, `done` ↔ completed (reopening sets the to-do to `ready`). Three-way merge against the last synced values; if both sides changed a field, Asana wins. New items on either side get a counterpart; an unlinked pair with the same title is linked instead of duplicated.
- **Comments.** Asana comments become to-do notes (`Asana <name>: …`); to-do progress notes become Asana comments prefixed `[Frogg]`. Existing history is not replayed on first link.
- **Start an agent.** A comment starting `@frogg <instructions>` starts an agent in the Frogg project's first workspace, labelled `asanaTask=<gid>`. When it finishes (or errors) its final message is posted back as a task comment. Needs remote control turned on for the plugin, and the commenter must be the token's owner or listed in *allowed users*.
- **Agent tool `asana_task`.** Reads a task (and its last 20 comments) from the synced project only.
- Commands: *Asana: sync now*, *Asana: forget task links*. Panel: status, recent notices.

Sync runs on the poll interval, a few seconds after any to-do change, and on demand.

## Setup

1. Asana → My settings → Apps → Developer apps → **Create new token**. Paste it into *Personal access token* (stored as a secret setting).
2. *Asana project*: the project gid or URL.
3. *Frogg project*: the Frogg project name or id.
4. To start agents from comments: enable remote control for this plugin.

## Capabilities

`network`, `settings.store`, `rpc` (commands, panel, agent tool), `ui.contribute` (notifications and panel refresh), `agent.read` (final message on finish), `agent.manage` (start agents; inert without remote control), `workspaces.read` (resolve project/workspace), `todos.read`, `todos.write`. No `agent.write`, `agent.permissions`, filesystem or process access.

## Limits

- One Asana project ↔ one Frogg project per host.
- Polling, not webhooks (a daemon behind NAT can't receive Asana webhooks).
- Assignee, due date, sections, priority and custom fields are not synced. Attachments are not synced.
- A deleted Asana task unlinks its to-do; the to-do is kept.

## Development

```bash
npm test          # node --test
npm run typecheck
npm run build
```
