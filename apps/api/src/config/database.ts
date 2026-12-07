import dotenv from "dotenv";
import path from "node:path";

dotenv.config({
  path: path.resolve(process.cwd(), ".env"),
});
import pg from "pg";

const { Pool } = pg;

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL não foi definida. Configure o arquivo .env.");
}

const sslEnabled = process.env.DATABASE_SSL !== "false";

export const pool = new Pool({
  connectionString,
  ssl: sslEnabled ? { rejectUnauthorized: true } : false,
  max: Number(process.env.DATABASE_POOL_MAX ?? 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  application_name: "kenuiworks-plantios-api",
});

pool.on("error", (error) => {
  console.error("Erro inesperado em conexão ociosa do PostgreSQL:", error);
});

export async function checkDatabaseConnection(): Promise<void> {
  const client = await pool.connect();

  try {
    await client.query("SELECT 1");
  } finally {
    client.release();
  }
}
