# Discord (`frogg.discord`)

Lets you start and talk to Frogg agents from a Discord server. It does not mirror Frogg
sessions into Discord: only agents started from Discord get a thread. Daemon plugin, Plugins API v2. The bot only makes outbound connections
(Discord Gateway WebSocket + REST), so a host behind NAT needs no open port or public URL.

## What it does

- **A thread for each agent started from Discord** (`/frogg new`), in one text or forum
  channel. Its first message is a status card (status, provider and model, branch, diff stats,
  usage, PR link), edited in place. Agents started anywhere else never appear in Discord.
- **A short finished message** when such an agent finishes or errors: the outcome,
  `+added −removed`, and the answer's first paragraph. Anything longer comes as an
  `answer-<id>.md` attachment. No prompts and no tool-call logs are posted.
- **No pings.** Nothing mentions anyone: a reply in a thread already notifies the people in it.
- **Approve / Deny / Always buttons** on permission requests, showing how long ago each was
  asked. Always only appears when the provider offers a standing rule. Requests answered in
  Frogg first get closed in Discord.
- **`/frogg` commands:**

  | Command | Does | Needs remote control |
  |---|---|---|
  | `/frogg status` | Running, waiting, errored and idle counts | No |
  | `/frogg agents` | Agents with links to their threads | No |
  | `/frogg new workspace prompt [provider] [model] [title]` | Starts an agent and opens its thread | Yes |
  | `/frogg stop [agent]` | Cancels the current turn | Yes |
  | `/frogg reply text [agent] [attachment]` | Sends a message (and an image or file) to the agent | Yes |
  | `/frogg todo add title [description] [project] [priority]` | Adds a project to-do | Yes |

  `agent` and `project` default to the thread you run the command in. Agents started with
  `/frogg new` are labelled `discord.origin=discord` (and `discord.user=<id>`), which is how
  **Open a thread for: Only agents started from Discord** finds them. `workspace`, `provider`,
  `agent` and `project` autocomplete.
- **Plain replies in threads** (optional): with **Read thread messages** on, anything an
  allowlisted user types in an agent's thread goes to that agent (images and files included).
  ✅ means it was delivered and 🔒 means remote control is off. Messages posted while the bot was
  offline (last 24 hours, up to 50 per thread) are forwarded when it reconnects, oldest first.
- **Bot status** shows how many agents are running or waiting.
- **Channel history for agents** (read-only): agents on the host see Discord in Frogg's
  `list_connectors` and call its tools through `call_connector_tool`, so they never handle the
  bot token. `list_channels` returns the configured server, channels and active threads (with
  each thread's agent); `read_channel_history` returns up to 100 messages, oldest first, from the
  agents channel, an extra command channel or a thread under one, paged with `before`/`after`.
  Other channels and servers are refused. Turn **Let agents read these channels** off to stop
  it. Message text from other users needs the Message Content intent. Needs a host with the
  `agent.tools` plugin host feature.

## Security model

A Discord account that can message an agent can make it run code on your host. So:

1. **Bound to one server and channel.** The plugin only answers in the configured server, in
   the agents channel, its threads, and any **Extra command channel IDs**.
2. **User allowlist.** Only users listed in **Allowed Discord user IDs** can run commands, use
   autocomplete, press buttons or have their thread messages forwarded. An empty list means
   nobody. Server roles and permissions are not trusted.
3. **Read-only until remote control is on.** `agent.manage`, `agent.permissions`,
   `todos.write` and replies to agents are installed switched off, and the host enforces it.
   The host owner enables it with:

   ```bash
   frogg plugins remote-control frogg.discord on
   ```

   Until then, permission requests don't reach Discord and every write command explains that
   remote control is off. The switch applies live: turning it on posts any pending requests
   with buttons, and turning it off removes the buttons from open requests.
4. **Audited.** Every write names the Discord user who caused it (`actor: "discord:<userId>"`)
   in the host's audit log.
5. **No mass pings.** Agent text has `@everyone`, `@here` and role mentions defused. Messages
   only ever ping the users in **Ping on alerts**.

## Setup

### 1. Create the bot

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and create
   a **New Application**.
2. Under **Bot**, click **Reset Token** and copy the token. Leave **Public Bot** off.
3. **Privileged Gateway Intents:** none are needed. Enable **Message Content Intent** only if
   you'll turn on **Read thread messages**. Otherwise login fails with a "disallowed intents"
   error, which the plugin's panel explains.

### 2. Collect IDs

In Discord, go to **User Settings → Advanced** and turn on **Developer Mode**. Then right-click
to **Copy ID** on:

- the server (**Server ID**);
- the channel for Discord conversations (**Agents channel ID**). Use a text channel for plain
  threads or a forum channel for one post per conversation;
- each person allowed to drive Frogg (**Allowed Discord user IDs**, comma-separated).

### 3. Install and configure

Install **Discord** from the plugin catalog (or `frogg plugins link .` in developer mode), then
fill in its settings. The **Discord** panel shows the connection state and, once the token is
in, an invite link scoped to your server.

You can also build the invite link by hand:

```
https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot+applications.commands&permissions=326417632320&guild_id=<SERVER_ID>
```

`326417632320` covers View Channel, Send Messages, Send Messages in Threads, Create Public
Threads, Manage Threads (to archive finished agents), Embed Links, Attach Files, Read Message
History and Add Reactions. The bot never asks for Administrator.

Slash commands are registered to the configured server when the bot connects, so they appear
immediately. Settings changes reconnect the bot automatically. **Discord: reconnect** in the
Command Center forces it.

### Settings

| Key | Type | Default | Meaning |
|---|---|---|---|
| `botToken` | secret | required | Bot token |
| `guildId` | string | required | The one server this host is bound to |
| `channelId` | string | required | Text or forum channel for Discord-started agents' threads |
| `allowedUserIds` | string | required | Comma-separated user IDs allowed to drive Frogg |
| `extraChannelIds` | string | empty | More channels where `/frogg` is accepted |
| `readThreadMessages` | boolean | `false` | Forward plain thread messages (needs Message Content intent) |
| `presence` | boolean | `true` | Show the agent count as the bot's status |
| `threadArchiveMinutes` | select | `1440` | Discord's auto-archive for idle threads (60, 1440, 4320, 10080) |

## Triage listener (optional)

With **Run the triage listener** on, the plugin runs `frogg-discord-listener` (Rust, from
`crates/frogg-discord-listener` in the Frogg repo) beside its own connection. It runs
**Listener command** (default `node scripts/discord/discord.mjs dispatch`) in **Listener command
directory** when an allowlisted user posts in the agents channel (or **Extra listened channel
IDs**), replies in a thread the bot is in, or @mentions the bot. Posts and replies wait
**Listener debounce** seconds for follow-ups; mentions run at once. The plugin passes the token in
the environment, writes the other listener settings to `listener.json` in its data dir, stops the
listener with the Discord connection, and shows its state in the Discord panel. Needs the
`process.spawn` permission and the binary: bundled at `bin/<platform>-<arch>/`, on `PATH`, or at
**Listener path**. Without the Message Content intent it still fires; the command just can't
read message text from the Gateway.

## Rate limits

Status cards are debounced per message: at most one edit every
2–2.5 seconds, and never more than 6–8 seconds behind. Bot status updates are debounced to
10–30 seconds. discord.js queues anything Discord still rate-limits. Threads are never renamed
(Discord allows two renames per thread per 10 minutes), so status lives in the card.

## State

`<dataDir>/state.json` maps agents to their thread and status message, and pending permission
buttons to their requests. After a restart the bot keeps editing the same threads, and forgets
any thread recorded for an agent that wasn't started from Discord. It closes
permission messages that were answered while it was offline and posts any it missed. Deleting
a thread or its status message by hand makes the plugin forget it, and a new thread opens on
the agent's next activity.

## Develop

```bash
npm install                  # from the repo root
npm run typecheck --workspace=frogg.discord
npm test --workspace=frogg.discord     # node --test; pure modules only
npm run build --workspace=frogg.discord  # bundles discord.js into dist/daemon.js
frogg plugins link plugins/integrations/frogg.discord   # developer mode
```

Layout: `src/daemon.ts` (lifecycle, panel), `src/bridge.ts` (Frogg → Discord),
`src/interactions.ts` (Discord → Frogg), and pure `config.ts`, `access.ts`, `format.ts`,
`debounce.ts`, `state.ts` and `commands.ts`.

## Not yet

- **Voice notes.** Discord voice messages are OGG/Opus, but `ctx.speech.transcribe` takes raw
  PCM16. This needs the host to accept encoded audio, or an Opus decoder bundled here.
