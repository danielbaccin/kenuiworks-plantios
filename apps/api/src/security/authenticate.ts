
import type { FastifyReply, FastifyRequest } from "fastify";
import { pool } from "../config/database.js";

interface CurrentUser {
  id: string;
  name: string;
  email: string;
  system_role: "admin" | "user";
}

async function loadActiveUser(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<CurrentUser | null> {
  await request.jwtVerify();

  const userId = request.user.sub;

  const result = await pool.query<CurrentUser>(
    `SELECT id, name, email, system_role
       FROM users
      WHERE id = $1
        AND is_active = TRUE
      LIMIT 1`,
    [userId],
  );

  const user = result.rows[0];

  if (!user) {
    await reply.code(401).send({
      error: "UNAUTHORIZED",
      message: "Usuário inexistente ou inativo.",
    });

    return null;
  }

  return user;
}

export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  await loadActiveUser(request, reply);
}

export async function requireAdmin(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const user = await loadActiveUser(request, reply);

  if (!user) return;

  if (user.system_role !== "admin") {
    await reply.code(403).send({
      error: "FORBIDDEN",
      message: "Acesso restrito ao administrador geral.",
    });
  }
}
