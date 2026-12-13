import { Pool, type PoolClient } from "pg";
import { randomUUID } from "node:crypto";

export const pool = new Pool({
  connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
  max: 4,
});

/** Creates an auth user directly (as the database owner), firing the bootstrap trigger. */
export async function createUser(email = `user-${randomUUID()}@example.test`): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
     values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '', now(), '{}'::jsonb, now(), now())`,
    [id, email],
  );
  return id;
}

export async function deleteUser(id: string) {
  await pool.query("delete from auth.users where id = $1", [id]);
}

/** Runs queries as the `authenticated` role with the given user's JWT claims (like PostgREST). */
export async function asUser<T>(userId: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: userId, role: "authenticated" }),
    ]);
    await client.query("set local role authenticated");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function asAnon<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role anon");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function insertBook(userId: string, title = "Test Book"): Promise<string> {
  return asUser(userId, async (c) => {
    const { rows } = await c.query(
      `insert into public.books (user_id, title, format, storage_path, file_size)
       values ($1, $2, 'txt', $3, 100) returning id`,
      [userId, title, `${userId}/${randomUUID()}/book.txt`],
    );
    return rows[0].id as string;
  });
}

export async function insertWord(userId: string, lemma: string, translation = "תרגום"): Promise<string> {
  return asUser(userId, async (c) => {
    const { rows } = await c.query(
      `insert into public.vocabulary (user_id, word, lemma, translation_he) values ($1, $2, $2, $3) returning id`,
      [userId, lemma, translation],
    );
    return rows[0].id as string;
  });
}

export async function totalXp(userId: string): Promise<number> {
  const { rows } = await pool.query("select total_xp from public.profiles where id = $1", [userId]);
  return rows[0].total_xp as number;
}

export async function today(userId: string) {
  const { rows } = await pool.query(
    "select * from public.daily_activity where user_id = $1 and activity_date = public.user_local_date($1)",
    [userId],
  );
  return rows[0];
}
