import assert from "node:assert/strict";
import { withIsolatedPostgres } from "../isolated-postgres.mjs";

async function grants(client) {
  return (await client.query(`select t.relname,r.rolname,p.privilege,
    has_table_privilege(r.oid,t.oid,p.privilege) as granted
    from pg_class t join pg_namespace n on n.oid=t.relnamespace
    cross join pg_roles r cross join (values ('TRUNCATE'),('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('REFERENCES'),('TRIGGER')) p(privilege)
    where n.nspname='public' and t.relkind in ('r','p') and r.rolname in ('anon','authenticated','service_role')
    order by t.relname,r.rolname,p.privilege`)).rows;
}

let before;
await withIsolatedPostgres(async (db) => {
  const client = await db.connect();
  try {
    const after = await grants(client);
    const revoked = before.filter((row) => row.privilege === "TRUNCATE" && row.rolname !== "service_role" && row.granted);
    assert(revoked.length > 0);
    const expected = before.map((row) => row.privilege === "TRUNCATE" && row.rolname !== "service_role" ? { ...row, granted: false } : row);
    assert.deepEqual(after, expected);
    await client.query("begin");
    await client.query("create table public.uat_future_grants_check(id int)");
    const future = (await grants(client)).filter((row) => row.relname === "uat_future_grants_check");
    assert(future.filter((row) => row.rolname !== "service_role" && row.privilege === "TRUNCATE").every((row) => !row.granted));
    assert(future.some((row) => row.rolname === "service_role" && row.privilege === "TRUNCATE" && row.granted));
    assert(future.some((row) => row.rolname === "authenticated" && row.privilege === "INSERT" && row.granted));
    await client.query("rollback");
    console.log(JSON.stringify({ status: "Passed", existingClientTruncateGrantsRevoked: revoked.length, privilegeComparisons: after.length, futureDefaults: "Passed" }));
  } finally { await client.end(); }
}, {
  toolingRoot: process.env.ISE_ISOLATED_PG_TOOLING_ROOT, requireThrough: 21,
  beforeMigration: async ({ number, client }) => { if (number === 21) before = await grants(client); }
});
