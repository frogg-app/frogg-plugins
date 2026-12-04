// Supervises frogg-discord-listener, the Rust Gateway listener that runs a command (by default the
// triage `discord.mjs dispatch`) when the agents channel gets new posts, joined threads get replies
// or the bot is @mentioned. Off unless `listenerEnabled` is on. The plugin owns its lifetime: it is
// started with the Discord connection, stopped with it, and exits by itself if the host dies
// (`--exit-on-stdin-eof`). The token goes in the environment, never argv or a file we write.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PluginContext } from "@frogg/plugin-api";

const BIN = "frogg-discord-listener";

/** Setting keys passed through to the listener (it parses and validates them itself). */
export const LISTENER_KEYS = [
  "guildId",
  "channelId",
  "allowedUserIds",
  "listenChannelIds",
  "listenerCommand",
  "listenerCwd",
  "listenerDebounceSeconds",
] as const;

export function listenerSettings(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of LISTENER_KEYS) if (raw[k] !== undefined && raw[k] !== "") out[k] = raw[k];
  return out;
}

/** Where to look for the binary, in order: the setting, bundled per platform, then PATH. */
export function binaryCandidates(
  pluginRoot: string,
  override: unknown,
  platform: string = process.platform,
  arch: string = process.arch,
): string[] {
  const exe = platform === "win32" ? `${BIN}.exe` : BIN;
  const c: string[] = [];
  if (typeof override === "string" && override.trim()) c.push(override.trim());
  c.push(join(pluginRoot, "bin", `${platform}-${arch}`, exe));
  c.push(exe);
  return c;
}

/** Exit 2 is bad config and 3 a fatal Gateway refusal (bad token, intents): wait for a settings
 * change. Anything else restarts with backoff. */
export function restartDelayMs(code: number | null, attempt: number): number | null {
  if (code === 2 || code === 3) return null;
  return Math.min(1000 * 2 ** attempt, 5 * 60_000);
}

export class ListenerSupervisor {
  private child: ChildProcess | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = true;
  status: "off" | "running" | "missing" | "stopped" = "off";
  lastError: string | null = null;

  private ctx: PluginContext;
  private pluginRoot: string;

  constructor(ctx: PluginContext, pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..")) {
    this.ctx = ctx;
    this.pluginRoot = pluginRoot;
  }

  start(raw: Record<string, unknown>, token: string): void {
    this.stop();
    if (raw.listenerEnabled !== true) {
      this.status = "off";
      return;
    }
    this.stopped = false;
    const settingsFile = join(this.ctx.plugin.dataDir, "listener.json");
    writeFileSync(settingsFile, JSON.stringify(listenerSettings(raw), null, 2));
    // The last candidate is the bare name, resolved on PATH by spawn.
    const bin = binaryCandidates(this.pluginRoot, raw.listenerPath).find(
      (p, i, all) => i === all.length - 1 || existsSync(p),
    )!;
    const run = () => {
      this.timer = null;
      if (this.stopped) return;
      const child = spawn(bin, ["--settings", settingsFile, "--exit-on-stdin-eof"], {
        env: { ...process.env, DISCORD_BOT_TOKEN: token },
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      this.child = child;
      this.status = "running";
      const forward = (buf: Buffer) => {
        for (const line of buf.toString().split(/\r?\n/)) if (line.trim()) this.ctx.log.info(line.trim());
      };
      child.stdout?.on("data", forward);
      child.stderr?.on("data", forward);
      child.on("error", (err: NodeJS.ErrnoException) => {
        this.lastError = err.code === "ENOENT" ? `${BIN} not found (set listenerPath)` : String(err);
        this.status = "missing";
        this.ctx.log.warn("discord: listener failed to start", { error: this.lastError });
      });
      child.on("exit", (code) => {
        if (this.child !== child) return;
        this.child = null;
        if (this.stopped || this.status === "missing") return;
        const delay = restartDelayMs(code, this.attempt++);
        this.ctx.log.warn("discord: listener exited", { code, restartInMs: delay });
        if (delay === null) {
          this.status = "stopped";
          this.lastError = `exited with ${code}; fix the settings to restart it`;
          return;
        }
        this.timer = setTimeout(run, delay);
      });
      // A run that stays up resets the backoff.
      setTimeout(() => {
        if (this.child === child) this.attempt = 0;
      }, 60_000).unref?.();
    };
    run();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const c = this.child;
    this.child = null;
    if (c) {
      c.stdin?.end(); // the listener exits on stdin EOF; kill in case it doesn't
      setTimeout(() => c.exitCode === null && c.kill(), 2000).unref?.();
    }
    this.status = "off";
  }
}
