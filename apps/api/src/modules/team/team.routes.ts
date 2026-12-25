import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { pool } from "../../config/database.js";
import { checkNucleusAccess } from "../../security/authorization.js";
import { hashPassword } from "../../security/password.js";

type TeamRole = "monitor" | "collaborator";

interface InvitationBody {
  email: string;
  role: TeamRole;
}

interface AcceptInvitationBody {
  token: string;
  name: string;
  password: string;
}

const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

async function recordAudit(
  client: PoolClient,
  data: {
    nucleusId: string;
    actorUserId: string;
    entityType: string;
    entityId: string;
    action: "create" | "update" | "delete";
    afterData: unknown;
  },
) {
  await client.query(
    `INSERT INTO audit_events
       (nucleus_id, actor_user_id, entity_type, entity_id, action, after_data)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [data.nucleusId, data.actorUserId, data.entityType, data.entityId, data.action, data.afterData],
  );
}

export async function teamRoutes(app: FastifyInstance): Promise<void> {
  app.get("/team/me", async (request, reply) => {
    await request.jwtVerify();
    const result = await pool.query<{ nucleus_id: string; role: TeamRole }>(
      `SELECT nm.nucleus_id, nm.role
         FROM nucleus_members nm
         INNER JOIN nuclei n ON n.id = nm.nucleus_id AND n.is_active = TRUE AND n.status = 'active'
         INNER JOIN users u ON u.id = nm.user_id AND u.is_active = TRUE
        WHERE nm.user_id = $1 AND nm.is_active = TRUE
        ORDER BY CASE nm.role WHEN 'monitor' THEN 0 ELSE 1 END
        LIMIT 1`,
      [request.user.sub],
    );
    const membership = result.rows[0];
    if (!membership) {
      return reply.code(403).send({ error: "FORBIDDEN", message: "Usuário não possui vínculo ativo com um núcleo." });
    }
    return reply.send({ data: { nucleusId: membership.nucleus_id, role: membership.role } });
  });

  app.get<{ Params: { nucleusId: string } }>(
    "/nuclei/:nucleusId/team",
    async (request, reply) => {
      const allowed = await checkNucleusAccess(request, reply, request.params.nucleusId, ["monitor"]);
      if (!allowed) return;

      const [members, invitations] = await Promise.all([
        pool.query(
          `SELECT nm.id AS membership_id, nm.user_id, u.name, u.email,
                  nm.role, nm.is_active, nm.joined_at, nm.created_at
             FROM nucleus_members nm
             INNER JOIN users u ON u.id = nm.user_id
            WHERE nm.nucleus_id = $1
            ORDER BY nm.role, u.name`,
          [request.params.nucleusId],
        ),
        pool.query(
          `SELECT id, email, role, expires_at, created_at
             FROM team_invitations
            WHERE nucleus_id = $1
              AND accepted_at IS NULL
              AND expires_at > NOW()
            ORDER BY created_at DESC`,
          [request.params.nucleusId],
        ),
      ]);

      return reply.send({ data: { members: members.rows, invitations: invitations.rows } });
    },
  );

  app.post<{ Params: { nucleusId: string }; Body: InvitationBody }>(
    "/nuclei/:nucleusId/team/invitations",
    {
      schema: {
        params: { type: "object", required: ["nucleusId"], properties: { nucleusId: { type: "string", format: "uuid" } } },
        body: {
          type: "object",
          required: ["email", "role"],
          additionalProperties: false,
          properties: {
            email: { type: "string", format: "email", maxLength: 254 },
            role: { type: "string", enum: ["monitor", "collaborator"] },
          },
        },
      },
    },
    async (request, reply) => {
      const { nucleusId } = request.params;
      const { email, role } = request.body;
      const normalizedEmail = email.trim().toLowerCase();

      const allowed = await checkNucleusAccess(
        request,
        reply,
        nucleusId,
        role === "collaborator" ? ["monitor"] : [],
      );
      if (!allowed) return;

      // Somente o administrador geral pode convidar um monitor.
      if (role === "monitor") {
        const admin = await pool.query(
          "SELECT 1 FROM users WHERE id = $1 AND system_role = 'admin' AND is_active = TRUE",
          [request.user.sub],
        );
        if (!admin.rowCount) {
          return reply.code(403).send({ error: "FORBIDDEN", message: "Somente o administrador geral pode convidar monitores." });
        }
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        const nucleus = await client.query(
          "SELECT id FROM nuclei WHERE id = $1 AND is_active = TRUE FOR UPDATE",
          [nucleusId],
        );
        if (!nucleus.rowCount) {
          await client.query("ROLLBACK");
          return reply.code(404).send({ error: "NOT_FOUND", message: "Núcleo não encontrado ou inativo." });
        }

        const existingUser = await client.query(
          "SELECT 1 FROM users WHERE LOWER(email) = $1",
          [normalizedEmail],
        );
        if (existingUser.rowCount) {
          await client.query("ROLLBACK");
          return reply.code(409).send({ error: "EMAIL_EXISTS", message: "Já existe um usuário com este e-mail." });
        }

        if (role === "monitor") {
          const currentMonitor = await client.query(
            "SELECT 1 FROM nucleus_members WHERE nucleus_id = $1 AND role = 'monitor' AND is_active = TRUE",
            [nucleusId],
          );
          if (currentMonitor.rowCount) {
            await client.query("ROLLBACK");
            return reply.code(409).send({ error: "MONITOR_EXISTS", message: "Este núcleo já possui um monitor ativo. Inative o vínculo atual antes de convidar outro." });
          }
        }

        const pending = await client.query(
          `SELECT 1 FROM team_invitations
            WHERE nucleus_id = $1 AND LOWER(email) = $2 AND role = $3
              AND accepted_at IS NULL AND expires_at > NOW()`,
          [nucleusId, normalizedEmail, role],
        );
        if (pending.rowCount) {
          await client.query("ROLLBACK");
          return reply.code(409).send({ error: "INVITATION_PENDING", message: "Já existe um convite válido para este e-mail." });
        }

        const token = randomBytes(32).toString("base64url");
        const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
        const created = await client.query<{ id: string }>(
          `INSERT INTO team_invitations
             (nucleus_id, email, role, token_hash, expires_at, created_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [nucleusId, normalizedEmail, role, hashToken(token), expiresAt, request.user.sub],
        );

        await recordAudit(client, {
          nucleusId, actorUserId: request.user.sub, entityType: "team_invitation",
          entityId: created.rows[0].id, action: "create",
          afterData: { email: normalizedEmail, role, expiresAt },
        });

        await client.query("COMMIT");
        const baseUrl = (process.env.WEB_APP_URL ?? "https://plantios.kenuiworks.com").replace(/\/$/, "");
        return reply.code(201).send({
          data: {
            id: created.rows[0].id,
            email: normalizedEmail,
            role,
            expiresAt,
            inviteUrl: `${baseUrl}/accept-invitation?token=${encodeURIComponent(token)}`,
          },
        });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  );

  app.patch<{ Params: { membershipId: string } }>(
    "/team/members/:membershipId/deactivate",
    {
      schema: { params: { type: "object", required: ["membershipId"], properties: { membershipId: { type: "string", format: "uuid" } } } },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existing = await client.query<{
          id: string; nucleus_id: string; user_id: string; role: TeamRole; is_active: boolean;
        }>(
          `SELECT nm.id, nm.nucleus_id, nm.user_id, nm.role, nm.is_active
             FROM nucleus_members nm
            WHERE nm.id = $1
            FOR UPDATE`,
          [request.params.membershipId],
        );
        const member = existing.rows[0];
        if (!member || !member.is_active) {
          await client.query("ROLLBACK");
          return reply.code(404).send({ error: "NOT_FOUND", message: "Vínculo ativo não encontrado." });
        }
        const actor = await client.query<{ system_role: "admin" | "user" }>(
          "SELECT system_role FROM users WHERE id = $1 AND is_active = TRUE",
          [request.user.sub],
        );
        const isAdmin = actor.rows[0]?.system_role === "admin";

        if (member.role === "monitor" && !isAdmin) {
          await client.query("ROLLBACK");
          return reply.code(403).send({ error: "FORBIDDEN", message: "Somente o administrador geral pode inativar um monitor." });
        }

        if (!isAdmin) {
          if (member.role !== "collaborator") {
            await client.query("ROLLBACK");
            return reply.code(403).send({ error: "FORBIDDEN", message: "Monitor só pode inativar vínculos de colaboradores." });
          }
          const allowed = await checkNucleusAccess(request, reply, member.nucleus_id, ["monitor"]);
          if (!allowed) {
            await client.query("ROLLBACK");
            return;
          }
        }

        const updated = await client.query(
          `UPDATE nucleus_members SET is_active = FALSE, updated_at = NOW()
            WHERE id = $1 RETURNING id, nucleus_id, user_id, role, is_active`,
          [member.id],
        );
        await recordAudit(client, {
          nucleusId: member.nucleus_id, actorUserId: request.user.sub,
          entityType: "nucleus_member", entityId: member.id,
          action: "update", afterData: updated.rows[0],
        });
        await client.query("COMMIT");
        return reply.send({ data: updated.rows[0] });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  );

  app.post<{ Body: AcceptInvitationBody }>(
    "/auth/accept-invitation",
    {
      schema: {
        body: {
          type: "object", required: ["token", "name", "password"], additionalProperties: false,
          properties: {
            token: { type: "string", minLength: 32, maxLength: 128 },
            name: { type: "string", minLength: 2, maxLength: 160 },
            password: { type: "string", minLength: 12, maxLength: 128 },
          },
        },
      },
    },
    async (request, reply) => {
      const { token, name, password } = request.body;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const invitationResult = await client.query<{
          id: string; nucleus_id: string; email: string; role: TeamRole;
        }>(
          `SELECT id, nucleus_id, email, role
             FROM team_invitations
            WHERE token_hash = $1 AND accepted_at IS NULL AND expires_at > NOW()
            FOR UPDATE`,
          [hashToken(token)],
        );
        const invitation = invitationResult.rows[0];
        if (!invitation) {
          await client.query("ROLLBACK");
          return reply.code(400).send({ error: "INVALID_INVITATION", message: "Este convite é inválido, expirou ou já foi utilizado." });
        }

        const nucleus = await client.query(
          "SELECT 1 FROM nuclei WHERE id = $1 AND is_active = TRUE AND status <> 'inactive'",
          [invitation.nucleus_id],
        );
        if (!nucleus.rowCount) {
          await client.query("ROLLBACK");
          return reply.code(400).send({ error: "INVALID_INVITATION", message: "O núcleo deste convite não está ativo." });
        }

        const passwordHash = await hashPassword(password);
        const userResult = await client.query<{ id: string; name: string; email: string }>(
          `INSERT INTO users (name, email, password_hash, system_role)
           VALUES ($1, $2, $3, 'user')
           RETURNING id, name, email`,
          [name.trim(), invitation.email, passwordHash],
        );
        const user = userResult.rows[0];

        await client.query(
          "INSERT INTO nucleus_members (nucleus_id, user_id, role) VALUES ($1, $2, $3)",
          [invitation.nucleus_id, user.id, invitation.role],
        );
        await client.query(
          "UPDATE team_invitations SET accepted_at = NOW() WHERE id = $1",
          [invitation.id],
        );
        if (invitation.role === "monitor") {
          await client.query(
            "UPDATE nuclei SET status = 'active', updated_at = NOW() WHERE id = $1 AND status = 'setup'",
            [invitation.nucleus_id],
          );
        }
        await recordAudit(client, {
          nucleusId: invitation.nucleus_id, actorUserId: user.id,
          entityType: "nucleus_member", entityId: user.id,
          action: "create", afterData: { email: invitation.email, role: invitation.role },
        });
        await client.query("COMMIT");
        return reply.code(201).send({ data: { user, role: invitation.role } });
      } catch (error) {
        await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          return reply.code(409).send({ error: "CONFLICT", message: "Este e-mail já possui cadastro ou o núcleo já tem um monitor ativo." });
        }
        throw error;
      } finally {
        client.release();
      }
    },
  );
}
