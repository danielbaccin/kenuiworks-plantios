
import type { FastifyReply, FastifyRequest } from "fastify";
import { pool } from "../config/database.js";

type NucleusRole = "monitor" | "collaborator";

interface NucleusAccess {
  system_role: "admin" | "user";
  nucleus_role: NucleusRole | null;
  nucleus_status: "setup" | "active" | "inactive";
}

export async function checkNucleusAccess(
  request: FastifyRequest,
  reply: FastifyReply,
  nucleusId: string,
  allowedRoles: NucleusRole[],
): Promise<boolean> {
  await request.jwtVerify();

  const userId = request.user.sub;

  const result = await pool.query<NucleusAccess>(
  `SELECT
      u.system_role,
      nm.role AS nucleus_role,
      n.status AS nucleus_status
     FROM users u
     INNER JOIN nuclei n
       ON n.id = $2
      AND n.is_active = TRUE
     LEFT JOIN nucleus_members nm
       ON nm.user_id = u.id
      AND nm.nucleus_id = n.id
      AND nm.is_active = TRUE
    WHERE u.id = $1
      AND u.is_active = TRUE
    LIMIT 1`,
  [userId, nucleusId],
);

  const user = result.rows[0];

  if (!user) {
    await reply.code(401).send({
      error: "UNAUTHORIZED",
      message: "Usuário inexistente ou inativo.",
    });
    return false;
  }

  // Administrador geral possui acesso a todos os núcleos.
  if (user.system_role === "admin") {
    return true;
  }

  if (user.nucleus_status !== "active") {
    await reply.code(403).send({ error: "NUCLEUS_INACTIVE", message: user.nucleus_status === "inactive" ? "Núcleo inativo. Entre em contato com o administrador." : "Núcleo ainda está em configuração." });
    return false;
  }

  // Usuário sem vínculo ativo com o núcleo.
  if (!user.nucleus_role) {
    await reply.code(403).send({
      error: "FORBIDDEN",
      message: "Você não possui acesso a este núcleo.",
    });
    return false;
  }

  // Verifica se o papel permite a operação.
  if (!allowedRoles.includes(user.nucleus_role)) {
    await reply.code(403).send({
      error: "FORBIDDEN",
      message: "Você não possui permissão para esta operação.",
    });
    return false;
  }

  return true;
}
