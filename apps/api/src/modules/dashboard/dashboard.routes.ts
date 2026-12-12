import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { pool } from "../../config/database.js";

interface DashboardQuery {
  nucleusId?: string;
  from?: string;
  to?: string;
}

interface DashboardScope {
  nucleusId: string | null;
  isAdmin: boolean;
}

const querySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    nucleusId: { type: "string", format: "uuid" },
    from: { type: "string", format: "date" },
    to: { type: "string", format: "date" },
  },
};

async function resolveScope(
  request: FastifyRequest<{ Querystring: DashboardQuery }>,
  reply: FastifyReply,
): Promise<DashboardScope | null> {
  await request.jwtVerify();

  const userResult = await pool.query<{ system_role: "admin" | "user" }>(
    "SELECT system_role FROM users WHERE id = $1 AND is_active = TRUE",
    [request.user.sub],
  );
  const user = userResult.rows[0];
  if (!user) {
    await reply.code(401).send({ error: "UNAUTHORIZED", message: "Usuário inexistente ou inativo." });
    return null;
  }

  if (user.system_role === "admin") {
    return { nucleusId: request.query.nucleusId ?? null, isAdmin: true };
  }

  const memberships = await pool.query<{ nucleus_id: string }>(
    `SELECT nm.nucleus_id
       FROM nucleus_members nm
       INNER JOIN nuclei n ON n.id = nm.nucleus_id AND n.is_active = TRUE
      WHERE nm.user_id = $1 AND nm.is_active = TRUE
      ORDER BY n.name ASC`,
    [request.user.sub],
  );

  if (request.query.nucleusId) {
    const hasAccess = memberships.rows.some((item) => item.nucleus_id === request.query.nucleusId);
    if (!hasAccess) {
      await reply.code(403).send({ error: "FORBIDDEN", message: "Você não possui acesso a este núcleo." });
      return null;
    }
    return { nucleusId: request.query.nucleusId, isAdmin: false };
  }

  if (memberships.rows.length === 0) {
    await reply.code(403).send({ error: "FORBIDDEN", message: "Usuário não possui vínculo ativo com um núcleo." });
    return null;
  }
  if (memberships.rows.length > 1) {
    await reply.code(400).send({ error: "NUCLEUS_REQUIRED", message: "Informe nucleusId para selecionar o núcleo do Dashboard." });
    return null;
  }

  return { nucleusId: memberships.rows[0].nucleus_id, isAdmin: false };
}

function dateRange(query: DashboardQuery): { from: string; to: string } {
  const now = new Date();
  const from = query.from ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const to = query.to ?? now.toISOString().slice(0, 10);
  return { from, to };
}

function scopeCondition(nucleusId: string | null, alias = "s"): { sql: string; values: unknown[] } {
  return nucleusId
    ? { sql: ` AND ${alias}.nucleus_id = $1`, values: [nucleusId] }
    : { sql: "", values: [] };
}

export async function dashboardRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: DashboardQuery }>(
    "/dashboard/summary",
    { schema: { querystring: querySchema } },
    async (request, reply) => {
      const scope = await resolveScope(request, reply);
      if (!scope) return;
      const { from, to } = dateRange(request.query);
      const values: unknown[] = [];
      const condition = scope.nucleusId ? " AND s.nucleus_id = $1" : "";
      if (scope.nucleusId) values.push(scope.nucleusId);

      const [nuclei, sectors, plants, species, activities, irrigation] = await Promise.all([
        scope.nucleusId
          ? pool.query("SELECT COUNT(*)::int AS total FROM nuclei WHERE id = $1 AND is_active = TRUE", [scope.nucleusId])
          : pool.query("SELECT COUNT(*)::int AS total FROM nuclei WHERE is_active = TRUE"),
        pool.query(`SELECT COUNT(*)::int AS total FROM sectors s WHERE s.is_active = TRUE${condition}`, values),
        pool.query(`SELECT COUNT(*)::int AS total FROM plants p INNER JOIN sectors s ON s.id = p.sector_id WHERE s.is_active = TRUE AND p.status <> 'removed'${condition}`, values),
        pool.query(`SELECT COUNT(DISTINCT p.species_id)::int AS total FROM plants p INNER JOIN sectors s ON s.id = p.sector_id WHERE s.is_active = TRUE AND p.status <> 'removed' AND p.species_id IS NOT NULL${condition}`, values),
        pool.query(`SELECT COUNT(*)::int AS total FROM care_activities ca INNER JOIN sectors s ON s.id = ca.sector_id WHERE s.is_active = TRUE AND ca.performed_at >= $1::date AND ca.performed_at < ($2::date + INTERVAL '1 day')${scope.nucleusId ? " AND s.nucleus_id = $3" : ""}`,
          scope.nucleusId ? [from, to, scope.nucleusId] : [from, to]),
        pool.query(`SELECT COUNT(*)::int AS total FROM sector_irrigation_settings ir INNER JOIN sectors s ON s.id = ir.sector_id WHERE s.is_active = TRUE${condition}`, values),
      ]);

      return reply.send({
        data: {
          scope: scope.nucleusId ? "nucleus" : "global",
          nucleusId: scope.nucleusId,
          period: { from, to },
          indicators: {
            nuclei: nuclei.rows[0].total,
            sectors: sectors.rows[0].total,
            plants: plants.rows[0].total,
            species: species.rows[0].total,
            activitiesInPeriod: activities.rows[0].total,
            sectorsWithIrrigationConfigured: irrigation.rows[0].total,
          },
        },
      });
    },
  );

  app.get<{ Querystring: DashboardQuery }>(
    "/dashboard/plants",
    { schema: { querystring: querySchema } },
    async (request, reply) => {
      const scope = await resolveScope(request, reply);
      if (!scope) return;

      if (!scope.nucleusId) {
        const result = await pool.query(
          `SELECT n.id AS "nucleusId", n.name AS "nucleusName",
                  COUNT(p.id)::int AS "plantCount"
             FROM nuclei n
             LEFT JOIN sectors s ON s.nucleus_id = n.id AND s.is_active = TRUE
             LEFT JOIN plants p ON p.sector_id = s.id AND p.status <> 'removed'
            WHERE n.is_active = TRUE
            GROUP BY n.id, n.name
            ORDER BY "plantCount" DESC, n.name ASC`,
        );
        return reply.send({ data: { scope: "global", byNucleus: result.rows } });
      }

      const [bySpecies, bySector, evolution] = await Promise.all([
        pool.query(
          `SELECT ps.id AS "speciesId", ps.common_name AS "commonName",
                  COUNT(p.id)::int AS total
             FROM plants p
             INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
             LEFT JOIN plant_species ps ON ps.id = p.species_id
            WHERE s.nucleus_id = $1 AND p.status <> 'removed'
            GROUP BY ps.id, ps.common_name
            ORDER BY total DESC, ps.common_name ASC NULLS LAST`,
          [scope.nucleusId],
        ),
        pool.query(
          `SELECT s.id AS "sectorId", s.name AS "sectorName",
                  COUNT(p.id)::int AS total
             FROM sectors s
             LEFT JOIN plants p ON p.sector_id = s.id AND p.status <> 'removed'
            WHERE s.nucleus_id = $1 AND s.is_active = TRUE
            GROUP BY s.id, s.name
            ORDER BY total DESC, s.name ASC`,
          [scope.nucleusId],
        ),
        pool.query(
          `SELECT TO_CHAR(DATE_TRUNC('month', p.created_at), 'YYYY-MM') AS month,
                  COUNT(*)::int AS total
             FROM plants p
             INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
            WHERE s.nucleus_id = $1 AND p.status <> 'removed'
            GROUP BY DATE_TRUNC('month', p.created_at)
            ORDER BY DATE_TRUNC('month', p.created_at)`,
          [scope.nucleusId],
        ),
      ]);

      return reply.send({ data: { scope: "nucleus", nucleusId: scope.nucleusId, bySpecies: bySpecies.rows, bySector: bySector.rows, evolution: evolution.rows } });
    },
  );

  app.get<{ Querystring: DashboardQuery }>(
    "/dashboard/activities",
    { schema: { querystring: querySchema } },
    async (request, reply) => {
      const scope = await resolveScope(request, reply);
      if (!scope) return;
      const { from, to } = dateRange(request.query);
      const values: unknown[] = [from, to];
      const nucleusFilter = scope.nucleusId ? " AND s.nucleus_id = $3" : "";
      if (scope.nucleusId) values.push(scope.nucleusId);

      const [recent, byType] = await Promise.all([
        pool.query(
          `SELECT ca.id, ca.activity_type AS "activityType", ca.title,
                  ca.description, ca.performed_at AS "performedAt",
                  s.id AS "sectorId", s.name AS "sectorName",
                  p.id AS "plantId", COALESCE(p.name, p.code) AS "plantName",
                  u.name AS "recordedBy"
             FROM care_activities ca
             INNER JOIN sectors s ON s.id = ca.sector_id AND s.is_active = TRUE
             LEFT JOIN plants p ON p.id = ca.plant_id
             LEFT JOIN users u ON u.id = ca.recorded_by_user_id
            WHERE ca.performed_at >= $1::date
              AND ca.performed_at < ($2::date + INTERVAL '1 day')${nucleusFilter}
            ORDER BY ca.performed_at DESC, ca.created_at DESC
            LIMIT 10`,
          values,
        ),
        pool.query(
          `SELECT ca.activity_type AS "activityType", COUNT(*)::int AS total
             FROM care_activities ca
             INNER JOIN sectors s ON s.id = ca.sector_id AND s.is_active = TRUE
            WHERE ca.performed_at >= $1::date
              AND ca.performed_at < ($2::date + INTERVAL '1 day')${nucleusFilter}
            GROUP BY ca.activity_type
            ORDER BY total DESC`,
          values,
        ),
      ]);

      return reply.send({ data: { scope: scope.nucleusId ? "nucleus" : "global", nucleusId: scope.nucleusId, period: { from, to }, recent: recent.rows, byType: byType.rows } });
    },
  );

  app.get<{ Querystring: DashboardQuery }>(
    "/dashboard/irrigation",
    { schema: { querystring: querySchema } },
    async (request, reply) => {
      const scope = await resolveScope(request, reply);
      if (!scope) return;
      const values: unknown[] = [];
      const condition = scope.nucleusId ? " AND s.nucleus_id = $1" : "";

      const [settings, plantStatus] = await Promise.all([
        pool.query(
          `SELECT ir.system_type AS "systemType", COUNT(*)::int AS total
             FROM sector_irrigation_settings ir
             INNER JOIN sectors s ON s.id = ir.sector_id AND s.is_active = TRUE
            WHERE 1=1${condition}
            GROUP BY ir.system_type ORDER BY total DESC`,
          scope.nucleusId ? [scope.nucleusId] : values,
        ),
        pool.query(
          `SELECT p.irrigation_status AS status, COUNT(*)::int AS total
             FROM plants p
             INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
            WHERE p.status <> 'removed'${condition}
            GROUP BY p.irrigation_status ORDER BY total DESC`,
          scope.nucleusId ? [scope.nucleusId] : values,
        ),
      ]);

      return reply.send({ data: { scope: scope.nucleusId ? "nucleus" : "global", nucleusId: scope.nucleusId, sectorsBySystem: settings.rows, plantsByIrrigationStatus: plantStatus.rows } });
    },
  );
}
