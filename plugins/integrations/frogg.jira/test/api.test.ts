import { test } from "node:test";
import assert from "node:assert/strict";
import { JiraApi, pickTransition, type Transition } from "../src/api.ts";

function fake(handler: (method: string, path: string, body: unknown) => [number, unknown]) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const api = new JiraApi({
    base: () => "https://x.atlassian.net",
    email: () => "me@x.com",
    token: () => "tok",
    fetch: async (url, init) => {
      const path = url.replace("https://x.atlassian.net", "");
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method: init?.method ?? "GET", path, body });
      assert.equal((init?.headers as Record<string, string>).authorization, `Basic ${Buffer.from("me@x.com:tok").toString("base64")}`);
      const [status, json] = handler(init?.method ?? "GET", path, body);
      return new Response(json === undefined ? null : JSON.stringify(json), { status });
    },
  });
  return { api, calls };
}

test("search posts to the enhanced JQL endpoint", async () => {
  const { api, calls } = fake(() => [200, { issues: [{ id: "1", key: "A-1", fields: { summary: "s" } }] }]);
  const r = await api.search("project = A", 5);
  assert.equal(r[0]!.key, "A-1");
  assert.equal(calls[0]!.path, "/rest/api/3/search/jql");
  assert.deepEqual((calls[0]!.body as { maxResults: number }).maxResults, 5);
});

test("comments are sent as ADF and returned oldest first", async () => {
  const { api, calls } = fake((m) => m === "POST" ? [201, { id: "9" }] : [200, { comments: [{ id: "2" }, { id: "1" }] }]);
  await api.addComment("A-1", "hi");
  assert.equal((calls[0]!.body as { body: { type: string } }).body.type, "doc");
  assert.deepEqual((await api.comments("A-1", 2)).map((c) => c.id), ["1", "2"]);
  assert.deepEqual(await api.comments("A-1", 0), []);
});

test("errors surface Jira messages; 204 is fine", async () => {
  const { api } = fake((m) => m === "POST" ? [204, undefined] : [400, { errorMessages: ["bad jql"], errors: { summary: "required" } }]);
  await assert.rejects(api.myself(), /bad jql; summary: required/);
  await api.transition("A-1", "31");
});

test("pickTransition by id, name or status", () => {
  const ts: Transition[] = [{ id: "11", name: "Start progress", to: { name: "In Progress" } }, { id: "31", name: "Resolve", to: { name: "Done" } }];
  assert.equal(pickTransition(ts, "31").name, "Resolve");
  assert.equal(pickTransition(ts, "start progress").id, "11");
  assert.equal(pickTransition(ts, "done").id, "31");
  assert.throws(() => pickTransition(ts, "Nope"), /Available: Start progress → In Progress/);
});
