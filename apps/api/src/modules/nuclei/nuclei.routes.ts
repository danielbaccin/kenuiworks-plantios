import type { FastifyInstance } from "fastify";
import { pool } from "../../config/database.js";
import { requireAdmin } from "../../security/authenticate.js";

interface NucleusRow {
  id: string; name: string; slug: string; city: string; state: string;
  description: string | null; status: "setup" | "active" | "inactive";
  is_active: boolean; created_at: Date; updated_at: Date;
}
interface CreateNucleusBody {
  name: string; slug: string; city: string; state: string;
  description?: string; monitorUserId?: string;
}

export async function nucleiRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { includeSetup?: string } }>(
    "/nuclei",
    { schema: { querystring: { type: "object", additionalProperties: false, properties: { includeSetup: { type: "string", enum: ["true", "false"] } } } } },
    async (request, reply) => {
      await request.jwtVerify();
      const user = await pool.query<{ system_role: "admin" | "user" }>(
        "SELECT system_role FROM users WHERE id = $1 AND is_active = TRUE", [request.user.sub],
      );
      if (!user.rowCount) return reply.code(401).send({ error: "UNAUTHORIZED", message: "Usuário inexistente ou inativo." });
      const includeSetup = request.query.includeSetup === "true";
      if (includeSetup && user.rows[0].system_role !== "admin") {
        return reply.code(403).send({ error: "FORBIDDEN", message: "Somente o administrador pode consultar todos os núcleos." });
      }
      const result = await pool.query<NucleusRow>(
        `SELECT n.id, n.name, n.slug, n.city, n.state, n.description, n.status,
                n.is_active, n.created_at, n.updated_at,
                (SELECT u.name FROM nucleus_members nm INNER JOIN users u ON u.id = nm.user_id
                 WHERE nm.nucleus_id = n.id AND nm.role = 'monitor' AND nm.is_active = TRUE LIMIT 1) AS monitor_name,
                (SELECT ti.email FROM team_invitations ti
                 WHERE ti.nucleus_id = n.id AND ti.role = 'monitor'
                   AND ti.accepted_at IS NULL AND ti.expires_at > NOW()
                 ORDER BY ti.created_at DESC LIMIT 1) AS pending_monitor_email
           FROM nuclei n
          WHERE n.is_active = TRUE AND ($1::boolean OR n.status = 'active')
          ORDER BY n.name ASC`,
        [includeSetup && user.rows[0].system_role === "admin"],
      );
      return reply.send({ data: result.rows, total: result.rowCount ?? result.rows.length });
    },
  );

  app.patch<{ Params: { nucleusId: string }; Body: { status: "active" | "inactive" } }>(
    "/nuclei/:nucleusId/status",
    {
      preHandler: requireAdmin,
      schema: {
        params: { type: "object", required: ["nucleusId"], properties: { nucleusId: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["status"], additionalProperties: false, properties: { status: { type: "string", enum: ["active", "inactive"] } } },
      },
    },
    async (request, reply) => {
      const { nucleusId } = request.params;
      const { status } = request.body;
      const updated = await pool.query(
        `UPDATE nuclei SET status = $2, updated_at = NOW()
          WHERE id = $1 AND is_active = TRUE
            AND (status = 'active' OR status = 'inactive')
          RETURNING id, name, status`,
        [nucleusId, status],
      );
      if (!updated.rowCount) {
        return reply.code(404).send({ error: "NOT_FOUND", message: "Núcleo não encontrado ou ainda está em configuração." });
      }
      return reply.send({ data: updated.rows[0] });
    },
  );

  app.post<{ Body: CreateNucleusBody }>(
    "/nuclei",
    {
      preHandler: requireAdmin,
      schema: {
        body: {
          type: "object", required: ["name", "slug", "city", "state"], additionalProperties: false,
          properties: {
            name: { type: "string", minLength: 2, maxLength: 160 },
            slug: { type: "string", minLength: 2, maxLength: 100, pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" },
            city: { type: "string", minLength: 2, maxLength: 120 },
            state: { type: "string", minLength: 2, maxLength: 2 },
            description: { type: "string", maxLength: 2000 },
            monitorUserId: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (request, reply) => {
      const { name, slug, city, state, description, monitorUserId } = request.body;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        if (monitorUserId) {
          const monitor = await client.query("SELECT id FROM users WHERE id = $1 AND is_active = TRUE FOR SHARE", [monitorUserId]);
          if (!monitor.rowCount) {
            await client.query("ROLLBACK");
            return reply.code(400).send({ error: "INVALID_MONITOR", message: "O monitor informado não existe ou está inativo." });
          }
        }
        const created = await client.query<NucleusRow>(
          `INSERT INTO nuclei (name, slug, city, state, description, status)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, name, slug, city, state, description, status, is_active, created_at, updated_at`,
          [name.trim(), slug, city.trim(), state.toUpperCase(), description?.trim() || null, monitorUserId ? "active" : "setup"],
        );
        const nucleus = created.rows[0];
        if (monitorUserId) await client.query(
          "INSERT INTO nucleus_members (nucleus_id, user_id, role) VALUES ($1, $2, 'monitor')",
          [nucleus.id, monitorUserId],
        );
        await client.query("COMMIT");
        return reply.code(201).send({ data: nucleus, monitor: monitorUserId ? { userId: monitorUserId, role: "monitor" } : null });
      } catch (error) {
        await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          return reply.code(409).send({ error: "CONFLICT", message: "Já existe um núcleo com esse identificador." });
        }
        request.log.error(error);
        return reply.code(500).send({ error: "INTERNAL_SERVER_ERROR", message: "Não foi possível cadastrar o núcleo." });
      } finally { client.release(); }
    },
  );
}
