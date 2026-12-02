/**
 * Integration tests against a real Postgres (pathwise_test), connected as the non-owner app
 * role so Row-Level Security is in force exactly as in production.
 */
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { pool, systemQuery, withUser } from "@/lib/db";
import { verifyMagicLink, requestMagicLink, userFromSession } from "@/lib/auth";
import { ApplicationInput } from "@/lib/schemas";
import {
  addContact, changeStatus, createApplication, getApplication, listApplications, logCommunication,
} from "@/domain/applications";
import { attentionQueue, runRulesForUser } from "@/domain/rulesEngine";
import { approveSuggestion, createSuggestion, hashPayload, listPendingSuggestions } from "@/domain/suggestions";

const owner = new pg.Pool({ connectionString: process.env.TEST_DATABASE_OWNER_URL });
const DAY = 86_400_000;

async function makeUser(email: string): Promise<string> {
  const { rows } = await systemQuery<{ id: string }>("INSERT INTO users (email) VALUES ($1) RETURNING id", [email]);
  await withUser(rows[0].id, (db) => db.query("INSERT INTO profiles (user_id) VALUES ($1)", [rows[0].id]));
  return rows[0].id;
}
const input = (o: Record<string, unknown> = {}) => ApplicationInput.parse({ company: "Acme Inc", title: "Data Analyst", ...o });

beforeEach(async () => {
  await owner.query(`TRUNCATE users, login_tokens, sessions CASCADE`);
});
afterAll(async () => {
  await owner.end();
  await pool().end();
});

describe("row-level security", () => {
  it("one user can never read or modify another user's applications", async () => {
    const alice = await makeUser("alice@example.com");
    const bob = await makeUser("bob@example.com");
    const a = await withUser(alice, (db) => createApplication(db, alice, input()));

    const bobSees = await withUser(bob, (db) => listApplications(db));
    expect(bobSees).toEqual([]);
    await expect(withUser(bob, (db) => getApplication(db, a.id))).rejects.toMatchObject({ status: 404 });
    const upd = await withUser(bob, (db) => db.query("UPDATE applications SET title = 'pwned' WHERE id = $1", [a.id]));
    expect(upd.rowCount).toBe(0);
    // Inserting a row that claims another user's id is rejected by the policy's WITH CHECK.
    await expect(withUser(bob, (db) =>
      db.query("INSERT INTO notes (user_id, application_id, body) VALUES ($1, $2, 'x')", [alice, a.id]))).rejects.toThrow(/row-level security/);
  });

  it("queries without a user context see nothing", async () => {
    const alice = await makeUser("alice@example.com");
    await withUser(alice, (db) => createApplication(db, alice, input()));
    const { rows } = await pool().query("SELECT * FROM applications");
    expect(rows).toEqual([]);
  });

  it("agent_actions is append-only for the app role", async () => {
    const alice = await makeUser("alice@example.com");
    await expect(withUser(alice, (db) => db.query("DELETE FROM agent_actions"))).rejects.toThrow(/permission denied/);
  });
});

describe("auth", () => {
  it("magic link is single-use and creates a session", async () => {
    const { devLink } = await requestMagicLink("new@example.com", "http://localhost");
    const token = new URL(devLink!).searchParams.get("token")!;
    const session = await verifyMagicLink(token);
    expect((await userFromSession(session))?.email).toBe("new@example.com");
    await expect(verifyMagicLink(token)).rejects.toMatchObject({ code: "invalid_token" });
    expect(await userFromSession("forged")).toBeNull();
  });
});

describe("applications", () => {
  it("detects duplicates on create", async () => {
    const u = await makeUser("u@example.com");
    await withUser(u, (db) => createApplication(db, u, input({ source_url: "https://jobs.acme.com/1?utm_source=li" })));
    await expect(withUser(u, (db) => createApplication(db, u, input({ company: "ACME", title: "Senior Data Analyst" }))))
      .rejects.toMatchObject({ code: "possible_duplicate" });
    // The user can knowingly keep both…
    await withUser(u, (db) => createApplication(db, u, input({ company: "ACME", title: "Senior Data Analyst" }), { allowDuplicate: true }));
    // …but never the exact same posting twice.
    await expect(withUser(u, (db) => createApplication(db, u, input({ company: "Other", title: "X", source_url: "https://www.jobs.acme.com/1/" }), { allowDuplicate: true })))
      .rejects.toMatchObject({ code: "duplicate_url" });
  });

  it("status change sets applied/closed dates and records history", async () => {
    const u = await makeUser("u@example.com");
    const a = await withUser(u, (db) => createApplication(db, u, input()));
    expect(a.applied_at).toBeNull();
    const applied = await withUser(u, (db) => changeStatus(db, u, a.id, "applied"));
    expect(applied.applied_at).not.toBeNull();
    const rejected = await withUser(u, (db) => changeStatus(db, u, a.id, "rejected"));
    expect(rejected.closed_at).not.toBeNull();
    const { rows } = await withUser(u, (db) => db.query("SELECT to_status FROM status_history WHERE application_id = $1 ORDER BY changed_at", [a.id]));
    expect(rows.map((r) => r.to_status)).toEqual(["saved", "applied", "rejected"]);
  });
});

describe("rules engine + attention queue", () => {
  it("creates a follow-up reminder idempotently and resolves it when a reply is logged", async () => {
    const u = await makeUser("u@example.com");
    const tenDaysAgo = new Date(Date.now() - 10 * DAY).toISOString();
    const a = await withUser(u, (db) => createApplication(db, u, input({ status: "applied", applied_at: tenDaysAgo })));
    await withUser(u, (db) => db.query("UPDATE applications SET last_activity_at = $2 WHERE id = $1", [a.id, tenDaysAgo]));

    await withUser(u, (db) => runRulesForUser(db, u));
    await withUser(u, (db) => runRulesForUser(db, u)); // second run must not duplicate
    let queue = await withUser(u, (db) => attentionQueue(db));
    expect(queue.filter((q) => q.kind === "follow_up")).toHaveLength(1);

    await withUser(u, (db) => logCommunication(db, u, a.id, { direction: "inbound", subject: "Thanks, we'll be in touch" }));
    await withUser(u, (db) => runRulesForUser(db, u));
    queue = await withUser(u, (db) => attentionQueue(db));
    expect(queue.filter((q) => q.kind === "follow_up")).toHaveLength(0);
  });

  it("suggests Ghosted after two unanswered follow-ups but never applies it", async () => {
    const u = await makeUser("u@example.com");
    const a = await withUser(u, (db) => createApplication(db, u, input({ status: "applied", applied_at: new Date(Date.now() - 40 * DAY).toISOString() })));
    for (const d of [30, 20]) {
      await withUser(u, (db) => logCommunication(db, u, a.id, { direction: "outbound", subject: "Follow-up", occurred_at: new Date(Date.now() - d * DAY).toISOString() }));
    }
    await withUser(u, (db) => runRulesForUser(db, u));
    const pending = await withUser(u, (db) => listPendingSuggestions(db));
    expect(pending).toHaveLength(1);
    expect(pending[0].payload).toEqual({ to_status: "ghosted", from_status: "applied" });
    expect((await withUser(u, (db) => getApplication(db, a.id))).status).toBe("applied");
  });
});

describe("approval executor", () => {
  async function setup() {
    const u = await makeUser("u@example.com");
    const a = await withUser(u, (db) => createApplication(db, u, input({ status: "applied" })));
    const comm = await withUser(u, (db) => logCommunication(db, u, a.id, { direction: "inbound", subject: "Interview invitation" }));
    const s = await withUser(u, (db) => createSuggestion(db, u, {
      type: "status_change", application_id: a.id, payload: { to_status: "interviewing", from_status: "applied" },
      rationale: "Recruiter invited you to interview", evidence: [{ kind: "communication", id: comm.id }], source: "llm",
    }));
    return { u, a, s, comm };
  }

  it("refuses status suggestions without evidence", async () => {
    const u = await makeUser("u@example.com");
    const a = await withUser(u, (db) => createApplication(db, u, input()));
    await expect(withUser(u, (db) => createSuggestion(db, u, {
      type: "status_change", application_id: a.id, payload: { to_status: "offer", from_status: "saved" },
      rationale: "Looks promising", evidence: [], source: "llm",
    }))).rejects.toMatchObject({ code: "evidence_required" });
  });

  it("executes only the exact payload the user saw, exactly once, with an audit record", async () => {
    const { u, a, s } = await setup();
    await expect(withUser(u, (db) => approveSuggestion(db, u, s.id, { payload_hash: "0".repeat(64) })))
      .rejects.toMatchObject({ code: "payload_changed" });
    const r = await withUser(u, (db) => approveSuggestion(db, u, s.id, { payload_hash: s.payload_hash }));
    expect(r.status).toBe("executed");
    expect((await withUser(u, (db) => getApplication(db, a.id))).status).toBe("interviewing");
    await expect(withUser(u, (db) => approveSuggestion(db, u, s.id, { payload_hash: s.payload_hash })))
      .rejects.toMatchObject({ code: "not_pending" });
    const { rows } = await withUser(u, (db) => db.query("SELECT tool, status, approved_by_user FROM agent_actions"));
    expect(rows).toEqual([{ tool: "status_change", status: "executed", approved_by_user: true }]);
    const hist = await withUser(u, (db) => db.query("SELECT changed_by FROM status_history WHERE application_id = $1 AND to_status = 'interviewing'", [a.id]));
    expect(hist.rows[0].changed_by).toBe("agent_approved");
  });

  it("a manual status change supersedes a pending suggestion", async () => {
    const { u, a, s } = await setup();
    await withUser(u, (db) => changeStatus(db, u, a.id, "rejected"));
    await expect(withUser(u, (db) => approveSuggestion(db, u, s.id, { payload_hash: s.payload_hash })))
      .rejects.toMatchObject({ code: "not_pending" });
  });

  it("fails safely (and records the failure) when the evidence was deleted", async () => {
    const { u, a, s, comm } = await setup();
    await withUser(u, (db) => db.query("DELETE FROM communications WHERE id = $1", [comm.id]));
    const r = await withUser(u, (db) => approveSuggestion(db, u, s.id, { payload_hash: s.payload_hash }));
    expect(r.status).toBe("failed");
    expect((await withUser(u, (db) => getApplication(db, a.id))).status).toBe("applied");
    const { rows } = await withUser(u, (db) => db.query("SELECT status FROM agent_suggestions WHERE id = $1", [s.id]));
    expect(rows[0].status).toBe("failed");
  });

  it("follow-up approval allows editing only the draft text and records it as sent", async () => {
    const u = await makeUser("u@example.com");
    const a = await withUser(u, (db) => createApplication(db, u, input({ status: "applied" })));
    const c = await withUser(u, (db) => addContact(db, u, a.id, { name: "Jane Doe", email: "jane@acme.com", role: "recruiter" }));
    const payload = { to_email: "jane@acme.com", to_name: "Jane Doe", contact_id: c.id, subject: "Following up", body: "Hello Jane, …" };
    const s = await withUser(u, (db) => createSuggestion(db, u, { type: "follow_up", application_id: a.id, payload, rationale: "8 days", evidence: [], source: "llm" }));
    expect(s.payload_hash).toBe(hashPayload(payload));

    await expect(withUser(u, (db) => approveSuggestion(db, u, s.id, { payload_hash: s.payload_hash, edited_payload: { contact_id: "00000000-0000-0000-0000-000000000000" } })))
      .rejects.toMatchObject({ code: "not_editable" });
    const r = await withUser(u, (db) => approveSuggestion(db, u, s.id, { payload_hash: s.payload_hash, edited_payload: { body: "Hi Jane — edited." } }));
    expect(r.status).toBe("executed");
    const { rows } = await withUser(u, (db) => db.query("SELECT direction, body_text, logged_by FROM communications WHERE application_id = $1", [a.id]));
    expect(rows).toEqual([{ direction: "outbound", body_text: "Hi Jane — edited.", logged_by: "agent_approved" }]);
  });
});
