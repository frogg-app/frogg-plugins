# Feedback Loop

Publishes the feedback-loop review page (before/after renders, per-item feedback chat, an agent per
thread, Lead chat) from the Frogg daemon, with optional sign-in gating.

## Use

1. Write a page config from `assets/skill/vfl.env.example`.
2. Panel **Feedback Loop: publish a page**: page id, config path, port, tunnel, app name, worker.
3. Settings: turn on **Require sign-in**, list allowed emails, or run
   **Feedback Loop: sign in to add me** and open the link from the **Feedback Loop** panel.

Reviewers sign in with Google, Apple, GitHub or Microsoft through Frogg's broker
(`auth.frogg.app`); nobody registers OAuth clients. Sessions are HttpOnly cookies. While gating is
on, every view and write needs an allowed account, and actions record the reviewer's email
(Confirm stores `decidedBy`). Local tools on the host bypass it.

## Develop

`assets/skill` is a vendored copy of `.claude/skills/feedback-loop` from frogg; refresh with
`scripts/sync-skill.sh <frogg checkout>`. `npm run build && npm test`.
