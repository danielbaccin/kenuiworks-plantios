import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { pool } from "../../config/database.js";

interface ReportsQuery { nucleusId?: string; from?: string; to?: string }
interface ReportScope { nucleusId: string | null }

const querySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    nucleusId: { type: "string", format: "uuid" },
    from: { type: "string", format: "date" },
    to: { type: "string", format: "date" },
  },
};

async function resolveReportScope(
  request: FastifyRequest<{ Querystring: ReportsQuery }>,
  reply: FastifyReply,
): Promise<ReportScope | null> {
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
  if (user.system_role === "admin") return { nucleusId: request.query.nucleusId ?? null };

  const memberships = await pool.query<{ nucleus_id: string }>(
    `SELECT nm.nucleus_id
       FROM nucleus_members nm
       INNER JOIN nuclei n ON n.id = nm.nucleus_id AND n.is_active = TRUE
      WHERE nm.user_id = $1 AND nm.is_active = TRUE
      ORDER BY n.name ASC`,
    [request.user.sub],
  );
  if (request.query.nucleusId) {
    if (!memberships.rows.some((item) => item.nucleus_id === request.query.nucleusId)) {
      await reply.code(403).send({ error: "FORBIDDEN", message: "Você não possui acesso a este núcleo." });
      return null;
    }
    return { nucleusId: request.query.nucleusId };
  }
  if (memberships.rows.length === 0) {
    await reply.code(403).send({ error: "FORBIDDEN", message: "Usuário não possui vínculo ativo com um núcleo." });
    return null;
  }
  if (memberships.rows.length > 1) {
    await reply.code(400).send({ error: "NUCLEUS_REQUIRED", message: "Informe nucleusId para selecionar o núcleo do relatório." });
    return null;
  }
  return { nucleusId: memberships.rows[0].nucleus_id };
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '""';
  let text = value instanceof Date ? value.toISOString() : String(value);
  // Neutraliza fórmulas ao abrir CSV em planilhas.
  if (/^[=+@]/.test(text) || /^\s*-[0-9]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function csv(rows: unknown[][]): string {
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(";")).join("\r\n");
}

function dateRange(query: ReportsQuery): { from: string; to: string } | null {
  const now = new Date();
  const from = query.from ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const to = query.to ?? now.toISOString().slice(0, 10);
  if (from > to) return null;
  return { from, to };
}

function sendCsv(reply: FastifyReply, filename: string, rows: unknown[][]) {
  return reply
    .header("Content-Type", "text/csv; charset=utf-8")
    .header("Content-Disposition", `attachment; filename="${filename}"`)
    .send(csv(rows));
}

export async function reportsRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: ReportsQuery }>("/reports/plants.csv", { schema: { querystring: querySchema } }, async (request, reply) => {
    const scope = await resolveReportScope(request, reply);
    if (!scope) return;
    const range = dateRange(request.query);
    if (!range) return reply.code(400).send({ error: "INVALID_DATE_RANGE", message: "A data inicial deve ser anterior ou igual à data final." });
    const result = await pool.query(
      `SELECT n.name AS nucleus, s.name AS sector, COALESCE(ps.common_name, 'Não identificada') AS species,
              COALESCE(p.name, p.code, 'Sem identificação') AS plant, p.code, p.status,
              p.irrigation_status, p.planted_at, p.created_at, p.updated_at
         FROM plants p
         INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
         INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
         LEFT JOIN plant_species ps ON ps.id = p.species_id
        WHERE ($1::uuid IS NULL OR s.nucleus_id = $1)
          AND p.status <> 'removed'
          AND p.planted_at >= $2::date AND p.planted_at < ($3::date + INTERVAL '1 day')
        ORDER BY n.name, s.name, p.created_at DESC`,
      [scope.nucleusId, range.from, range.to],
    );
    const rows: unknown[][] = [["Núcleo", "Setor", "Espécie", "Planta", "Código", "Status", "Irrigação", "Plantada em", "Cadastrada em", "Atualizada em"],
      ...result.rows.map((r) => [r.nucleus, r.sector, r.species, r.plant, r.code, r.status, r.irrigation_status, r.planted_at, r.created_at, r.updated_at])];
    return sendCsv(reply, "relatorio-plantios.csv", rows);
  });

  app.get<{ Querystring: ReportsQuery }>("/reports/activities.csv", { schema: { querystring: querySchema } }, async (request, reply) => {
    const scope = await resolveReportScope(request, reply);
    if (!scope) return;
    const range = dateRange(request.query);
    if (!range) return reply.code(400).send({ error: "INVALID_DATE_RANGE", message: "A data inicial deve ser anterior ou igual à data final." });
    const result = await pool.query(
      `SELECT n.name AS nucleus, s.name AS sector, COALESCE(p.name, p.code, 'Atividade do setor') AS plant,
              ca.activity_type, ca.title, ca.description, ca.performed_at, ca.performed_by,
              u.name AS recorded_by, ca.recorded_at
         FROM care_activities ca
         INNER JOIN sectors s ON s.id = ca.sector_id AND s.is_active = TRUE
         INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
         LEFT JOIN plants p ON p.id = ca.plant_id
         LEFT JOIN users u ON u.id = ca.recorded_by_user_id
        WHERE ($1::uuid IS NULL OR s.nucleus_id = $1)
          AND ca.performed_at >= $2::date AND ca.performed_at < ($3::date + INTERVAL '1 day')
        ORDER BY ca.performed_at DESC, n.name, s.name`,
      [scope.nucleusId, range.from, range.to],
    );
    const rows: unknown[][] = [["Núcleo", "Setor", "Planta", "Tipo", "Título", "Descrição", "Realizada em", "Realizada por", "Registrada por", "Registrada em"],
      ...result.rows.map((r) => [r.nucleus, r.sector, r.plant, r.activity_type, r.title, r.description, r.performed_at, r.performed_by, r.recorded_by, r.recorded_at])];
    return sendCsv(reply, "relatorio-atividades.csv", rows);
  });

  app.get<{ Querystring: ReportsQuery }>("/reports/irrigation.csv", { schema: { querystring: querySchema } }, async (request, reply) => {
    const scope = await resolveReportScope(request, reply);
    if (!scope) return;
    const result = await pool.query(
      `SELECT n.name AS nucleus, s.name AS sector, 'Sistema do setor'::text AS record_type,
              ir.system_type::text AS irrigation, ir.frequency_per_week::text AS frequency, NULL::text AS plant, NULL::text AS status
         FROM sector_irrigation_settings ir
         INNER JOIN sectors s ON s.id = ir.sector_id AND s.is_active = TRUE
         INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
        WHERE ($1::uuid IS NULL OR s.nucleus_id = $1)
        UNION ALL
       SELECT n.name, s.name, 'Status da planta'::text,
              p.irrigation_status::text, NULL::text, COALESCE(p.name, p.code, 'Sem identificação'), p.status::text
         FROM plants p
         INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
         INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
        WHERE ($1::uuid IS NULL OR s.nucleus_id = $1) AND p.status <> 'removed'
        ORDER BY 1, 2, 3, 6`,
      [scope.nucleusId],
    );
    const rows: unknown[][] = [["Núcleo", "Setor", "Registro", "Irrigação", "Frequência", "Planta", "Status da planta"],
      ...result.rows.map((r) => [r.nucleus, r.sector, r.record_type, r.irrigation, r.frequency, r.plant, r.status])];
    return sendCsv(reply, "relatorio-irrigacao.csv", rows);
  });

  app.get<{ Querystring: ReportsQuery }>("/reports/analytics", { schema: { querystring: querySchema } }, async (request, reply) => {
    const scope = await resolveReportScope(request, reply);
    if (!scope) return;
    const range = dateRange(request.query);
    if (!range) return reply.code(400).send({ error: "INVALID_DATE_RANGE", message: "A data inicial deve ser anterior ou igual à data final." });
    const nucleusId = scope.nucleusId;
    const [summary, plantStatus, evolution, bySector, careActivities, sectorActivities, irrigation] = await Promise.all([
      pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM plants p JOIN sectors s ON s.id=p.sector_id WHERE s.is_active=TRUE AND p.status <> 'removed' AND ($1::uuid IS NULL OR s.nucleus_id=$1)) AS "totalPlants",
           (SELECT COUNT(*)::int FROM plants p JOIN sectors s ON s.id=p.sector_id WHERE s.is_active=TRUE AND p.status <> 'removed' AND p.planted_at >= $2::date AND p.planted_at < ($3::date + INTERVAL '1 day') AND ($1::uuid IS NULL OR s.nucleus_id=$1)) AS "plantedInPeriod",
           (SELECT COUNT(*)::int FROM care_activities ca JOIN sectors s ON s.id=ca.sector_id WHERE s.is_active=TRUE AND ca.performed_at >= $2::date AND ca.performed_at < ($3::date + INTERVAL '1 day') AND ($1::uuid IS NULL OR s.nucleus_id=$1)) AS "careActivities",
           (SELECT COUNT(*)::int FROM sector_activities sa JOIN sectors s ON s.id=sa.sector_id WHERE s.is_active=TRUE AND sa.performed_at >= $2::date AND sa.performed_at < ($3::date + INTERVAL '1 day') AND ($1::uuid IS NULL OR sa.nucleus_id=$1)) AS "collectiveActivities",
           (SELECT COUNT(*)::int FROM sectors s WHERE s.is_active=TRUE AND ($1::uuid IS NULL OR s.nucleus_id=$1)) AS "totalSectors"`,
        [nucleusId, range.from, range.to],
      ),
      pool.query(
        `SELECT p.status, COUNT(*)::int AS total
           FROM plants p JOIN sectors s ON s.id=p.sector_id AND s.is_active=TRUE
          WHERE p.status <> 'removed' AND ($1::uuid IS NULL OR s.nucleus_id=$1)
          GROUP BY p.status ORDER BY total DESC`,
        [nucleusId],
      ),
      pool.query(
        `SELECT TO_CHAR(DATE_TRUNC('month', p.planted_at), 'YYYY-MM') AS month, COUNT(*)::int AS total
           FROM plants p JOIN sectors s ON s.id=p.sector_id AND s.is_active=TRUE
          WHERE p.status <> 'removed' AND p.planted_at IS NOT NULL
            AND p.planted_at >= ($2::date - INTERVAL '5 months') AND p.planted_at < ($3::date + INTERVAL '1 day')
            AND ($1::uuid IS NULL OR s.nucleus_id=$1)
          GROUP BY DATE_TRUNC('month', p.planted_at) ORDER BY DATE_TRUNC('month', p.planted_at)`,
        [nucleusId, range.from, range.to],
      ),
      pool.query(
        `SELECT s.id AS "sectorId", s.name AS "sectorName", COUNT(p.id)::int AS total
           FROM sectors s LEFT JOIN plants p ON p.sector_id=s.id AND p.status <> 'removed'
          WHERE s.is_active=TRUE AND ($1::uuid IS NULL OR s.nucleus_id=$1)
          GROUP BY s.id,s.name ORDER BY total DESC,s.name ASC LIMIT 12`,
        [nucleusId],
      ),
      pool.query(
        `SELECT ca.activity_type AS "activityType", COUNT(*)::int AS total
           FROM care_activities ca JOIN sectors s ON s.id=ca.sector_id AND s.is_active=TRUE
          WHERE ca.performed_at >= $2::date AND ca.performed_at < ($3::date + INTERVAL '1 day')
            AND ($1::uuid IS NULL OR s.nucleus_id=$1)
          GROUP BY ca.activity_type ORDER BY total DESC`,
        [nucleusId, range.from, range.to],
      ),
      pool.query(
        `SELECT sa.activity_type AS "activityType", COUNT(*)::int AS total
           FROM sector_activities sa JOIN sectors s ON s.id=sa.sector_id AND s.is_active=TRUE
          WHERE sa.performed_at >= $2::date AND sa.performed_at < ($3::date + INTERVAL '1 day')
            AND ($1::uuid IS NULL OR sa.nucleus_id=$1)
          GROUP BY sa.activity_type ORDER BY total DESC`,
        [nucleusId, range.from, range.to],
      ),
      pool.query(
        `SELECT p.irrigation_status AS status, COUNT(*)::int AS total
           FROM plants p JOIN sectors s ON s.id=p.sector_id AND s.is_active=TRUE
          WHERE p.status <> 'removed' AND ($1::uuid IS NULL OR s.nucleus_id=$1)
          GROUP BY p.irrigation_status ORDER BY total DESC`,
        [nucleusId],
      ),
    ]);
    return reply.send({ data: {
      scope: nucleusId ? "nucleus" : "global",
      nucleusId,
      period: range,
      summary: summary.rows[0],
      plantStatus: plantStatus.rows,
      evolution: evolution.rows,
      bySector: bySector.rows,
      careActivities: careActivities.rows,
      sectorActivities: sectorActivities.rows,
      irrigation: irrigation.rows,
    } });
  });

}
