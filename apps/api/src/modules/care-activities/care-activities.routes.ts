import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { pool } from "../../config/database.js";
import { checkNucleusAccess } from "../../security/authorization.js";

type ActivityType = "planting" | "watering" | "fertilization" | "pruning" | "inspection" | "maintenance" | "photo" | "other";

interface ActivityBody {
  sectorId: string;
  plantId?: string | null;
  activityType: ActivityType;
  title: string;
  description?: string | null;
  performedAt: string;
  performedBy?: string | null;
}

interface ActivityRow {
  id: string;
  nucleus_id: string;
  sector_id: string;
  plant_id: string | null;
  activity_type: ActivityType;
  title: string;
  description: string | null;
  performed_at: Date;
  performed_by: string | null;
  recorded_at: Date;
  recorded_by_user_id: string;
  created_at: Date;
  updated_at: Date;
}

const activityFields = `
  ca.id, s.nucleus_id, ca.sector_id, ca.plant_id, ca.activity_type,
  ca.title, ca.description, ca.performed_at, ca.performed_by,
  ca.recorded_at, ca.recorded_by_user_id, ca.created_at, ca.updated_at
`;

const activityProperties = {
  sectorId: { type: "string", format: "uuid" },
  plantId: { anyOf: [{ type: "string", format: "uuid" }, { type: "null" }] },
  activityType: { type: "string", enum: ["planting", "watering", "fertilization", "pruning", "inspection", "maintenance", "photo", "other"] },
  title: { type: "string", minLength: 2, maxLength: 180 },
  description: { type: ["string", "null"], maxLength: 5000 },
  performedAt: { type: "string", format: "date-time" },
  performedBy: { type: ["string", "null"], maxLength: 240 },
};

async function recordActivityAudit(
  client: PoolClient,
  data: { nucleusId: string; actorUserId: string; activityId: string; action: "create" | "update"; beforeData: ActivityRow | null; afterData: ActivityRow },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (nucleus_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
     VALUES ($1, $2, 'care_activity', $3, $4, $5, $6)`,
    [data.nucleusId, data.actorUserId, data.activityId, data.action, data.beforeData, data.afterData],
  );
}

async function findActivity(id: string): Promise<ActivityRow | null> {
  const result = await pool.query<ActivityRow>(
    `SELECT ${activityFields}
       FROM care_activities ca
       INNER JOIN sectors s ON s.id = ca.sector_id AND s.is_active = TRUE
       INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
      WHERE ca.id = $1
      LIMIT 1`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function careActivitiesRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { nucleusId: string }; Querystring: { sectorId?: string; plantId?: string; activityType?: ActivityType } }>(
    "/nuclei/:nucleusId/activities",
    {
      schema: {
        params: { type: "object", required: ["nucleusId"], properties: { nucleusId: { type: "string", format: "uuid" } } },
        querystring: {
          type: "object", additionalProperties: false,
          properties: {
            sectorId: { type: "string", format: "uuid" },
            plantId: { type: "string", format: "uuid" },
            activityType: { type: "string", enum: ["planting", "watering", "fertilization", "pruning", "inspection", "maintenance", "photo", "other"] },
          },
        },
      },
    },
    async (request, reply) => {
      const { nucleusId } = request.params;
      const allowed = await checkNucleusAccess(request, reply, nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;

      const result = await pool.query<ActivityRow>(
        `SELECT ${activityFields}
           FROM care_activities ca
           INNER JOIN sectors s ON s.id = ca.sector_id
           INNER JOIN nuclei n ON n.id = s.nucleus_id
          WHERE s.nucleus_id = $1 AND s.is_active = TRUE AND n.is_active = TRUE
            AND ($2::uuid IS NULL OR ca.sector_id = $2)
            AND ($3::uuid IS NULL OR ca.plant_id = $3)
            AND ($4::varchar IS NULL OR ca.activity_type = $4)
          ORDER BY ca.performed_at DESC, ca.created_at DESC`,
        [nucleusId, request.query.sectorId ?? null, request.query.plantId ?? null, request.query.activityType ?? null],
      );
      return reply.send({ data: result.rows, total: result.rowCount ?? 0 });
    },
  );

  app.post<{ Params: { nucleusId: string }; Body: ActivityBody }>(
    "/nuclei/:nucleusId/activities",
    {
      schema: {
        params: { type: "object", required: ["nucleusId"], properties: { nucleusId: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["sectorId", "activityType", "title", "performedAt"], additionalProperties: false, properties: activityProperties },
      },
    },
    async (request, reply) => {
      const { nucleusId } = request.params;
      const allowed = await checkNucleusAccess(request, reply, nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;

      const client = await pool.connect();
      let transactionStarted = false;
      try {
        await client.query("BEGIN");
        transactionStarted = true;

        const sector = await client.query(
          `SELECT 1 FROM sectors
            WHERE id = $1 AND nucleus_id = $2 AND is_active = TRUE
            FOR SHARE`,
          [request.body.sectorId, nucleusId],
        );
        if (!sector.rowCount) {
          await client.query("ROLLBACK"); transactionStarted = false;
          return reply.code(400).send({ error: "INVALID_SECTOR", message: "O setor informado não existe, está inativo ou não pertence a este núcleo." });
        }

        if (request.body.plantId) {
          const plant = await client.query(
            `SELECT 1 FROM plants
              WHERE id = $1 AND sector_id = $2 AND status <> 'removed'
              FOR SHARE`,
            [request.body.plantId, request.body.sectorId],
          );
          if (!plant.rowCount) {
            await client.query("ROLLBACK"); transactionStarted = false;
            return reply.code(400).send({ error: "INVALID_PLANT", message: "A planta informada não existe, foi removida ou não pertence ao setor." });
          }
        }

        const inserted = await client.query<ActivityRow>(
          `INSERT INTO care_activities
             (sector_id, plant_id, activity_type, title, description, performed_at, performed_by, recorded_by_user_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, NULL::uuid AS nucleus_id, sector_id, plant_id, activity_type, title, description,
                     performed_at, performed_by, recorded_at, recorded_by_user_id, created_at, updated_at`,
          [request.body.sectorId, request.body.plantId ?? null, request.body.activityType, request.body.title.trim(),
           request.body.description ?? null, request.body.performedAt, request.body.performedBy?.trim() || null, request.user.sub],
        );
        const activity = inserted.rows[0];
        activity.nucleus_id = nucleusId;
        await recordActivityAudit(client, { nucleusId, actorUserId: request.user.sub, activityId: activity.id, action: "create", beforeData: null, afterData: activity });
        await client.query("COMMIT"); transactionStarted = false;
        return reply.code(201).send({ data: activity });
      } catch (error) {
        if (transactionStarted) await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    "/activities/:id",
    { schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();
      const activity = await findActivity(request.params.id);
      if (!activity) return reply.code(404).send({ error: "NOT_FOUND", message: "Atividade não encontrada." });
      const allowed = await checkNucleusAccess(request, reply, activity.nucleus_id, ["monitor", "collaborator"]);
      if (!allowed) return;
      return reply.send({ data: activity });
    },
  );

  app.put<{ Params: { id: string }; Body: ActivityBody }>(
    "/activities/:id",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["sectorId", "activityType", "title", "performedAt"], additionalProperties: false, properties: activityProperties },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const client = await pool.connect();
      let transactionStarted = false;
      try {
        await client.query("BEGIN"); transactionStarted = true;
        const existing = await client.query<ActivityRow>(
          `SELECT ${activityFields}
             FROM care_activities ca
             INNER JOIN sectors s ON s.id = ca.sector_id
             INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
            WHERE ca.id = $1 AND s.is_active = TRUE
            FOR UPDATE OF ca`,
          [request.params.id],
        );
        const before = existing.rows[0];
        if (!before) {
          await client.query("ROLLBACK"); transactionStarted = false;
          return reply.code(404).send({ error: "NOT_FOUND", message: "Atividade não encontrada." });
        }

        const allowed = await checkNucleusAccess(request, reply, before.nucleus_id, ["monitor"]);
        if (!allowed) {
          await client.query("ROLLBACK"); transactionStarted = false;
          return;
        }

        const sector = await client.query(
          "SELECT 1 FROM sectors WHERE id=$1 AND nucleus_id=$2 AND is_active=TRUE",
          [request.body.sectorId, before.nucleus_id],
        );
        if (!sector.rowCount) {
          await client.query("ROLLBACK"); transactionStarted = false;
          return reply.code(400).send({ error: "INVALID_SECTOR", message: "O setor informado não existe, está inativo ou não pertence a este núcleo." });
        }
        if (request.body.plantId) {
          const plant = await client.query(
            "SELECT 1 FROM plants WHERE id=$1 AND sector_id=$2 AND status <> 'removed'",
            [request.body.plantId, request.body.sectorId],
          );
          if (!plant.rowCount) {
            await client.query("ROLLBACK"); transactionStarted = false;
            return reply.code(400).send({ error: "INVALID_PLANT", message: "A planta informada não existe, foi removida ou não pertence ao setor." });
          }
        }

        const updated = await client.query<ActivityRow>(
          `UPDATE care_activities
              SET sector_id=$2, plant_id=$3, activity_type=$4, title=$5, description=$6,
                  performed_at=$7, performed_by=$8, updated_at=NOW()
            WHERE id=$1
            RETURNING id, NULL::uuid AS nucleus_id, sector_id, plant_id, activity_type, title, description,
                      performed_at, performed_by, recorded_at, recorded_by_user_id, created_at, updated_at`,
          [before.id, request.body.sectorId, request.body.plantId ?? null, request.body.activityType, request.body.title.trim(),
           request.body.description ?? null, request.body.performedAt, request.body.performedBy?.trim() || null],
        );
        const after = updated.rows[0]; after.nucleus_id = before.nucleus_id;
        await recordActivityAudit(client, { nucleusId: before.nucleus_id, actorUserId: request.user.sub, activityId: before.id, action: "update", beforeData: before, afterData: after });
        await client.query("COMMIT"); transactionStarted = false;
        return reply.send({ data: after });
      } catch (error) {
        if (transactionStarted) await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  );
}
