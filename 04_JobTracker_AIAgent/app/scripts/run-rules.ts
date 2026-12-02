// Scheduled job: runs the deterministic rules engine for every user.
// Run from cron / the worker (e.g. hourly): `npm run rules:run`.
import { pool, systemQuery, withUser } from "../src/lib/db";
import { runRulesForUser } from "../src/domain/rulesEngine";

const users = (await systemQuery<{ id: string }>("SELECT id FROM users")).rows;
let failures = 0;
for (const { id } of users) {
  try {
    const r = await withUser(id, (db) => runRulesForUser(db, id));
    console.log(`user ${id}: ${r.tasks} reminders, ${r.suggestions} suggestions`);
  } catch (err) {
    failures++;
    console.error(`user ${id}: rules failed`, err);
  }
}
await pool().end();
process.exit(failures ? 1 : 0);
