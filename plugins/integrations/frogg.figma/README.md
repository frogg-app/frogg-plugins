# Figma (`frogg.figma`)

Agent tools for implementing from Figma designs and reporting back on the file.

## Agent tools

| Tool | Does |
| --- | --- |
| `figma_file` | Page / frame outline of a file (key or figma.com URL) |
| `figma_nodes` | Implementation props of nodes: size, auto-layout, padding, gap, fills, strokes, radii, effects, text + type style, bound styles/variables |
| `figma_export` | PNG/JPG/SVG/PDF render URLs (short-lived; agents `curl` them) |
| `figma_tokens` | Published styles, and local variables with per-mode values |
| `figma_comments` | File comments with their pinned node |
| `figma_comment` | Post a comment, optionally pinned to a node, linking a screenshot/mockup URL |

A URL with `?node-id=1-2` works as the target; the node id is taken from it.

## Setup

Figma → Settings → Security → **Personal access tokens**. Scopes: `file_content:read`, `file_comments:read`, `file_comments:write`, plus `file_variables:read` for variables. Paste into *Personal access token* (secret setting).

Optional: *Files agents may read* restricts tools to listed file keys/URLs; *Let agents post comments* turns `figma_comment` off.

## Capabilities

`network`, `settings.store`, `rpc` (agent tools). Nothing else: no agent, to-do, filesystem or UI access.

## Limits

- Figma's REST API cannot upload images, so screenshots are **linked**, not attached: the agent must pass an http(s) URL it can host (e.g. a PR asset). Local file attachment is not implemented.
- Variables (`figma_tokens`) need a Figma Enterprise plan; without it the tool returns styles and a note.
- Comments post as the token's owner.

## Development

```bash
npm test
npm run typecheck
npm run build
```
