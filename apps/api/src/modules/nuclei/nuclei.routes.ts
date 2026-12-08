
import type { FastifyInstance } from "fastify";
import { pool } from "../../config/database.js";
import { requireAdmin } from "../../security/authenticate.js";

interface NucleusRow {
  id: string;
  name: string;
  slug: string;
  city: string;
  state: string;
  description: string | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

interface CreateNucleusBody {
  name: string;
  slug: string;
  city: string;
  state: string;
  description?: string;
  monitorUserId: string;
}

export async function nucleiRoutes(app: FastifyInstance): Promise<void> {
  app.get("/nuclei", async (_request, reply) => {
    const result = await pool.query<NucleusRow>(
      `SELECT id, name, slug, city, state, description,
              is_active, created_at, updated_at
         FROM nuclei
        WHERE is_active = TRUE
        ORDER BY name ASC`,
    );

    return reply.send({
      data: result.rows,
      total: result.rowCount ?? result.rows.length,
    });
  });

  app.post<{ Body: CreateNucleusBody }>(
    "/nuclei",
    {
      preHandler: requireAdmin,
      schema: {
        body: {
          type: "object",
          required: ["name", "slug", "city", "state", "monitorUserId"],
          additionalProperties: false,
          properties: {
            name: { type: "string", minLength: 2, maxLength: 160 },
            slug: {
              type: "string",
              minLength: 2,
              maxLength: 100,
              pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
            },
            city: { type: "string", minLength: 2, maxLength: 120 },
            state: {
              type: "string",
              minLength: 2,
              maxLength: 2,
            },
            description: { type: "string", maxLength: 2000 },
            monitorUserId: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (request, reply) => {
      const {
        name,
        slug,
        city,
        state,
        description,
        monitorUserId,
      } = request.body;

      const client = await pool.connect();

      try {
        await client.query("BEGIN");

        const monitor = await client.query(
          `SELECT id
             FROM users
            WHERE id = $1
              AND is_active = TRUE
            FOR SHARE`,
          [monitorUserId],
        );

        if (monitor.rowCount === 0) {
          await client.query("ROLLBACK");
          return reply.code(400).send({
            error: "INVALID_MONITOR",
            message: "O monitor informado não existe ou está inativo.",
          });
        }

        const nucleusResult = await client.query<NucleusRow>(
          `INSERT INTO nuclei (name, slug, city, state, description)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, name, slug, city, state, description,
                     is_active, created_at, updated_at`,
          [name.trim(), slug, city.trim(), state.toUpperCase(), description ?? null],
        );

        const nucleus = nucleusResult.rows[0];

        await client.query(
          `INSERT INTO nucleus_members (nucleus_id, user_id, role)
           VALUES ($1, $2, 'monitor')`,
          [nucleus.id, monitorUserId],
        );

        await client.query("COMMIT");

        return reply.code(201).send({
          data: nucleus,
          monitor: {
            userId: monitorUserId,
            role: "monitor",
          },
        });
      } catch (error) {
        await client.query("ROLLBACK");

        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "23505"
        ) {
          return reply.code(409).send({
            error: "CONFLICT",
            message: "Já existe um núcleo com esse identificador.",
          });
        }

        request.log.error(error);
        return reply.code(500).send({
          error: "INTERNAL_SERVER_ERROR",
          message: "Não foi possível cadastrar o núcleo.",
        });
      } finally {
        client.release();
      }
    },
  );
}
