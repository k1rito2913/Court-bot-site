// Подключение для pg_dump.
export interface PgConnection {
  args: string[];
  dbname: string;
  env: NodeJS.ProcessEnv;
}

export function pgConnection(databaseUrl: string): PgConnection {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL не похож на адрес PostgreSQL (postgresql://user:password@host:5432/db)");
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new Error(`DATABASE_URL: ожидается postgresql://, получено ${url.protocol}`);
  }
  const dbname = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!dbname) throw new Error("DATABASE_URL: не указано имя базы");

  const args: string[] = [];
  const host = url.searchParams.get("host") || decodeURIComponent(url.hostname);
  if (host) args.push("-h", host);
  if (url.port) args.push("-p", url.port);
  if (url.username) args.push("-U", decodeURIComponent(url.username));

  const env: NodeJS.ProcessEnv = { ...process.env };
  if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
  const sslmode = url.searchParams.get("sslmode");
  if (sslmode) env.PGSSLMODE = sslmode;

  return { args, dbname, env };
}
