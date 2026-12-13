// Thin Linear GraphQL client. fetch is injected for tests.
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export class LinearError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export interface Viewer { id: string; name: string; email: string; organization: { name: string; urlKey: string } }
export interface Team { id: string; key: string; name: string; states: { nodes: WorkflowState[] } }
export interface WorkflowState { id: string; name: string; type: string; position: number }
export interface IssueSummary {
  id: string; identifier: string; title: string; url: string; priority: number; updatedAt: string;
  state: { name: string; type: string }; assignee: { id: string; name: string } | null; team: { key: string };
}
export interface IssueDetail extends IssueSummary {
  description: string | null; branchName: string;
  labels: { nodes: { name: string }[] };
  project: { name: string } | null;
  comments: { nodes: { body: string; createdAt: string; user: { name: string } | null }[] };
}

export const ENDPOINT = "https://api.linear.app/graphql";

const ISSUE_FIELDS = `id identifier title url priority updatedAt state { name type } assignee { id name } team { key }`;

export class LinearApi {
  private opts: { key: () => string; fetch: FetchFn };
  constructor(opts: { key: () => string; fetch: FetchFn }) {
    this.opts = opts;
  }

  async query<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const key = this.opts.key();
    if (!key) throw new LinearError("No Linear API key set");
    const res = await this.opts.fetch(ENDPOINT, {
      method: "POST",
      // Personal API keys go in Authorization as-is (no "Bearer").
      headers: { authorization: key, "content-type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    let json: { data?: T; errors?: { message: string }[] } = {};
    try { json = (await res.json()) as typeof json; } catch { /* non-JSON */ }
    if (!res.ok || json.errors?.length) {
      const msg = json.errors?.map((e) => e.message).join("; ") || `HTTP ${res.status}`;
      throw new LinearError(`Linear: ${msg}`, res.status);
    }
    return json.data as T;
  }

  async viewer(): Promise<Viewer> {
    return (await this.query<{ viewer: Viewer }>(`{ viewer { id name email organization { name urlKey } } }`)).viewer;
  }

  async teams(): Promise<Team[]> {
    const d = await this.query<{ teams: { nodes: Team[] } }>(
      `{ teams(first: 50) { nodes { id key name states { nodes { id name type position } } } } }`,
    );
    return d.teams.nodes;
  }

  async team(keyOrId: string): Promise<Team> {
    const k = keyOrId.toUpperCase();
    const t = (await this.teams()).find((t) => t.id === keyOrId || t.key === k);
    if (!t) throw new LinearError(`Team not found or not visible to the key: ${keyOrId}`);
    return t;
  }

  async myIssues(limit = 25): Promise<IssueSummary[]> {
    const d = await this.query<{ viewer: { assignedIssues: { nodes: IssueSummary[] } } }>(
      `query($n: Int!) { viewer { assignedIssues(first: $n, orderBy: updatedAt, filter: { state: { type: { nin: ["completed", "canceled"] } } }) { nodes { ${ISSUE_FIELDS} } } } }`,
      { n: limit },
    );
    return d.viewer.assignedIssues.nodes;
  }

  async issues(filter: Record<string, unknown>, limit: number): Promise<IssueSummary[]> {
    const d = await this.query<{ issues: { nodes: IssueSummary[] } }>(
      `query($f: IssueFilter, $n: Int!) { issues(first: $n, filter: $f, orderBy: updatedAt) { nodes { ${ISSUE_FIELDS} } } }`,
      { f: filter, n: limit },
    );
    return d.issues.nodes;
  }

  async searchIssues(term: string, limit: number): Promise<IssueSummary[]> {
    const d = await this.query<{ searchIssues: { nodes: IssueSummary[] } }>(
      `query($t: String!, $n: Int!) { searchIssues(term: $t, first: $n) { nodes { ${ISSUE_FIELDS} } } }`,
      { t: term, n: limit },
    );
    return d.searchIssues.nodes;
  }

  async issue(id: string): Promise<IssueDetail> {
    const d = await this.query<{ issue: IssueDetail | null }>(
      `query($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} description branchName labels { nodes { name } } project { name } comments(first: 50) { nodes { body createdAt user { name } } } } }`,
      { id },
    );
    if (!d.issue) throw new LinearError(`Issue not found: ${id}`);
    return d.issue;
  }

  async createIssue(input: Record<string, unknown>): Promise<IssueSummary> {
    const d = await this.query<{ issueCreate: { success: boolean; issue: IssueSummary } }>(
      `mutation($i: IssueCreateInput!) { issueCreate(input: $i) { success issue { ${ISSUE_FIELDS} } } }`,
      { i: input },
    );
    return d.issueCreate.issue;
  }

  async updateIssue(id: string, input: Record<string, unknown>): Promise<IssueSummary> {
    const d = await this.query<{ issueUpdate: { success: boolean; issue: IssueSummary } }>(
      `mutation($id: String!, $i: IssueUpdateInput!) { issueUpdate(id: $id, input: $i) { success issue { ${ISSUE_FIELDS} } } }`,
      { id, i: input },
    );
    return d.issueUpdate.issue;
  }

  async comment(issueId: string, body: string): Promise<{ id: string; url: string }> {
    const d = await this.query<{ commentCreate: { comment: { id: string; url: string } } }>(
      `mutation($i: CommentCreateInput!) { commentCreate(input: $i) { success comment { id url } } }`,
      { i: { issueId, body } },
    );
    return d.commentCreate.comment;
  }
}

/** Finds a workflow state by name (case-insensitive) or type (e.g. "started"). */
export function findState(team: Team, nameOrType: string): WorkflowState {
  const k = nameOrType.trim().toLowerCase();
  const states = [...team.states.nodes].sort((a, b) => a.position - b.position);
  const s = states.find((s) => s.name.toLowerCase() === k) ?? states.find((s) => s.type === k);
  if (!s) throw new LinearError(`No state "${nameOrType}" in ${team.key}; states: ${states.map((s) => s.name).join(", ")}`);
  return s;
}
