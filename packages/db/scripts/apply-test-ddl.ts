import { Client } from "pg";
import { buildDdl } from "./build-test-ddl";

// Схема для тестовой базы.
async function main(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL не задан");

  const client = new Client({ connectionString: url });
  await client.connect();

  try {
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await client.query(buildDdl());
    console.log("Тестовая схема применена");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
