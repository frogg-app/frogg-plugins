import { test } from "node:test";
import assert from "node:assert/strict";
import { ENDPOINT, LinearApi, findState, type Team } from "../src/api.ts";

function mock(reply: unknown, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const api = new LinearApi({
    key: () => "lin_api_x",
    fetch: async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify(reply), { status }); },
  });
  return { api, calls };
}

test("sends key without Bearer and returns data", async () => {
  const { api, calls } = mock({ data: { viewer: { id: "u", name: "N", email: "e", organization: { name: "O", urlKey: "o" } } } });
  assert.equal((await api.viewer()).name, "N");
  assert.equal(calls[0]!.url, ENDPOINT);
  assert.equal((calls[0]!.init!.headers as Record<string, string>).authorization, "lin_api_x");
});

test("GraphQL errors throw", async () => {
  const { api } = mock({ errors: [{ message: "Authentication required" }] }, 400);
  await assert.rejects(api.viewer(), /Authentication required/);
});

test("no key throws before fetching", async () => {
  const api = new LinearApi({ key: () => "", fetch: async () => { throw new Error("fetched"); } });
  await assert.rejects(api.viewer(), /No Linear API key/);
});

test("missing issue throws", async () => {
  const { api } = mock({ data: { issue: null } });
  await assert.rejects(api.issue("A-1"), /not found/);
});

test("findState by name or type", () => {
  const t: Team = { id: "t", key: "ENG", name: "Eng", states: { nodes: [
    { id: "2", name: "In Review", type: "started", position: 2 },
    { id: "1", name: "In Progress", type: "started", position: 1 },
  ] } };
  assert.equal(findState(t, "in review").id, "2");
  assert.equal(findState(t, "started").id, "1");
  assert.throws(() => findState(t, "Done"), /states: In Progress, In Review/);
});
