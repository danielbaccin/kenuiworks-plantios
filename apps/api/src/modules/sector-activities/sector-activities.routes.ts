import type { FastifyInstance } from "fastify";
import { pool } from "../../config/database.js";
import { checkNucleusAccess } from "../../security/authorization.js";

const activityTypes = [
  "cleaning",
  "fertilization",
  "irrigation_maintenance",
  "planting",
  "pruning",
  "repair",
  "mutirao",
  "other",
] as const;

type ActivityBody = {
  sectorId: string;
  activityType: (typeof activityTypes)[number];
  title: string;
  description?: string | null;
  performedAt: string;
  observations?: string | null;
  participantIds?: string[];
};

export async function sectorActivitiesRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { nucleusId: string } }>(
    "/nuclei/:nucleusId/sector-activities",
    async (request, reply) => {
      const { nucleusId } = request.params;
      const allowed = await checkNucleusAccess(request, reply, nucleusId, [
        "monitor",
        "collaborator",
      ]);
      if (!allowed) return;

      const result = await pool.query(
        `SELECT
           a.id,
           a.sector_id AS "sectorId",
           s.name AS "sectorName",
           a.activity_type AS "activityType",
           a.title,
           a.description,
           a.performed_at AS "performedAt",
           a.observations,
           u.name AS "recordedBy",
           COALESCE(
             json_agg(json_build_object('id', p.user_id, 'name', pu.name))
               FILTER (WHERE p.user_id IS NOT NULL),
             '[]'
           ) AS participants
         FROM sector_activities a
         JOIN sectors s ON s.id = a.sector_id
         JOIN users u ON u.id = a.recorded_by_user_id
         LEFT JOIN sector_activity_participants p ON p.activity_id = a.id
         LEFT JOIN users pu ON pu.id = p.user_id
         WHERE a.nucleus_id = $1 AND s.is_active = TRUE
         GROUP BY a.id, s.name, u.name
         ORDER BY a.performed_at DESC
         LIMIT 200`,
        [nucleusId],
      );

      return reply.send({ data: result.rows, total: result.rowCount ?? 0 });
    },
  );

  app.get<{ Params: { nucleusId: string } }>(
    "/nuclei/:nucleusId/sector-activities/options",
    async (request, reply) => {
      const { nucleusId } = request.params;
      const allowed = await checkNucleusAccess(request, reply, nucleusId, [
        "monitor",
        "collaborator",
      ]);
      if (!allowed) return;

      const [sectors, members] = await Promise.all([
        pool.query(
          "SELECT id, name FROM sectors WHERE nucleus_id = $1 AND is_active = TRUE ORDER BY name",
          [nucleusId],
        ),
        pool.query(
          `SELECT nm.user_id AS id, u.name
           FROM nucleus_members nm
           JOIN users u ON u.id = nm.user_id
           WHERE nm.nucleus_id = $1
             AND nm.is_active = TRUE
             AND u.is_active = TRUE
           ORDER BY u.name`,
          [nucleusId],
        ),
      ]);

      return reply.send({
        data: { sectors: sectors.rows, members: members.rows },
      });
    },
  );

  app.post<{ Params: { nucleusId: string }; Body: ActivityBody }>(
    "/nuclei/:nucleusId/sector-activities",
    {
      schema: {
        body: {
          type: "object",
          required: ["sectorId", "activityType", "title", "performedAt"],
          additionalProperties: false,
          properties: {
            sectorId: { type: "string", format: "uuid" },
            activityType: { type: "string", enum: [...activityTypes] },
            title: { type: "string", minLength: 2, maxLength: 180 },
            description: { type: ["string", "null"], maxLength: 5000 },
            performedAt: { type: "string", format: "date-time" },
            observations: { type: ["string", "null"], maxLength: 5000 },
            participantIds: {
              type: "array",
              uniqueItems: true,
              maxItems: 300,
              items: { type: "string", format: "uuid" },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { nucleusId } = request.params;
      const allowed = await checkNucleusAccess(request, reply, nucleusId, [
        "monitor",
        "collaborator",
      ]);
      if (!allowed) return;

      const client = await pool.connect();
      let transactionOpen = false;

      try {
        await client.query("BEGIN");
        transactionOpen = true;

        const sector = await client.query(
          "SELECT 1 FROM sectors WHERE id = $1 AND nucleus_id = $2 AND is_active = TRUE",
          [request.body.sectorId, nucleusId],
        );

        if (!sector.rowCount) {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return reply.code(400).send({
            message: "Setor inválido para este núcleo.",
          });
        }

        const participantIds = [...new Set(request.body.participantIds ?? [])];

        if (participantIds.length > 0) {
          const validParticipants = await client.query(
            `SELECT user_id
             FROM nucleus_members
             WHERE nucleus_id = $1
               AND is_active = TRUE
               AND user_id = ANY($2::uuid[])`,
            [nucleusId, participantIds],
          );

          if (validParticipants.rowCount !== participantIds.length) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return reply.code(400).send({
              message: "Participantes devem ser membros ativos do núcleo.",
            });
          }
        }

        const activity = await client.query<{ id: string }>(
          `INSERT INTO sector_activities (
             nucleus_id,
             sector_id,
             activity_type,
             title,
             description,
             performed_at,
             observations,
             recorded_by_user_id
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id`,
          [
            nucleusId,
            request.body.sectorId,
            request.body.activityType,
            request.body.title.trim(),
            request.body.description ?? null,
            request.body.performedAt,
            request.body.observations ?? null,
            request.user.sub,
          ],
        );

        const activityId = activity.rows[0].id;

        for (const participantId of participantIds) {
          await client.query(
            `INSERT INTO sector_activity_participants (activity_id, nucleus_id, user_id)
             VALUES ($1, $2, $3)`,
            [activityId, nucleusId, participantId],
          );
        }

        await client.query(
          `INSERT INTO audit_events (
             nucleus_id, actor_user_id, entity_type, entity_id, action, after_data
           )
           VALUES ($1, $2, 'sector_activity', $3, 'create', $4)`,
          [
            nucleusId,
            request.user.sub,
            activityId,
            { ...request.body, participantIds },
          ],
        );

        await client.query("COMMIT");
        transactionOpen = false;

        return reply.code(201).send({ data: { id: activityId } });
      } catch (error) {
        if (transactionOpen) {
          await client.query("ROLLBACK");
        }
        throw error;
      } finally {
        client.release();
      }
    },
  );

  app.patch<{ Params: { nucleusId: string; activityId: string }; Body: ActivityBody }>(
    "/nuclei/:nucleusId/sector-activities/:activityId",
    {
      schema: {
        params: {
          type: "object", required: ["nucleusId", "activityId"],
          properties: { nucleusId: { type: "string", format: "uuid" }, activityId: { type: "string", format: "uuid" } },
        },
        body: {
          type: "object", required: ["sectorId", "activityType", "title", "performedAt"],
          additionalProperties: false,
          properties: {
            sectorId: { type: "string", format: "uuid" },
            activityType: { type: "string", enum: [...activityTypes] },
            title: { type: "string", minLength: 2, maxLength: 180 },
            description: { type: ["string", "null"], maxLength: 5000 },
            performedAt: { type: "string", format: "date-time" },
            observations: { type: ["string", "null"], maxLength: 5000 },
            participantIds: { type: "array", uniqueItems: true, maxItems: 300, items: { type: "string", format: "uuid" } },
          },
        },
      },
    },
    async (request, reply) => {
      const { nucleusId, activityId } = request.params;
      const allowed = await checkNucleusAccess(request, reply, nucleusId, ["monitor"]);
      if (!allowed) return;
      const client = await pool.connect();
      let transactionOpen = false;
      try {
        await client.query("BEGIN");
        transactionOpen = true;
        const existing = await client.query(
          "SELECT id, sector_id, activity_type, title, description, performed_at, observations FROM sector_activities WHERE id = $1 AND nucleus_id = $2 FOR UPDATE",
          [activityId, nucleusId],
        );
        if (!existing.rowCount) {
          await client.query("ROLLBACK"); transactionOpen = false;
          return reply.code(404).send({ message: "Atividade não encontrada." });
        }
        const sector = await client.query(
          "SELECT 1 FROM sectors WHERE id = $1 AND nucleus_id = $2 AND is_active = TRUE",
          [request.body.sectorId, nucleusId],
        );
        if (!sector.rowCount) {
          await client.query("ROLLBACK"); transactionOpen = false;
          return reply.code(400).send({ message: "Setor inválido para este núcleo." });
        }
        const participantIds = [...new Set(request.body.participantIds ?? [])];
        if (participantIds.length) {
          const valid = await client.query(
            "SELECT user_id FROM nucleus_members WHERE nucleus_id = $1 AND is_active = TRUE AND user_id = ANY($2::uuid[])",
            [nucleusId, participantIds],
          );
          if (valid.rowCount !== participantIds.length) {
            await client.query("ROLLBACK"); transactionOpen = false;
            return reply.code(400).send({ message: "Participantes devem ser membros ativos do núcleo." });
          }
        }
        const before = existing.rows[0];
        await client.query(
          "UPDATE sector_activities SET sector_id=$2, activity_type=$3, title=$4, description=$5, performed_at=$6, observations=$7, updated_at=NOW() WHERE id=$1",
          [activityId, request.body.sectorId, request.body.activityType, request.body.title.trim(), request.body.description ?? null, request.body.performedAt, request.body.observations ?? null],
        );
        await client.query("DELETE FROM sector_activity_participants WHERE activity_id=$1", [activityId]);
        for (const participantId of participantIds) {
          await client.query("INSERT INTO sector_activity_participants(activity_id,nucleus_id,user_id) VALUES($1,$2,$3)", [activityId,nucleusId,participantId]);
        }
        await client.query(
          "INSERT INTO audit_events(nucleus_id,actor_user_id,entity_type,entity_id,action,before_data,after_data) VALUES($1,$2,'sector_activity',$3,'update',$4,$5)",
          [nucleusId,request.user.sub,activityId,before,{...request.body,participantIds}],
        );
        await client.query("COMMIT"); transactionOpen = false;
        return reply.send({ data: { id: activityId } });
      } catch (error) {
        if (transactionOpen) await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    },
  );

}
