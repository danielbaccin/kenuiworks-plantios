import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { pool } from "../../config/database.js";
import { checkNucleusAccess } from "../../security/authorization.js";

type IrrigationSystemType = "manual" | "sprinkler" | "drip" | "other" | "none" | "unknown";

interface IrrigationSettingsBody {
  systemType: IrrigationSystemType;
  frequencyPerWeek?: number | null;
  scheduleDescription?: string | null;
  notes?: string | null;
}

interface IrrigationSettingsRow {
  id: string;
  sector_id: string;
  system_type: IrrigationSystemType;
  frequency_per_week: string | number | null;
  schedule_description: string | null;
  notes: string | null;
  updated_by_user_id: string | null;
  created_at: Date;
  updated_at: Date;
}

interface SectorRow {
  id: string;
  nucleus_id: string;
  name: string;
}

interface IrrigationSettings {
  id: string;
  sectorId: string;
  systemType: IrrigationSystemType;
  frequencyPerWeek: number | null;
  scheduleDescription: string | null;
  notes: string | null;
  updatedByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const settingsFields = `
  id, sector_id, system_type, frequency_per_week, schedule_description,
  notes, updated_by_user_id, created_at, updated_at
`;

const bodyProperties = {
  systemType: {
    type: "string",
    enum: ["manual", "sprinkler", "drip", "other", "none", "unknown"],
  },
  frequencyPerWeek: {
    anyOf: [{ type: "number", minimum: 0, maximum: 14 }, { type: "null" }],
  },
  scheduleDescription: { type: ["string", "null"], maxLength: 1000 },
  notes: { type: ["string", "null"], maxLength: 3000 },
};

function toSettings(row: IrrigationSettingsRow): IrrigationSettings {
  return {
    id: row.id,
    sectorId: row.sector_id,
    systemType: row.system_type,
    frequencyPerWeek:
      row.frequency_per_week === null ? null : Number(row.frequency_per_week),
    scheduleDescription: row.schedule_description,
    notes: row.notes,
    updatedByUserId: row.updated_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function recordIrrigationAudit(
  client: PoolClient,
  data: {
    nucleusId: string;
    actorUserId: string;
    settingsId: string;
    action: "create" | "update";
    beforeData: IrrigationSettings | null;
    afterData: IrrigationSettings;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (
       nucleus_id, actor_user_id, entity_type, entity_id, action, before_data, after_data
     )
     VALUES ($1, $2, 'sector_irrigation_settings', $3, $4, $5, $6)`,
    [
      data.nucleusId,
      data.actorUserId,
      data.settingsId,
      data.action,
      data.beforeData,
      data.afterData,
    ],
  );
}

async function findActiveSector(id: string): Promise<SectorRow | null> {
  const result = await pool.query<SectorRow>(
    `SELECT id, nucleus_id, name
       FROM sectors
      WHERE id = $1 AND is_active = TRUE
      LIMIT 1`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function irrigationRoutes(app: FastifyInstance): Promise<void> {
  // Consulta a configuração de irrigação de um setor.
  app.get<{ Params: { id: string } }>(
    "/sectors/:id/irrigation",
    {
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const sector = await findActiveSector(request.params.id);

      if (!sector) {
        return reply.code(404).send({
          error: "NOT_FOUND",
          message: "Setor não encontrado ou inativo.",
        });
      }

      const allowed = await checkNucleusAccess(
        request,
        reply,
        sector.nucleus_id,
        ["monitor", "collaborator"],
      );
      if (!allowed) return;

      const result = await pool.query<IrrigationSettingsRow>(
        `SELECT ${settingsFields}
           FROM sector_irrigation_settings
          WHERE sector_id = $1
          LIMIT 1`,
        [sector.id],
      );

      return reply.send({
        data: result.rows[0] ? toSettings(result.rows[0]) : null,
      });
    },
  );

  // Cria ou atualiza a configuração de irrigação. Operação exclusiva do monitor.
  app.put<{ Params: { id: string }; Body: IrrigationSettingsBody }>(
    "/sectors/:id/irrigation",
    {
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
        body: {
          type: "object",
          required: ["systemType"],
          additionalProperties: false,
          properties: bodyProperties,
        },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const sector = await findActiveSector(request.params.id);

      if (!sector) {
        return reply.code(404).send({
          error: "NOT_FOUND",
          message: "Setor não encontrado ou inativo.",
        });
      }

      const allowed = await checkNucleusAccess(
        request,
        reply,
        sector.nucleus_id,
        ["monitor"],
      );
      if (!allowed) return;

      const client = await pool.connect();
      let transactionStarted = false;

      try {
        await client.query("BEGIN");
        transactionStarted = true;

        // Serializa alterações da configuração para este setor.
        const lockedSector = await client.query(
          `SELECT id
             FROM sectors
            WHERE id = $1 AND nucleus_id = $2 AND is_active = TRUE
            FOR UPDATE`,
          [sector.id, sector.nucleus_id],
        );

        if (!lockedSector.rowCount) {
          await client.query("ROLLBACK");
          transactionStarted = false;
          return reply.code(404).send({
            error: "NOT_FOUND",
            message: "Setor não encontrado ou inativo.",
          });
        }

        const existing = await client.query<IrrigationSettingsRow>(
          `SELECT ${settingsFields}
             FROM sector_irrigation_settings
            WHERE sector_id = $1
            FOR UPDATE`,
          [sector.id],
        );
        const before = existing.rows[0]
          ? toSettings(existing.rows[0])
          : null;

        const saved = await client.query<IrrigationSettingsRow>(
          `INSERT INTO sector_irrigation_settings (
             sector_id, system_type, frequency_per_week, schedule_description,
             notes, updated_by_user_id
           )
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (sector_id) DO UPDATE SET
             system_type = EXCLUDED.system_type,
             frequency_per_week = EXCLUDED.frequency_per_week,
             schedule_description = EXCLUDED.schedule_description,
             notes = EXCLUDED.notes,
             updated_by_user_id = EXCLUDED.updated_by_user_id,
             updated_at = NOW()
           RETURNING ${settingsFields}`,
          [
            sector.id,
            request.body.systemType,
            request.body.frequencyPerWeek ?? null,
            request.body.scheduleDescription?.trim() || null,
            request.body.notes?.trim() || null,
            request.user.sub,
          ],
        );

        const after = toSettings(saved.rows[0]);
        await recordIrrigationAudit(client, {
          nucleusId: sector.nucleus_id,
          actorUserId: request.user.sub,
          settingsId: after.id,
          action: before ? "update" : "create",
          beforeData: before,
          afterData: after,
        });

        await client.query("COMMIT");
        transactionStarted = false;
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
