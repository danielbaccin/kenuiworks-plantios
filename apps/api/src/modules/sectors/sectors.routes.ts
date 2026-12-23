
import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { pool } from "../../config/database.js";
import { checkNucleusAccess } from "../../security/authorization.js";


interface SectorRow {
  id: string;
  nucleus_id: string;
  name: string;
  description: string | null;
  responsible_user_id: string | null;
  latitude: string | null;
  longitude: string | null;
  location_notes: string | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}


interface CreateSectorBody {
  name: string;
  description?: string;
  responsibleUserId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  locationNotes?: string | null;
}

interface UpdateSectorBody {
  name: string;
  description?: string | null;
  responsibleUserId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  locationNotes?: string | null;
}

const sectorProperties = {
  name: { type: "string", minLength: 2, maxLength: 160 },
  description: { type: ["string", "null"], maxLength: 2000 },
  responsibleUserId: {
    anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
  },
  latitude: {
    anyOf: [
      { type: "number", minimum: -90, maximum: 90 },
      { type: "null" },
    ],
  },
  longitude: {
    anyOf: [
      { type: "number", minimum: -180, maximum: 180 },
      { type: "null" },
    ],
  },
  locationNotes: { type: ["string", "null"], maxLength: 2000 },
};

const sectorFields = `
  id, nucleus_id, name, description, responsible_user_id,
  latitude, longitude, location_notes, is_active,
  created_at, updated_at
`;


async function recordSectorAudit(
  client: PoolClient,
  data: {
    nucleusId: string;
    actorUserId: string;
    sectorId: string;
    action: "create" | "update" | "delete";
    beforeData: SectorRow | null;
    afterData: SectorRow | null;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (
       nucleus_id,
       actor_user_id,
       entity_type,
       entity_id,
       action,
       before_data,
       after_data
     )
     VALUES ($1, $2, 'sector', $3, $4, $5, $6)`,
    [
      data.nucleusId,
      data.actorUserId,
      data.sectorId,
      data.action,
      data.beforeData,
      data.afterData,
    ],
  );
}

async function validateResponsible(
  nucleusId: string,
  responsibleUserId: string | null | undefined,
  client?: PoolClient,
): Promise<boolean> {
  if (responsibleUserId === undefined || responsibleUserId === null) {
    return true;
  }

  const executor = client ?? pool;

  const result = await executor.query(
    `SELECT 1
       FROM nucleus_members
      WHERE nucleus_id = $1
        AND user_id = $2
        AND is_active = TRUE
      LIMIT 1`,
    [nucleusId, responsibleUserId],
  );

  return result.rowCount !== 0;
}

export async function sectorsRoutes(
  app: FastifyInstance,
): Promise<void> {
  // Lista setores de um núcleo.
  app.get<{ Params: { nucleusId: string } }>(
    "/nuclei/:nucleusId/sectors",
    {
      schema: {
        params: {
          type: "object",
          required: ["nucleusId"],
          properties: {
            nucleusId: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (request, reply) => {
      const allowed = await checkNucleusAccess(
        request,
        reply,
        request.params.nucleusId,
        ["monitor", "collaborator"],
      );

      if (!allowed) return;

      const result = await pool.query<SectorRow>(
        `SELECT ${sectorFields}
           FROM sectors
          WHERE nucleus_id = $1
            AND is_active = TRUE
          ORDER BY name ASC`,
        [request.params.nucleusId],
      );

      return reply.send({
        data: result.rows,
        total: result.rowCount ?? 0,
      });
    },
  );
  
  // Consulta um setor específico.
  app.get<{ Params: { id: string } }>(
    "/sectors/:id",
    {
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: {
            id: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();

      const result = await pool.query<SectorRow>(
        `SELECT 
            s.id,
            s.nucleus_id,
            s.name,
            s.description,
            s.responsible_user_id,
            s.latitude,
            s.longitude,
            s.location_notes,
            s.is_active,
            s.created_at,
            s.updated_at
           FROM sectors s
          WHERE s.id = $1
            AND s.is_active = TRUE
            AND EXISTS (
              SELECT 1
                FROM users u
               WHERE u.id = $2
                 AND u.is_active = TRUE
                 AND (
                   u.system_role = 'admin'
                   OR EXISTS (
                     SELECT 1
                       FROM nucleus_members nm
                      WHERE nm.nucleus_id = s.nucleus_id
                        AND nm.user_id = u.id
                        AND nm.is_active = TRUE
                   )
                 )
            )
          LIMIT 1`,
        [request.params.id, request.user.sub],
      );

      const sector = result.rows[0];

      if (!sector) {
        return reply.code(404).send({
          error: "NOT_FOUND",
          message: "Setor não encontrado.",
        });
      }

      const [plants, activities, recentPlants, responsible, care] = await Promise.all([
        pool.query<{ total: string }>("SELECT COUNT(*)::text AS total FROM plants WHERE sector_id = $1", [sector.id]),
        pool.query<{ total: string }>("SELECT COUNT(*)::text AS total FROM sector_activities WHERE sector_id = $1", [sector.id]),
        pool.query(
          `SELECT p.id, p.name, p.code, ps.common_name AS "speciesName", p.status
             FROM plants p LEFT JOIN plant_species ps ON ps.id = p.species_id
            WHERE p.sector_id = $1 ORDER BY p.created_at DESC LIMIT 100`,
          [sector.id],
        ),
        sector.responsible_user_id
          ? pool.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [sector.responsible_user_id])
          : Promise.resolve({ rows: [] as { name: string }[] }),
        pool.query<{ total: string }>(
          "SELECT COUNT(*)::text AS total FROM care_activities ca JOIN plants p ON p.id = ca.plant_id WHERE p.sector_id = $1",
          [sector.id],
        ),
      ]);

      const collective = Number(activities.rows[0]?.total ?? 0);
      return reply.send({
        data: {
          ...sector,
          totalPlants: Number(plants.rows[0]?.total ?? 0),
          totalActivities: collective + Number(care.rows[0]?.total ?? 0),
          collectiveActivities: collective,
          plantCareActivities: Number(care.rows[0]?.total ?? 0),
          responsibleName: responsible.rows[0]?.name ?? null,
          plants: recentPlants.rows,
        },
      });
    },
  );

  // Cadastra um setor.
  app.post<{
    Params: { nucleusId: string };
    Body: CreateSectorBody;
  }>(
    "/nuclei/:nucleusId/sectors",
    {
      schema: {
        params: {
          type: "object",
          required: ["nucleusId"],
          properties: {
            nucleusId: { type: "string", format: "uuid" },
          },
        },
        body: {
          type: "object",
          required: ["name"],
          additionalProperties: false,
          properties: sectorProperties,
        },
      },
    },
    async (request, reply) => {
      const { nucleusId } = request.params;
      const body = request.body;

      const allowed = await checkNucleusAccess(
        request,
        reply,
        nucleusId,
        ["monitor"],
      );

      if (!allowed) return;

      if ((body.latitude == null) !== (body.longitude == null)) {
        return reply.code(400).send({
          error: "INVALID_COORDINATES",
          message: "Latitude e longitude devem ser informadas juntas.",
        });
      }

      const client = await pool.connect();
      let transactionStarted = false;

      try {
        await client.query("BEGIN");
        transactionStarted = true;

        const validResponsible = await validateResponsible(
          nucleusId,
          body.responsibleUserId,
          client,
        );

        if (!validResponsible) {
          await client.query("ROLLBACK");
          transactionStarted = false;

          return reply.code(400).send({
            error: "INVALID_RESPONSIBLE",
            message:
              "O responsável informado não é membro ativo deste núcleo.",
          });
        }

        const result = await client.query<SectorRow>(
          `INSERT INTO sectors (
             nucleus_id,
             name,
             description,
             responsible_user_id,
             latitude,
             longitude,
             location_notes
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING ${sectorFields}`,
          [
            nucleusId,
            body.name.trim(),
            body.description ?? null,
            body.responsibleUserId ?? null,
            body.latitude ?? null,
            body.longitude ?? null,
            body.locationNotes ?? null,
          ],
        );

        const sector = result.rows[0];

        await recordSectorAudit(client, {
          nucleusId,
          actorUserId: request.user.sub,
          sectorId: sector.id,
          action: "create",
          beforeData: null,
          afterData: sector,
        });

        await client.query("COMMIT");
        transactionStarted = false;

        return reply.code(201).send({ data: sector });
      } catch (error) {
        if (transactionStarted) {
          await client.query("ROLLBACK");
        }

        throw error;
      } finally {
        client.release();
      }
    },
  );
  
  // Atualiza os dados de um setor.
  app.put<{
    Params: { id: string };
    Body: UpdateSectorBody;
  }>(
    "/sectors/:id",
    {
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: {
            id: { type: "string", format: "uuid" },
          },
        },
        body: {
          type: "object",
          required: ["name"],
          additionalProperties: false,
          properties: sectorProperties,
        },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const client = await pool.connect();
      let transactionStarted = false;
      
      try {
        await client.query("BEGIN");
        transactionStarted = true;

        // Bloqueia o registro durante a atualização.
        const existing = await client.query<SectorRow>(
          `SELECT
              s.id,
              s.nucleus_id,
              s.name,
              s.description,
              s.responsible_user_id,
              s.latitude,
              s.longitude,
              s.location_notes,
              s.is_active,
              s.created_at,
              s.updated_at
            FROM sectors s
            WHERE s.id = $1
              AND s.is_active = TRUE
              AND EXISTS (
                SELECT 1
                  FROM users u
                WHERE u.id = $2
                  AND u.is_active = TRUE
                  AND (
                    u.system_role = 'admin'
                    OR EXISTS (
                      SELECT 1
                        FROM nucleus_members nm
                        WHERE nm.nucleus_id = s.nucleus_id
                          AND nm.user_id = u.id
                          AND nm.role = 'monitor'
                          AND nm.is_active = TRUE
                    )
                  )
              )
            FOR UPDATE OF s`,
          [request.params.id, request.user.sub],
        );

        const sector = existing.rows[0];

        if (!sector) {
          await client.query("ROLLBACK");
          transactionStarted = false;

          return reply.code(404).send({
            error: "NOT_FOUND",
            message: "Setor não encontrado.",
          });
        }

        const body = request.body;

        const responsibleUserId =
          body.responsibleUserId === undefined
            ? sector.responsible_user_id
            : body.responsibleUserId;

        const validResponsible = await validateResponsible(
          sector.nucleus_id,
          responsibleUserId,
          client,
        );

        if (!validResponsible) {
          await client.query("ROLLBACK");
          transactionStarted = false;

          return reply.code(400).send({
            error: "INVALID_RESPONSIBLE",
            message:
              "O responsável informado não é membro ativo deste núcleo.",
          });
        }

        const latitude =
          body.latitude === undefined ? sector.latitude : body.latitude;

        const longitude =
          body.longitude === undefined ? sector.longitude : body.longitude;

        if ((latitude == null) !== (longitude == null)) {
          await client.query("ROLLBACK");
          transactionStarted = false;

          return reply.code(400).send({
            error: "INVALID_COORDINATES",
            message: "Latitude e longitude devem ser informadas juntas.",
          });
        }

        const result = await client.query<SectorRow>(
          `UPDATE sectors
              SET name = $2,
                  description = $3,
                  responsible_user_id = $4,
                  latitude = $5,
                  longitude = $6,
                  location_notes = $7,
                  updated_at = NOW()
            WHERE id = $1
            RETURNING ${sectorFields}`,
          [
            sector.id,
            body.name.trim(),
            body.description === undefined
              ? sector.description
              : body.description,
            responsibleUserId,
            latitude,
            longitude,
            body.locationNotes === undefined
              ? sector.location_notes
              : body.locationNotes,
          ],
        );

        const updatedSector = result.rows[0];

        await recordSectorAudit(client, {
          nucleusId: sector.nucleus_id,
          actorUserId: request.user.sub,
          sectorId: sector.id,
          action: "update",
          beforeData: sector,
          afterData: updatedSector,
        });

        await client.query("COMMIT");
        transactionStarted = false;

        return reply.send({ data: updatedSector });
      } catch (error) {
        if (transactionStarted) {
          await client.query("ROLLBACK");
        }

        throw error;
      } finally {
        client.release();
      }
    },
  );
 
  // Inativa um setor sem apagar seu histórico.
  app.patch<{ Params: { id: string } }>(
    "/sectors/:id/deactivate",
    {
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: {
            id: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const client = await pool.connect();
      let transactionStarted = false;

      try {
        await client.query("BEGIN");
        transactionStarted = true;

        // Bloqueia o setor durante a desativação.
        const existing = await client.query<SectorRow>(
          `SELECT
            s.id,
            s.nucleus_id,
            s.name,
            s.description,
            s.responsible_user_id,
            s.latitude,
            s.longitude,
            s.location_notes,
            s.is_active,
            s.created_at,
            s.updated_at
          FROM sectors s
          WHERE s.id=$1
            AND s.is_active=TRUE
            AND EXISTS (
              SELECT 1
              FROM users u
              WHERE u.id=$2
                AND u.is_active=TRUE
                AND (
                  u.system_role='admin'
                  OR EXISTS (
                    SELECT 1
                    FROM nucleus_members nm
                    WHERE nm.nucleus_id=s.nucleus_id
                      AND nm.user_id=u.id
                      AND nm.role='monitor'
                      AND nm.is_active=TRUE
                  )
                )
            )
          FOR UPDATE OF s`,
          [request.params.id, request.user.sub],
        );

        const sector = existing.rows[0];

        if (!sector) {
          await client.query("ROLLBACK");
          transactionStarted = false;

          return reply.code(404).send({
            error: "NOT_FOUND",
            message: "Setor não encontrado ou já inativo.",
          });
        }

        const result = await client.query<SectorRow>(
          `UPDATE sectors
              SET is_active = FALSE,
                  updated_at = NOW()
            WHERE id = $1
            RETURNING ${sectorFields}`,
          [sector.id],
        );

        const deactivatedSector = result.rows[0];

        await recordSectorAudit(client, {
          nucleusId: sector.nucleus_id,
          actorUserId: request.user.sub,
          sectorId: sector.id,
          action: "delete",
          beforeData: sector,
          afterData: deactivatedSector,
        });

        await client.query("COMMIT");
        transactionStarted = false;

        return reply.code(204).send();
      } catch (error) {
        if (transactionStarted) {
          await client.query("ROLLBACK");
        }

        throw error;
      } finally {
        client.release();
      }
    },
  );
}
