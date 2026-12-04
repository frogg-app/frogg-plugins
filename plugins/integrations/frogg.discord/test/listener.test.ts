import { test } from "node:test";
import assert from "node:assert/strict";
import { binaryCandidates, listenerSettings, restartDelayMs } from "../src/listener.ts";

test("listenerSettings passes only listener keys and never the token", () => {
  const out = listenerSettings({ botToken: "secret", channelId: "1", listenerCommand: "x", listenerCwd: "", threads: "all" });
  assert.deepEqual(out, { channelId: "1", listenerCommand: "x" });
});

test("binaryCandidates: override, bundled per platform, then PATH", () => {
  assert.deepEqual(binaryCandidates("/p", " /opt/l ", "linux", "x64"), [
    "/opt/l",
    "/p/bin/linux-x64/frogg-discord-listener",
    "frogg-discord-listener",
  ]);
  assert.equal(binaryCandidates("/p", undefined, "win32", "x64").at(-1), "frogg-discord-listener.exe");
});

test("restartDelayMs backs off and stops on fatal exits", () => {
  assert.equal(restartDelayMs(1, 0), 1000);
  assert.equal(restartDelayMs(null, 3), 8000);
  assert.equal(restartDelayMs(1, 20), 300_000);
  assert.equal(restartDelayMs(2, 0), null);
  assert.equal(restartDelayMs(3, 0), null);
});
