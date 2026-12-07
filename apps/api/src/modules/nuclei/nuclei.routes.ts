import type { FastifyInstance } from "fastify";
import { pool } from "../../config/database.js";

type NucleusRow = {
  id: string;
  name: string;
  slug: string;
  city: string;
  state: string;
  description: string | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
};

export async function nucleiRoutes(app: FastifyInstance): Promise<void> {
  app.get("/nuclei", async (_request, reply) => {
    const result = await pool.query<NucleusRow>(
      `SELECT
         id,
         name,
         slug,
         city,
         state,
         description,
         is_active,
         created_at,
         updated_at
       FROM nuclei
       WHERE is_active = TRUE
       ORDER BY name ASC`,
    );

    return reply.send({
      data: result.rows,
      total: result.rowCount ?? result.rows.length,
    });
  });
}
