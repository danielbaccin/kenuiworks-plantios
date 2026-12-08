
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { pool } from "../config/database.js";
import { hashPassword } from "../security/password.js";

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout });

  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function askSecret(question: string): Promise<string> {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("Execute este comando em um terminal interativo.");
  }

  stdout.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");

  return new Promise((resolve, reject) => {
    let value = "";

    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
    };

    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === "\u0003") {
          cleanup();
          stdout.write("\n");
          reject(new Error("Operação cancelada."));
          return;
        }

        if (char === "\r" || char === "\n") {
          cleanup();
          stdout.write("\n");
          resolve(value);
          return;
        }

        if (char === "\u007f" || char === "\b") {
          value = Array.from(value).slice(0, -1).join("");
          continue;
        }

        if (char >= " ") {
          value += char;
        }
      }
    };

    stdin.on("data", onData);
  });
}

async function main(): Promise<void> {
  const name = await ask("Nome do colaborador: ");
  const email = (await ask("E-mail do colaborador: ")).toLowerCase();
  const nucleusSlug = await ask("Slug do núcleo: ");

  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Nome ou e-mail inválido.");
  }

  if (!nucleusSlug) {
    throw new Error("Informe o slug do núcleo.");
  }

  const password = await askSecret("Senha (mínimo 12 caracteres): ");
  const confirmation = await askSecret("Confirme a senha: ");

  if (password.length < 12) {
    throw new Error("A senha deve possuir pelo menos 12 caracteres.");
  }

  if (password !== confirmation) {
    throw new Error("As senhas não coincidem.");
  }

  const passwordHash = await hashPassword(password);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      [`kenuiworks-plantios-user-${email}`],
    );

    const nucleusResult = await client.query<{ id: string }>(
      `SELECT id
         FROM nuclei
        WHERE slug = $1
          AND is_active = TRUE
        LIMIT 1`,
      [nucleusSlug],
    );

    const nucleus = nucleusResult.rows[0];

    if (!nucleus) {
      throw new Error("Núcleo não encontrado ou inativo.");
    }

    const existingUser = await client.query(
      `SELECT 1
         FROM users
        WHERE lower(email) = lower($1)
        LIMIT 1`,
      [email],
    );

    if (existingUser.rowCount) {
      throw new Error("Já existe um usuário com esse e-mail.");
    }

    const userResult = await client.query<{
      id: string;
      name: string;
      email: string;
      system_role: string;
    }>(
      `INSERT INTO users (name, email, password_hash, system_role)
       VALUES ($1, $2, $3, 'user')
       RETURNING id, name, email, system_role`,
      [name, email, passwordHash],
    );

    const user = userResult.rows[0];

    await client.query(
      `INSERT INTO nucleus_members (nucleus_id, user_id, role)
       VALUES ($1, $2, 'collaborator')`,
      [nucleus.id, user.id],
    );

    await client.query("COMMIT");

    console.log("\nColaborador criado com sucesso:");
    console.table([{
      ...user,
      nucleus_slug: nucleusSlug,
      nucleus_role: "collaborator",
    }]);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

main()
  .catch((error: unknown) => {
    console.error("Falha ao criar colaborador:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
