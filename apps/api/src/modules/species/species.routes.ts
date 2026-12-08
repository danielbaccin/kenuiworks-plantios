import type { FastifyInstance } from "fastify";
import { pool } from "../../config/database.js";
import { requireAdmin } from "../../security/authenticate.js";

type SpeciesCategory = "main" | "companion" | "other";

interface SpeciesRow {
  id: string;
  common_name: string;
  scientific_name: string | null;
  category: SpeciesCategory;
  description: string | null;
  created_at: Date;
  updated_at: Date;
}

interface SpeciesBody {
  commonName: string;
  scientificName?: string | null;
  category: SpeciesCategory;
  description?: string | null;
}

const fields = "id, common_name, scientific_name, category, description, created_at, updated_at";
const properties = {
  commonName: { type: "string", minLength: 2, maxLength: 160 },
  scientificName: { type: ["string", "null"], maxLength: 200 },
  category: { type: "string", enum: ["main", "companion", "other"] },
  description: { type: ["string", "null"], maxLength: 2000 },
};

async function ensureActiveUser(userId: string): Promise<boolean> {
  const result = await pool.query(
    "SELECT 1 FROM users WHERE id = $1 AND is_active = TRUE",
    [userId],
  );
  return result.rowCount !== 0;
}

export async function speciesRoutes(app: FastifyInstance): Promise<void> {
  app.get("/plant-species", async (request, reply) => {
    await request.jwtVerify();
    if (!(await ensureActiveUser(request.user.sub))) {
      return reply.code(401).send({ error: "UNAUTHORIZED", message: "Usuário inexistente ou inativo." });
    }

    const result = await pool.query<SpeciesRow>(
      `SELECT ${fields} FROM plant_species ORDER BY common_name ASC`,
    );
    return reply.send({ data: result.rows, total: result.rowCount ?? 0 });
  });

  app.post<{ Body: SpeciesBody }>(
    "/plant-species",
    {
      preHandler: requireAdmin,
      schema: {
        body: {
          type: "object",
          required: ["commonName", "category"],
          additionalProperties: false,
          properties,
        },
      },
    },
    async (request, reply) => {
      const body = request.body;
      try {
        const result = await pool.query<SpeciesRow>(
          `INSERT INTO plant_species (common_name, scientific_name, category, description)
           VALUES ($1, $2, $3, $4) RETURNING ${fields}`,
          [body.commonName.trim(), body.scientificName?.trim() || null, body.category, body.description ?? null],
        );
        return reply.code(201).send({ data: result.rows[0] });
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          return reply.code(409).send({ error: "CONFLICT", message: "Já existe uma espécie com esse nome e nome científico." });
        }
        throw error;
      }
    },
  );

  app.put<{ Params: { id: string }; Body: SpeciesBody }>(
    "/plant-species/:id",
    {
      preHandler: requireAdmin,
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["commonName", "category"], additionalProperties: false, properties },
      },
    },
    async (request, reply) => {
      const body = request.body;
      try {
        const result = await pool.query<SpeciesRow>(
          `UPDATE plant_species
              SET common_name = $2, scientific_name = $3, category = $4,
                  description = $5, updated_at = NOW()
            WHERE id = $1 RETURNING ${fields}`,
          [request.params.id, body.commonName.trim(), body.scientificName?.trim() || null, body.category, body.description ?? null],
        );
        if (!result.rows[0]) {
          return reply.code(404).send({ error: "NOT_FOUND", message: "Espécie não encontrada." });
        }
        return reply.send({ data: result.rows[0] });
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          return reply.code(409).send({ error: "CONFLICT", message: "Já existe uma espécie com esse nome e nome científico." });
        }
        throw error;
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/plant-species/:id",
    {
      preHandler: requireAdmin,
      schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } },
    },
    async (request, reply) => {
      try {
        const result = await pool.query("DELETE FROM plant_species WHERE id = $1 RETURNING id", [request.params.id]);
        if (!result.rowCount) {
          return reply.code(404).send({ error: "NOT_FOUND", message: "Espécie não encontrada." });
        }
        return reply.code(204).send();
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23503") {
          return reply.code(409).send({ error: "SPECIES_IN_USE", message: "Não é possível excluir uma espécie vinculada a plantas." });
        }
        throw error;
      }
    },
  );
}
