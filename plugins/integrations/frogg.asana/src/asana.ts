// Minimal Asana REST client (https://developers.asana.com/reference). PAT bearer auth.
export interface AsanaTask {
  gid: string;
  name: string;
  notes: string;
  completed: boolean;
  modified_at?: string;
  permalink_url?: string;
}

export interface AsanaStory {
  gid: string;
  type: string;
  resource_subtype?: string;
  text: string;
  created_at: string;
  created_by?: { gid: string; name?: string; email?: string } | null;
}

export class AsanaApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const BASE = "https://app.asana.com/api/1.0";
const TASK_FIELDS = "name,notes,completed,modified_at,permalink_url";

export class AsanaClient {
  private readonly token: () => string;
  private readonly fetchImpl: Fetch;
  constructor(token: () => string, fetchImpl: Fetch = (u, i) => fetch(u, i)) {
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${BASE}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token()}`,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify({ data: body }) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[] };
    if (!res.ok) throw new AsanaApiError(res.status, json.errors?.map((e) => e.message).join("; ") || res.statusText);
    return json.data as T;
  }

  me(): Promise<{ gid: string; name: string; email?: string }> {
    return this.call("GET", "/users/me?opt_fields=name,email");
  }

  async projectTasks(projectGid: string): Promise<AsanaTask[]> {
    const out: AsanaTask[] = [];
    let offset: string | undefined;
    do {
      const q = `limit=100&opt_fields=${TASK_FIELDS}${offset ? `&offset=${offset}` : ""}`;
      const res = await this.fetchImpl(`${BASE}/projects/${projectGid}/tasks?${q}`, {
        headers: { authorization: `Bearer ${this.token()}`, accept: "application/json" },
      });
      const json = (await res.json().catch(() => ({}))) as {
        data?: AsanaTask[];
        next_page?: { offset: string } | null;
        errors?: { message: string }[];
      };
      if (!res.ok) throw new AsanaApiError(res.status, json.errors?.[0]?.message ?? res.statusText);
      out.push(...(json.data ?? []));
      offset = json.next_page?.offset;
    } while (offset);
    return out;
  }

  task(gid: string): Promise<AsanaTask & { projects?: { gid: string }[] }> {
    return this.call("GET", `/tasks/${gid}?opt_fields=${TASK_FIELDS},projects`);
  }

  createTask(projectGid: string, fields: Partial<AsanaTask>): Promise<AsanaTask> {
    return this.call("POST", `/tasks?opt_fields=${TASK_FIELDS}`, { ...fields, projects: [projectGid] });
  }

  updateTask(gid: string, fields: Partial<AsanaTask>): Promise<AsanaTask> {
    return this.call("PUT", `/tasks/${gid}?opt_fields=${TASK_FIELDS}`, fields);
  }

  /** Comments only (resource_subtype comment_added). */
  async comments(taskGid: string): Promise<AsanaStory[]> {
    const all = await this.call<AsanaStory[]>(
      "GET",
      `/tasks/${taskGid}/stories?opt_fields=type,resource_subtype,text,created_at,created_by.email,created_by.name`,
    );
    return all.filter((s) => s.type === "comment" || s.resource_subtype === "comment_added");
  }

  comment(taskGid: string, text: string): Promise<AsanaStory> {
    return this.call("POST", `/tasks/${taskGid}/stories`, { text });
  }
}
