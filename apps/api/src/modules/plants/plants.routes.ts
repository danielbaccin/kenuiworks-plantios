import type { FastifyInstance } from "fastify";
import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../../config/database.js";
import { checkNucleusAccess } from "../../security/authorization.js";
import { signedPhotoUrl } from "../plant-photos/plant-photos.routes.js";

type PlantStatus = "active" | "needs_attention" | "deceased" | "removed";
type IrrigationStatus = "yes" | "no" | "unknown";

interface PlantRow {
  id: string;
  sector_id: string;
  nucleus_id: string;
  species_id: string | null;
  code: string | null;
  name: string | null;
  description: string | null;
  planted_at: string | null;
  latitude: string | null;
  longitude: string | null;
  irrigation_status: IrrigationStatus;
  status: PlantStatus;
  observations: string | null;
  created_by_user_id: string | null;
  created_at: Date;
  updated_at: Date;
}

interface PlantBody {
  sectorId: string;
  speciesId?: string | null;
  code?: string | null;
  name?: string | null;
  description?: string | null;
  plantedAt?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  irrigationStatus?: IrrigationStatus;
  status?: PlantStatus;
  observations?: string | null;
}

interface PlantStatusBody { status: PlantStatus }

const plantFields = `
  p.id, p.sector_id, s.nucleus_id, p.species_id, p.code, p.name,
  p.description, p.planted_at, p.latitude, p.longitude,
  p.irrigation_status, p.status, p.observations, p.created_by_user_id,
  p.created_at, p.updated_at
`;

const bodyProperties = {
  sectorId: { type: "string", format: "uuid" },
  speciesId: { anyOf: [{ type: "string", format: "uuid" }, { type: "null" }] },
  code: { type: ["string", "null"], maxLength: 50 },
  name: { type: ["string", "null"], maxLength: 160 },
  description: { type: ["string", "null"], maxLength: 2000 },
  plantedAt: { anyOf: [{ type: "string", format: "date" }, { type: "null" }] },
  latitude: { anyOf: [{ type: "number", minimum: -90, maximum: 90 }, { type: "null" }] },
  longitude: { anyOf: [{ type: "number", minimum: -180, maximum: 180 }, { type: "null" }] },
  irrigationStatus: { type: "string", enum: ["yes", "no", "unknown"] },
  status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] },
  observations: { type: ["string", "null"], maxLength: 5000 },
};

async function recordPlantAudit(
  client: PoolClient,
  data: { nucleusId: string; actorUserId: string; plantId: string; action: "create" | "update" | "delete"; beforeData: PlantRow | null; afterData: PlantRow | null },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (nucleus_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
     VALUES ($1, $2, 'plant', $3, $4, $5, $6)`,
    [data.nucleusId, data.actorUserId, data.plantId, data.action, data.beforeData, data.afterData],
  );
}

async function validatePlantReferences(
  client: PoolClient, nucleusId: string, sectorId: string, speciesId: string | null,
): Promise<"INVALID_SECTOR" | "INVALID_SPECIES" | null> {
  const sector = await client.query(
    "SELECT 1 FROM sectors WHERE id = $1 AND nucleus_id = $2 AND is_active = TRUE",
    [sectorId, nucleusId],
  );
  if (!sector.rowCount) return "INVALID_SECTOR";
  if (speciesId) {
    const species = await client.query("SELECT 1 FROM plant_species WHERE id = $1", [speciesId]);
    if (!species.rowCount) return "INVALID_SPECIES";
  }
  return null;
}

export async function plantsRoutes(app: FastifyInstance): Promise<void> {
  // Sugere o próximo código sequencial para um setor autorizado.
  app.get<{ Params: { sectorId: string } }>(
    "/sectors/:sectorId/plants/next-code",
    { schema: { params: { type: "object", required: ["sectorId"], properties: { sectorId: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();
      const sectorResult = await pool.query<{ id: string; nucleus_id: string }>(
        "SELECT id, nucleus_id FROM sectors WHERE id = $1 AND is_active = TRUE",
        [request.params.sectorId],
      );
      const sector = sectorResult.rows[0];
      if (!sector) return reply.code(404).send({ error: "NOT_FOUND", message: "Setor não encontrado ou inativo." });
      const allowed = await checkNucleusAccess(request, reply, sector.nucleus_id, ["monitor", "collaborator"]);
      if (!allowed) return;

      const latest = await pool.query<{ code: string }>(
        "SELECT code FROM plants WHERE sector_id = $1 AND code ~ '[0-9]+  // Lista plantas dentro do escopo autorizado do usuário.
  app.get<{
    Querystring: {
      nucleusId?: string;
      sectorId?: string;
      speciesId?: string;
      status?: PlantStatus;
      search?: string;
      page?: number;
      limit?: number;
    };
  }>(
    "/plants",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            nucleusId: { type: "string", format: "uuid" },
            sectorId: { type: "string", format: "uuid" },
            speciesId: { type: "string", format: "uuid" },
            status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] },
            search: { type: "string", maxLength: 160 },
            page: { type: "integer", minimum: 1, default: 1 },
            limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
          },
        },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const userId = request.user.sub;
      const { nucleusId, sectorId, speciesId, status, search } = request.query;
      const page = request.query.page ?? 1;
      const limit = request.query.limit ?? 20;
      const offset = (page - 1) * limit;

      const userResult = await pool.query<{ system_role: "admin" | "user" }>(
        "SELECT system_role FROM users WHERE id = $1 AND is_active = TRUE",
        [userId],
      );
      const user = userResult.rows[0];
      if (!user) {
        return reply.code(401).send({ error: "UNAUTHORIZED", message: "Usuário inexistente ou inativo." });
      }

      let scopedNucleusId: string | null = nucleusId ?? null;
      if (user.system_role !== "admin") {
        if (nucleusId) {
          const access = await checkNucleusAccess(request, reply, nucleusId, ["monitor", "collaborator"]);
          if (!access) return;
        } else {
          const memberships = await pool.query<{ nucleus_id: string }>(
            `SELECT nm.nucleus_id
               FROM nucleus_members nm
               INNER JOIN nuclei n ON n.id = nm.nucleus_id AND n.is_active = TRUE
              WHERE nm.user_id = $1 AND nm.is_active = TRUE
              ORDER BY nm.nucleus_id`,
            [userId],
          );
          if (memberships.rows.length === 0) {
            return reply.code(403).send({ error: "FORBIDDEN", message: "Você não possui acesso a nenhum núcleo." });
          }
          if (memberships.rows.length > 1) {
            return reply.code(400).send({ error: "NUCLEUS_REQUIRED", message: "Informe nucleusId para selecionar um núcleo." });
          }
          scopedNucleusId = memberships.rows[0].nucleus_id;
        }
      }

      const filters = [
        "($1::uuid IS NULL OR s.nucleus_id = $1)",
        "($2::uuid IS NULL OR p.sector_id = $2)",
        "($3::uuid IS NULL OR p.species_id = $3)",
        "($4::varchar IS NOT NULL OR p.status <> 'removed')",
        "($4::varchar IS NULL OR p.status = $4)",
        "($5::varchar IS NULL OR p.name ILIKE '%' || $5 || '%' OR p.code ILIKE '%' || $5 || '%' OR ps.common_name ILIKE '%' || $5 || '%')",
      ];
      const values = [scopedNucleusId, sectorId ?? null, speciesId ?? null, status ?? null, search?.trim() || null];

      const fromSql = `FROM plants p
        INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
        INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
        LEFT JOIN plant_species ps ON ps.id = p.species_id
        WHERE ${filters.join(" AND ")}`;

      const [countResult, result] = await Promise.all([
        pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total ${fromSql}`, values),
        pool.query(
          `SELECT
             p.id,
             p.sector_id AS "sectorId",
             s.name AS "sectorName",
             s.nucleus_id AS "nucleusId",
             n.name AS "nucleusName",
             p.species_id AS "speciesId",
             ps.common_name AS "speciesName",
             p.code,
             p.name,
             p.description,
             p.planted_at AS "plantedAt",
             p.latitude,
             p.longitude,
             p.irrigation_status AS "irrigationStatus",
             p.status,
             p.observations,
             p.created_at AS "createdAt",
             p.updated_at AS "updatedAt"
           ${fromSql}
           ORDER BY p.created_at DESC, p.id
           LIMIT $6 OFFSET $7`,
          [...values, limit, offset],
        ),
      ]);

      const total = Number(countResult.rows[0]?.total ?? 0);
      return reply.send({
        data: result.rows,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    },
  );

  app.get<{ Params: { nucleusId: string }; Querystring: { status?: PlantStatus; sectorId?: string } }>(
    "/nuclei/:nucleusId/plants",
    {
      schema: {
        params: { type: "object", required: ["nucleusId"], properties: { nucleusId: { type: "string", format: "uuid" } } },
        querystring: {
          type: "object", additionalProperties: false,
          properties: {
            status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] },
            sectorId: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (request, reply) => {
      const allowed = await checkNucleusAccess(request, reply, request.params.nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;
      const result = await pool.query<PlantRow>(
        `SELECT ${plantFields} FROM plants p
          INNER JOIN sectors s ON s.id = p.sector_id
         WHERE s.nucleus_id = $1 AND s.is_active = TRUE
           AND ($2::varchar IS NULL OR p.status = $2)
           AND ($3::uuid IS NULL OR p.sector_id = $3)
         ORDER BY p.created_at DESC`,
        [request.params.nucleusId, request.query.status ?? null, request.query.sectorId ?? null],
      );
      return reply.send({ data: result.rows, total: result.rowCount ?? 0 });
    },
  );

  app.post<{ Params: { nucleusId: string }; Body: PlantBody }>(
    "/nuclei/:nucleusId/plants",
    {
      schema: {
        params: { type: "object", required: ["nucleusId"], properties: { nucleusId: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["sectorId"], additionalProperties: false, properties: bodyProperties },
      },
    },
    async (request, reply) => {
      const { nucleusId } = request.params;
      const allowed = await checkNucleusAccess(request, reply, nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;
      const body = request.body;
      if ((body.latitude == null) !== (body.longitude == null)) {
        return reply.code(400).send({ error: "INVALID_COORDINATES", message: "Latitude e longitude devem ser informadas juntas." });
      }

      const client = await pool.connect();
      let started = false;
      try {
        await client.query("BEGIN"); started = true;
        const invalid = await validatePlantReferences(client, nucleusId, body.sectorId, body.speciesId ?? null);
        if (invalid) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(400).send({ error: invalid, message: invalid === "INVALID_SECTOR" ? "O setor informado não existe, está inativo ou não pertence a este núcleo." : "A espécie informada não existe." });
        }
        const inserted = await client.query<PlantRow>(
          `INSERT INTO plants (sector_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           RETURNING id, sector_id, NULL::uuid AS nucleus_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id, created_at, updated_at`,
          [body.sectorId, body.speciesId ?? null, body.code?.trim() || null, body.name?.trim() || null, body.description ?? null, body.plantedAt ?? null, body.latitude ?? null, body.longitude ?? null, body.irrigationStatus ?? "unknown", body.status ?? "active", body.observations ?? null, request.user.sub],
        );
        const plant = inserted.rows[0];
        plant.nucleus_id = nucleusId;
        await recordPlantAudit(client, { nucleusId, actorUserId: request.user.sub, plantId: plant.id, action: "create", beforeData: null, afterData: plant });

        // Cada planta recebe um QR Code público no mesmo commit do cadastro.
        const qrResult = await client.query<{ id: string; public_token: string; is_active: boolean; created_at: Date }>(
          `INSERT INTO qr_codes (plant_id, public_token)
           VALUES ($1, $2)
           RETURNING id, public_token, is_active, created_at`,
          [plant.id, randomBytes(32).toString("base64url")],
        );
        const qr = qrResult.rows[0];
        await client.query(
          `INSERT INTO audit_events (nucleus_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
           VALUES ($1, $2, 'qr_code', $3, 'create', NULL, $4)`,
          [nucleusId, request.user.sub, qr.id, qr],
        );

        await client.query("COMMIT"); started = false;
        return reply.code(201).send({
          data: plant,
          qrCode: { id: qr.id, token: qr.public_token, publicPath: `/public/qr/${qr.public_token}`, isActive: qr.is_active, createdAt: qr.created_at },
        });
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          return reply.code(409).send({ error: "CONFLICT", message: "Já existe uma planta com esse código neste setor." });
        }
        throw error;
      } finally { client.release(); }
    },
  );

  // Visão consolidada para a página de detalhes da planta.
  app.get<{ Params: { id: string } }>(
    "/plants/:id/detail",
    { schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();

      const plantResult = await pool.query(
        `SELECT
           p.id, p.sector_id AS "sectorId", p.species_id AS "speciesId",
           p.code, p.name, p.description, p.planted_at AS "plantedAt",
           p.latitude, p.longitude, p.irrigation_status AS "irrigationStatus",
           p.status, p.observations, p.created_at AS "createdAt",
           p.updated_at AS "updatedAt", p.created_by_user_id AS "createdByUserId",
           creator.name AS "createdBy",
           s.name AS "sectorName", s.nucleus_id AS "nucleusId",
           n.name AS "nucleusName", n.city AS "nucleusCity", n.state AS "nucleusState",
           ps.common_name AS "speciesName", ps.scientific_name AS "scientificName"
         FROM plants p
         INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
         INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
         LEFT JOIN plant_species ps ON ps.id = p.species_id
         LEFT JOIN users creator ON creator.id = p.created_by_user_id
        WHERE p.id = $1
        LIMIT 1`,
        [request.params.id],
      );
      const plant = plantResult.rows[0] as (Record<string, unknown> & { nucleusId: string }) | undefined;
      if (!plant) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });

      const allowed = await checkNucleusAccess(request, reply, plant.nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;

      const [photosResult, activitiesResult, irrigationResult, qrResult, activityCountResult] = await Promise.all([
        pool.query(
          `SELECT pp.id, pp.caption, pp.is_cover AS "isCover", pp.is_public AS "isPublic",
                  pp.taken_at AS "takenAt", pp.created_at AS "createdAt",
                  pp.created_by_user_id AS "createdByUserId", uploader.name AS "createdBy",
                  ma.object_key AS "objectKey", ma.original_name AS "originalName",
                  ma.content_type AS "contentType", ma.size_bytes AS "sizeBytes"
             FROM plant_photos pp
             INNER JOIN media_assets ma ON ma.id = pp.media_asset_id
             LEFT JOIN users uploader ON uploader.id = pp.created_by_user_id
            WHERE pp.plant_id = $1
            ORDER BY pp.is_cover DESC, pp.created_at DESC
            LIMIT 50`,
          [request.params.id],
        ),
        pool.query(
          `SELECT ca.id, ca.activity_type AS "activityType", ca.title, ca.description,
                  ca.performed_at AS "performedAt", ca.performed_by AS "performedBy",
                  ca.recorded_at AS "recordedAt", ca.recorded_by_user_id AS "recordedByUserId",
                  recorder.name AS "recordedBy", ca.created_at AS "createdAt"
             FROM care_activities ca
             LEFT JOIN users recorder ON recorder.id = ca.recorded_by_user_id
            WHERE ca.plant_id = $1
            ORDER BY ca.performed_at DESC, ca.created_at DESC
            LIMIT 50`,
          [request.params.id],
        ),
        pool.query(
          `SELECT id, system_type AS "systemType", frequency_per_week AS "frequencyPerWeek",
                  schedule_description AS "scheduleDescription", notes,
                  updated_by_user_id AS "updatedByUserId", updated_at AS "updatedAt"
             FROM sector_irrigation_settings
            WHERE sector_id = $1
            LIMIT 1`,
          [plant.sectorId],
        ),
        pool.query(
          `SELECT id, public_token AS token, is_active AS "isActive", created_at AS "createdAt"
             FROM qr_codes WHERE plant_id = $1 LIMIT 1`,
          [request.params.id],
        ),
        pool.query<{ total: string }>(
          "SELECT COUNT(*)::text AS total FROM care_activities WHERE plant_id = $1",
          [request.params.id],
        ),
      ]);

      const photos = await Promise.all(photosResult.rows.map(async (photo) => {
        const { objectKey, ...metadata } = photo as Record<string, unknown> & { objectKey: string };
        return { ...metadata, url: await signedPhotoUrl(objectKey) };
      }));

      const qr = qrResult.rows[0] as { id: string; token: string; isActive: boolean; createdAt: Date } | undefined;
      return reply.send({
        data: {
          plant,
          photos,
          activities: {
            data: activitiesResult.rows,
            total: Number(activityCountResult.rows[0]?.total ?? 0),
            limit: 50,
          },
          irrigation: irrigationResult.rows[0] ?? null,
          qrCode: qr ? {
            id: qr.id,
            targetType: "plant",
            targetId: request.params.id,
            token: qr.token,
            publicPath: `/public/qr/${qr.token}`,
            isActive: qr.isActive,
            createdAt: qr.createdAt,
          } : null,
        },
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/plants/:id",
    { schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();
      const result = await pool.query<PlantRow>(
        `SELECT ${plantFields} FROM plants p
          INNER JOIN sectors s ON s.id = p.sector_id
          INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
          INNER JOIN users u ON u.id = $2 AND u.is_active = TRUE
         WHERE p.id = $1 AND s.is_active = TRUE AND (
           u.system_role = 'admin' OR EXISTS (
             SELECT 1 FROM nucleus_members nm
              WHERE nm.nucleus_id = s.nucleus_id AND nm.user_id = u.id AND nm.is_active = TRUE
           )
         ) LIMIT 1`,
        [request.params.id, request.user.sub],
      );
      if (!result.rows[0]) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
      return reply.send({ data: result.rows[0] });
    },
  );

  app.put<{ Params: { id: string }; Body: PlantBody }>(
    "/plants/:id",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["sectorId"], additionalProperties: false, properties: bodyProperties },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const client = await pool.connect();
      let started = false;
      try {
        await client.query("BEGIN"); started = true;
        const existing = await client.query<PlantRow>(
          `SELECT ${plantFields} FROM plants p
            INNER JOIN sectors s ON s.id = p.sector_id
            INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
          INNER JOIN users u ON u.id = $2 AND u.is_active = TRUE
           WHERE p.id = $1 AND p.status <> 'removed' AND s.is_active = TRUE AND (
             u.system_role = 'admin' OR EXISTS (
               SELECT 1 FROM nucleus_members nm WHERE nm.nucleus_id = s.nucleus_id
                AND nm.user_id = u.id AND nm.is_active = TRUE
             )
           ) FOR UPDATE OF p`,
          [request.params.id, request.user.sub],
        );
        const before = existing.rows[0];
        if (!before) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
        }
        if ((request.body.latitude == null) !== (request.body.longitude == null)) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(400).send({ error: "INVALID_COORDINATES", message: "Latitude e longitude devem ser informadas juntas." });
        }
        const invalid = await validatePlantReferences(client, before.nucleus_id, request.body.sectorId, request.body.speciesId ?? null);
        if (invalid) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(400).send({ error: invalid, message: invalid === "INVALID_SECTOR" ? "O setor informado não existe, está inativo ou não pertence a este núcleo." : "A espécie informada não existe." });
        }
        const body = request.body;
        const updated = await client.query<PlantRow>(
          `UPDATE plants SET sector_id=$2, species_id=$3, code=$4, name=$5, description=$6,
             planted_at=$7, latitude=$8, longitude=$9, irrigation_status=$10, status=$11,
             observations=$12, updated_at=NOW()
           WHERE id=$1
           RETURNING id, sector_id, NULL::uuid AS nucleus_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id, created_at, updated_at`,
          [
            before.id,
            body.sectorId,
            body.speciesId === undefined ? before.species_id : body.speciesId,
            body.code === undefined ? before.code : body.code?.trim() || null,
            body.name === undefined ? before.name : body.name?.trim() || null,
            body.description === undefined ? before.description : body.description,
            body.plantedAt === undefined ? before.planted_at : body.plantedAt,
            body.latitude === undefined ? before.latitude : body.latitude,
            body.longitude === undefined ? before.longitude : body.longitude,
            body.irrigationStatus ?? before.irrigation_status,
            body.status ?? before.status,
            body.observations === undefined ? before.observations : body.observations,
          ],
        );
        const after = updated.rows[0]; after.nucleus_id = before.nucleus_id;
        await recordPlantAudit(client, { nucleusId: before.nucleus_id, actorUserId: request.user.sub, plantId: before.id, action: "update", beforeData: before, afterData: after });
        await client.query("COMMIT"); started = false;
        return reply.send({ data: after });
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          return reply.code(409).send({ error: "CONFLICT", message: "Já existe uma planta com esse código neste setor." });
        }
        throw error;
      } finally { client.release(); }
    },
  );

  app.patch<{ Params: { id: string }; Body: PlantStatusBody }>(
    "/plants/:id/status",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["status"], additionalProperties: false, properties: { status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] } } },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const client = await pool.connect();
      let started = false;
      try {
        await client.query("BEGIN"); started = true;
        const existing = await client.query<PlantRow>(
          `SELECT ${plantFields} FROM plants p INNER JOIN sectors s ON s.id=p.sector_id
            INNER JOIN nuclei n ON n.id=s.nucleus_id AND n.is_active=TRUE
            INNER JOIN users u ON u.id=$2 AND u.is_active=TRUE
           WHERE p.id=$1 AND p.status <> 'removed' AND s.is_active=TRUE AND (
             u.system_role='admin' OR EXISTS (
               SELECT 1 FROM nucleus_members nm WHERE nm.nucleus_id=s.nucleus_id AND nm.user_id=u.id AND nm.is_active=TRUE
             )
           ) FOR UPDATE OF p`,
          [request.params.id, request.user.sub],
        );
        const before = existing.rows[0];
        if (!before) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
        }
        const updated = await client.query<PlantRow>(
          `UPDATE plants SET status=$2, updated_at=NOW() WHERE id=$1
           RETURNING id, sector_id, NULL::uuid AS nucleus_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id, created_at, updated_at`,
          [before.id, request.body.status],
        );
        const after = updated.rows[0]; after.nucleus_id = before.nucleus_id;
        await recordPlantAudit(client, { nucleusId: before.nucleus_id, actorUserId: request.user.sub, plantId: before.id, action: request.body.status === "removed" ? "delete" : "update", beforeData: before, afterData: after });
        await client.query("COMMIT"); started = false;
        return reply.send({ data: after });
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    },
  );
}
 ORDER BY created_at DESC LIMIT 1",
        [sector.id],
      );
      const lastCode = latest.rows[0]?.code ?? "";
      const prefix = lastCode.replace(/[0-9]+$/, "");
      const maxResult = await pool.query<{ max_number: string | null }>(
        "SELECT MAX(substring(code from '[0-9]+  // Lista plantas dentro do escopo autorizado do usuário.
  app.get<{
    Querystring: {
      nucleusId?: string;
      sectorId?: string;
      speciesId?: string;
      status?: PlantStatus;
      search?: string;
      page?: number;
      limit?: number;
    };
  }>(
    "/plants",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            nucleusId: { type: "string", format: "uuid" },
            sectorId: { type: "string", format: "uuid" },
            speciesId: { type: "string", format: "uuid" },
            status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] },
            search: { type: "string", maxLength: 160 },
            page: { type: "integer", minimum: 1, default: 1 },
            limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
          },
        },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const userId = request.user.sub;
      const { nucleusId, sectorId, speciesId, status, search } = request.query;
      const page = request.query.page ?? 1;
      const limit = request.query.limit ?? 20;
      const offset = (page - 1) * limit;

      const userResult = await pool.query<{ system_role: "admin" | "user" }>(
        "SELECT system_role FROM users WHERE id = $1 AND is_active = TRUE",
        [userId],
      );
      const user = userResult.rows[0];
      if (!user) {
        return reply.code(401).send({ error: "UNAUTHORIZED", message: "Usuário inexistente ou inativo." });
      }

      let scopedNucleusId: string | null = nucleusId ?? null;
      if (user.system_role !== "admin") {
        if (nucleusId) {
          const access = await checkNucleusAccess(request, reply, nucleusId, ["monitor", "collaborator"]);
          if (!access) return;
        } else {
          const memberships = await pool.query<{ nucleus_id: string }>(
            `SELECT nm.nucleus_id
               FROM nucleus_members nm
               INNER JOIN nuclei n ON n.id = nm.nucleus_id AND n.is_active = TRUE
              WHERE nm.user_id = $1 AND nm.is_active = TRUE
              ORDER BY nm.nucleus_id`,
            [userId],
          );
          if (memberships.rows.length === 0) {
            return reply.code(403).send({ error: "FORBIDDEN", message: "Você não possui acesso a nenhum núcleo." });
          }
          if (memberships.rows.length > 1) {
            return reply.code(400).send({ error: "NUCLEUS_REQUIRED", message: "Informe nucleusId para selecionar um núcleo." });
          }
          scopedNucleusId = memberships.rows[0].nucleus_id;
        }
      }

      const filters = [
        "($1::uuid IS NULL OR s.nucleus_id = $1)",
        "($2::uuid IS NULL OR p.sector_id = $2)",
        "($3::uuid IS NULL OR p.species_id = $3)",
        "($4::varchar IS NOT NULL OR p.status <> 'removed')",
        "($4::varchar IS NULL OR p.status = $4)",
        "($5::varchar IS NULL OR p.name ILIKE '%' || $5 || '%' OR p.code ILIKE '%' || $5 || '%' OR ps.common_name ILIKE '%' || $5 || '%')",
      ];
      const values = [scopedNucleusId, sectorId ?? null, speciesId ?? null, status ?? null, search?.trim() || null];

      const fromSql = `FROM plants p
        INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
        INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
        LEFT JOIN plant_species ps ON ps.id = p.species_id
        WHERE ${filters.join(" AND ")}`;

      const [countResult, result] = await Promise.all([
        pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total ${fromSql}`, values),
        pool.query(
          `SELECT
             p.id,
             p.sector_id AS "sectorId",
             s.name AS "sectorName",
             s.nucleus_id AS "nucleusId",
             n.name AS "nucleusName",
             p.species_id AS "speciesId",
             ps.common_name AS "speciesName",
             p.code,
             p.name,
             p.description,
             p.planted_at AS "plantedAt",
             p.latitude,
             p.longitude,
             p.irrigation_status AS "irrigationStatus",
             p.status,
             p.observations,
             p.created_at AS "createdAt",
             p.updated_at AS "updatedAt"
           ${fromSql}
           ORDER BY p.created_at DESC, p.id
           LIMIT $6 OFFSET $7`,
          [...values, limit, offset],
        ),
      ]);

      const total = Number(countResult.rows[0]?.total ?? 0);
      return reply.send({
        data: result.rows,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    },
  );

  app.get<{ Params: { nucleusId: string }; Querystring: { status?: PlantStatus; sectorId?: string } }>(
    "/nuclei/:nucleusId/plants",
    {
      schema: {
        params: { type: "object", required: ["nucleusId"], properties: { nucleusId: { type: "string", format: "uuid" } } },
        querystring: {
          type: "object", additionalProperties: false,
          properties: {
            status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] },
            sectorId: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (request, reply) => {
      const allowed = await checkNucleusAccess(request, reply, request.params.nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;
      const result = await pool.query<PlantRow>(
        `SELECT ${plantFields} FROM plants p
          INNER JOIN sectors s ON s.id = p.sector_id
         WHERE s.nucleus_id = $1 AND s.is_active = TRUE
           AND ($2::varchar IS NULL OR p.status = $2)
           AND ($3::uuid IS NULL OR p.sector_id = $3)
         ORDER BY p.created_at DESC`,
        [request.params.nucleusId, request.query.status ?? null, request.query.sectorId ?? null],
      );
      return reply.send({ data: result.rows, total: result.rowCount ?? 0 });
    },
  );

  app.post<{ Params: { nucleusId: string }; Body: PlantBody }>(
    "/nuclei/:nucleusId/plants",
    {
      schema: {
        params: { type: "object", required: ["nucleusId"], properties: { nucleusId: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["sectorId"], additionalProperties: false, properties: bodyProperties },
      },
    },
    async (request, reply) => {
      const { nucleusId } = request.params;
      const allowed = await checkNucleusAccess(request, reply, nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;
      const body = request.body;
      if ((body.latitude == null) !== (body.longitude == null)) {
        return reply.code(400).send({ error: "INVALID_COORDINATES", message: "Latitude e longitude devem ser informadas juntas." });
      }

      const client = await pool.connect();
      let started = false;
      try {
        await client.query("BEGIN"); started = true;
        const invalid = await validatePlantReferences(client, nucleusId, body.sectorId, body.speciesId ?? null);
        if (invalid) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(400).send({ error: invalid, message: invalid === "INVALID_SECTOR" ? "O setor informado não existe, está inativo ou não pertence a este núcleo." : "A espécie informada não existe." });
        }
        const inserted = await client.query<PlantRow>(
          `INSERT INTO plants (sector_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           RETURNING id, sector_id, NULL::uuid AS nucleus_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id, created_at, updated_at`,
          [body.sectorId, body.speciesId ?? null, body.code?.trim() || null, body.name?.trim() || null, body.description ?? null, body.plantedAt ?? null, body.latitude ?? null, body.longitude ?? null, body.irrigationStatus ?? "unknown", body.status ?? "active", body.observations ?? null, request.user.sub],
        );
        const plant = inserted.rows[0];
        plant.nucleus_id = nucleusId;
        await recordPlantAudit(client, { nucleusId, actorUserId: request.user.sub, plantId: plant.id, action: "create", beforeData: null, afterData: plant });

        // Cada planta recebe um QR Code público no mesmo commit do cadastro.
        const qrResult = await client.query<{ id: string; public_token: string; is_active: boolean; created_at: Date }>(
          `INSERT INTO qr_codes (plant_id, public_token)
           VALUES ($1, $2)
           RETURNING id, public_token, is_active, created_at`,
          [plant.id, randomBytes(32).toString("base64url")],
        );
        const qr = qrResult.rows[0];
        await client.query(
          `INSERT INTO audit_events (nucleus_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
           VALUES ($1, $2, 'qr_code', $3, 'create', NULL, $4)`,
          [nucleusId, request.user.sub, qr.id, qr],
        );

        await client.query("COMMIT"); started = false;
        return reply.code(201).send({
          data: plant,
          qrCode: { id: qr.id, token: qr.public_token, publicPath: `/public/qr/${qr.public_token}`, isActive: qr.is_active, createdAt: qr.created_at },
        });
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          return reply.code(409).send({ error: "CONFLICT", message: "Já existe uma planta com esse código neste setor." });
        }
        throw error;
      } finally { client.release(); }
    },
  );

  // Visão consolidada para a página de detalhes da planta.
  app.get<{ Params: { id: string } }>(
    "/plants/:id/detail",
    { schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();

      const plantResult = await pool.query(
        `SELECT
           p.id, p.sector_id AS "sectorId", p.species_id AS "speciesId",
           p.code, p.name, p.description, p.planted_at AS "plantedAt",
           p.latitude, p.longitude, p.irrigation_status AS "irrigationStatus",
           p.status, p.observations, p.created_at AS "createdAt",
           p.updated_at AS "updatedAt", p.created_by_user_id AS "createdByUserId",
           creator.name AS "createdBy",
           s.name AS "sectorName", s.nucleus_id AS "nucleusId",
           n.name AS "nucleusName", n.city AS "nucleusCity", n.state AS "nucleusState",
           ps.common_name AS "speciesName", ps.scientific_name AS "scientificName"
         FROM plants p
         INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
         INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
         LEFT JOIN plant_species ps ON ps.id = p.species_id
         LEFT JOIN users creator ON creator.id = p.created_by_user_id
        WHERE p.id = $1
        LIMIT 1`,
        [request.params.id],
      );
      const plant = plantResult.rows[0] as (Record<string, unknown> & { nucleusId: string }) | undefined;
      if (!plant) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });

      const allowed = await checkNucleusAccess(request, reply, plant.nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;

      const [photosResult, activitiesResult, irrigationResult, qrResult, activityCountResult] = await Promise.all([
        pool.query(
          `SELECT pp.id, pp.caption, pp.is_cover AS "isCover", pp.is_public AS "isPublic",
                  pp.taken_at AS "takenAt", pp.created_at AS "createdAt",
                  pp.created_by_user_id AS "createdByUserId", uploader.name AS "createdBy",
                  ma.object_key AS "objectKey", ma.original_name AS "originalName",
                  ma.content_type AS "contentType", ma.size_bytes AS "sizeBytes"
             FROM plant_photos pp
             INNER JOIN media_assets ma ON ma.id = pp.media_asset_id
             LEFT JOIN users uploader ON uploader.id = pp.created_by_user_id
            WHERE pp.plant_id = $1
            ORDER BY pp.is_cover DESC, pp.created_at DESC
            LIMIT 50`,
          [request.params.id],
        ),
        pool.query(
          `SELECT ca.id, ca.activity_type AS "activityType", ca.title, ca.description,
                  ca.performed_at AS "performedAt", ca.performed_by AS "performedBy",
                  ca.recorded_at AS "recordedAt", ca.recorded_by_user_id AS "recordedByUserId",
                  recorder.name AS "recordedBy", ca.created_at AS "createdAt"
             FROM care_activities ca
             LEFT JOIN users recorder ON recorder.id = ca.recorded_by_user_id
            WHERE ca.plant_id = $1
            ORDER BY ca.performed_at DESC, ca.created_at DESC
            LIMIT 50`,
          [request.params.id],
        ),
        pool.query(
          `SELECT id, system_type AS "systemType", frequency_per_week AS "frequencyPerWeek",
                  schedule_description AS "scheduleDescription", notes,
                  updated_by_user_id AS "updatedByUserId", updated_at AS "updatedAt"
             FROM sector_irrigation_settings
            WHERE sector_id = $1
            LIMIT 1`,
          [plant.sectorId],
        ),
        pool.query(
          `SELECT id, public_token AS token, is_active AS "isActive", created_at AS "createdAt"
             FROM qr_codes WHERE plant_id = $1 LIMIT 1`,
          [request.params.id],
        ),
        pool.query<{ total: string }>(
          "SELECT COUNT(*)::text AS total FROM care_activities WHERE plant_id = $1",
          [request.params.id],
        ),
      ]);

      const photos = await Promise.all(photosResult.rows.map(async (photo) => {
        const { objectKey, ...metadata } = photo as Record<string, unknown> & { objectKey: string };
        return { ...metadata, url: await signedPhotoUrl(objectKey) };
      }));

      const qr = qrResult.rows[0] as { id: string; token: string; isActive: boolean; createdAt: Date } | undefined;
      return reply.send({
        data: {
          plant,
          photos,
          activities: {
            data: activitiesResult.rows,
            total: Number(activityCountResult.rows[0]?.total ?? 0),
            limit: 50,
          },
          irrigation: irrigationResult.rows[0] ?? null,
          qrCode: qr ? {
            id: qr.id,
            targetType: "plant",
            targetId: request.params.id,
            token: qr.token,
            publicPath: `/public/qr/${qr.token}`,
            isActive: qr.isActive,
            createdAt: qr.createdAt,
          } : null,
        },
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/plants/:id",
    { schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();
      const result = await pool.query<PlantRow>(
        `SELECT ${plantFields} FROM plants p
          INNER JOIN sectors s ON s.id = p.sector_id
          INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
          INNER JOIN users u ON u.id = $2 AND u.is_active = TRUE
         WHERE p.id = $1 AND s.is_active = TRUE AND (
           u.system_role = 'admin' OR EXISTS (
             SELECT 1 FROM nucleus_members nm
              WHERE nm.nucleus_id = s.nucleus_id AND nm.user_id = u.id AND nm.is_active = TRUE
           )
         ) LIMIT 1`,
        [request.params.id, request.user.sub],
      );
      if (!result.rows[0]) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
      return reply.send({ data: result.rows[0] });
    },
  );

  app.put<{ Params: { id: string }; Body: PlantBody }>(
    "/plants/:id",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["sectorId"], additionalProperties: false, properties: bodyProperties },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const client = await pool.connect();
      let started = false;
      try {
        await client.query("BEGIN"); started = true;
        const existing = await client.query<PlantRow>(
          `SELECT ${plantFields} FROM plants p
            INNER JOIN sectors s ON s.id = p.sector_id
            INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
          INNER JOIN users u ON u.id = $2 AND u.is_active = TRUE
           WHERE p.id = $1 AND p.status <> 'removed' AND s.is_active = TRUE AND (
             u.system_role = 'admin' OR EXISTS (
               SELECT 1 FROM nucleus_members nm WHERE nm.nucleus_id = s.nucleus_id
                AND nm.user_id = u.id AND nm.is_active = TRUE
             )
           ) FOR UPDATE OF p`,
          [request.params.id, request.user.sub],
        );
        const before = existing.rows[0];
        if (!before) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
        }
        if ((request.body.latitude == null) !== (request.body.longitude == null)) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(400).send({ error: "INVALID_COORDINATES", message: "Latitude e longitude devem ser informadas juntas." });
        }
        const invalid = await validatePlantReferences(client, before.nucleus_id, request.body.sectorId, request.body.speciesId ?? null);
        if (invalid) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(400).send({ error: invalid, message: invalid === "INVALID_SECTOR" ? "O setor informado não existe, está inativo ou não pertence a este núcleo." : "A espécie informada não existe." });
        }
        const body = request.body;
        const updated = await client.query<PlantRow>(
          `UPDATE plants SET sector_id=$2, species_id=$3, code=$4, name=$5, description=$6,
             planted_at=$7, latitude=$8, longitude=$9, irrigation_status=$10, status=$11,
             observations=$12, updated_at=NOW()
           WHERE id=$1
           RETURNING id, sector_id, NULL::uuid AS nucleus_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id, created_at, updated_at`,
          [
            before.id,
            body.sectorId,
            body.speciesId === undefined ? before.species_id : body.speciesId,
            body.code === undefined ? before.code : body.code?.trim() || null,
            body.name === undefined ? before.name : body.name?.trim() || null,
            body.description === undefined ? before.description : body.description,
            body.plantedAt === undefined ? before.planted_at : body.plantedAt,
            body.latitude === undefined ? before.latitude : body.latitude,
            body.longitude === undefined ? before.longitude : body.longitude,
            body.irrigationStatus ?? before.irrigation_status,
            body.status ?? before.status,
            body.observations === undefined ? before.observations : body.observations,
          ],
        );
        const after = updated.rows[0]; after.nucleus_id = before.nucleus_id;
        await recordPlantAudit(client, { nucleusId: before.nucleus_id, actorUserId: request.user.sub, plantId: before.id, action: "update", beforeData: before, afterData: after });
        await client.query("COMMIT"); started = false;
        return reply.send({ data: after });
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          return reply.code(409).send({ error: "CONFLICT", message: "Já existe uma planta com esse código neste setor." });
        }
        throw error;
      } finally { client.release(); }
    },
  );

  app.patch<{ Params: { id: string }; Body: PlantStatusBody }>(
    "/plants/:id/status",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["status"], additionalProperties: false, properties: { status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] } } },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const client = await pool.connect();
      let started = false;
      try {
        await client.query("BEGIN"); started = true;
        const existing = await client.query<PlantRow>(
          `SELECT ${plantFields} FROM plants p INNER JOIN sectors s ON s.id=p.sector_id
            INNER JOIN nuclei n ON n.id=s.nucleus_id AND n.is_active=TRUE
            INNER JOIN users u ON u.id=$2 AND u.is_active=TRUE
           WHERE p.id=$1 AND p.status <> 'removed' AND s.is_active=TRUE AND (
             u.system_role='admin' OR EXISTS (
               SELECT 1 FROM nucleus_members nm WHERE nm.nucleus_id=s.nucleus_id AND nm.user_id=u.id AND nm.is_active=TRUE
             )
           ) FOR UPDATE OF p`,
          [request.params.id, request.user.sub],
        );
        const before = existing.rows[0];
        if (!before) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
        }
        const updated = await client.query<PlantRow>(
          `UPDATE plants SET status=$2, updated_at=NOW() WHERE id=$1
           RETURNING id, sector_id, NULL::uuid AS nucleus_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id, created_at, updated_at`,
          [before.id, request.body.status],
        );
        const after = updated.rows[0]; after.nucleus_id = before.nucleus_id;
        await recordPlantAudit(client, { nucleusId: before.nucleus_id, actorUserId: request.user.sub, plantId: before.id, action: request.body.status === "removed" ? "delete" : "update", beforeData: before, afterData: after });
        await client.query("COMMIT"); started = false;
        return reply.send({ data: after });
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    },
  );
}
)::BIGINT)::TEXT AS max_number FROM plants WHERE sector_id = $1 AND left(code, length($2)) = $2 AND code ~ '[0-9]+  // Lista plantas dentro do escopo autorizado do usuário.
  app.get<{
    Querystring: {
      nucleusId?: string;
      sectorId?: string;
      speciesId?: string;
      status?: PlantStatus;
      search?: string;
      page?: number;
      limit?: number;
    };
  }>(
    "/plants",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            nucleusId: { type: "string", format: "uuid" },
            sectorId: { type: "string", format: "uuid" },
            speciesId: { type: "string", format: "uuid" },
            status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] },
            search: { type: "string", maxLength: 160 },
            page: { type: "integer", minimum: 1, default: 1 },
            limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
          },
        },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const userId = request.user.sub;
      const { nucleusId, sectorId, speciesId, status, search } = request.query;
      const page = request.query.page ?? 1;
      const limit = request.query.limit ?? 20;
      const offset = (page - 1) * limit;

      const userResult = await pool.query<{ system_role: "admin" | "user" }>(
        "SELECT system_role FROM users WHERE id = $1 AND is_active = TRUE",
        [userId],
      );
      const user = userResult.rows[0];
      if (!user) {
        return reply.code(401).send({ error: "UNAUTHORIZED", message: "Usuário inexistente ou inativo." });
      }

      let scopedNucleusId: string | null = nucleusId ?? null;
      if (user.system_role !== "admin") {
        if (nucleusId) {
          const access = await checkNucleusAccess(request, reply, nucleusId, ["monitor", "collaborator"]);
          if (!access) return;
        } else {
          const memberships = await pool.query<{ nucleus_id: string }>(
            `SELECT nm.nucleus_id
               FROM nucleus_members nm
               INNER JOIN nuclei n ON n.id = nm.nucleus_id AND n.is_active = TRUE
              WHERE nm.user_id = $1 AND nm.is_active = TRUE
              ORDER BY nm.nucleus_id`,
            [userId],
          );
          if (memberships.rows.length === 0) {
            return reply.code(403).send({ error: "FORBIDDEN", message: "Você não possui acesso a nenhum núcleo." });
          }
          if (memberships.rows.length > 1) {
            return reply.code(400).send({ error: "NUCLEUS_REQUIRED", message: "Informe nucleusId para selecionar um núcleo." });
          }
          scopedNucleusId = memberships.rows[0].nucleus_id;
        }
      }

      const filters = [
        "($1::uuid IS NULL OR s.nucleus_id = $1)",
        "($2::uuid IS NULL OR p.sector_id = $2)",
        "($3::uuid IS NULL OR p.species_id = $3)",
        "($4::varchar IS NOT NULL OR p.status <> 'removed')",
        "($4::varchar IS NULL OR p.status = $4)",
        "($5::varchar IS NULL OR p.name ILIKE '%' || $5 || '%' OR p.code ILIKE '%' || $5 || '%' OR ps.common_name ILIKE '%' || $5 || '%')",
      ];
      const values = [scopedNucleusId, sectorId ?? null, speciesId ?? null, status ?? null, search?.trim() || null];

      const fromSql = `FROM plants p
        INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
        INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
        LEFT JOIN plant_species ps ON ps.id = p.species_id
        WHERE ${filters.join(" AND ")}`;

      const [countResult, result] = await Promise.all([
        pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total ${fromSql}`, values),
        pool.query(
          `SELECT
             p.id,
             p.sector_id AS "sectorId",
             s.name AS "sectorName",
             s.nucleus_id AS "nucleusId",
             n.name AS "nucleusName",
             p.species_id AS "speciesId",
             ps.common_name AS "speciesName",
             p.code,
             p.name,
             p.description,
             p.planted_at AS "plantedAt",
             p.latitude,
             p.longitude,
             p.irrigation_status AS "irrigationStatus",
             p.status,
             p.observations,
             p.created_at AS "createdAt",
             p.updated_at AS "updatedAt"
           ${fromSql}
           ORDER BY p.created_at DESC, p.id
           LIMIT $6 OFFSET $7`,
          [...values, limit, offset],
        ),
      ]);

      const total = Number(countResult.rows[0]?.total ?? 0);
      return reply.send({
        data: result.rows,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    },
  );

  app.get<{ Params: { nucleusId: string }; Querystring: { status?: PlantStatus; sectorId?: string } }>(
    "/nuclei/:nucleusId/plants",
    {
      schema: {
        params: { type: "object", required: ["nucleusId"], properties: { nucleusId: { type: "string", format: "uuid" } } },
        querystring: {
          type: "object", additionalProperties: false,
          properties: {
            status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] },
            sectorId: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (request, reply) => {
      const allowed = await checkNucleusAccess(request, reply, request.params.nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;
      const result = await pool.query<PlantRow>(
        `SELECT ${plantFields} FROM plants p
          INNER JOIN sectors s ON s.id = p.sector_id
         WHERE s.nucleus_id = $1 AND s.is_active = TRUE
           AND ($2::varchar IS NULL OR p.status = $2)
           AND ($3::uuid IS NULL OR p.sector_id = $3)
         ORDER BY p.created_at DESC`,
        [request.params.nucleusId, request.query.status ?? null, request.query.sectorId ?? null],
      );
      return reply.send({ data: result.rows, total: result.rowCount ?? 0 });
    },
  );

  app.post<{ Params: { nucleusId: string }; Body: PlantBody }>(
    "/nuclei/:nucleusId/plants",
    {
      schema: {
        params: { type: "object", required: ["nucleusId"], properties: { nucleusId: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["sectorId"], additionalProperties: false, properties: bodyProperties },
      },
    },
    async (request, reply) => {
      const { nucleusId } = request.params;
      const allowed = await checkNucleusAccess(request, reply, nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;
      const body = request.body;
      if ((body.latitude == null) !== (body.longitude == null)) {
        return reply.code(400).send({ error: "INVALID_COORDINATES", message: "Latitude e longitude devem ser informadas juntas." });
      }

      const client = await pool.connect();
      let started = false;
      try {
        await client.query("BEGIN"); started = true;
        const invalid = await validatePlantReferences(client, nucleusId, body.sectorId, body.speciesId ?? null);
        if (invalid) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(400).send({ error: invalid, message: invalid === "INVALID_SECTOR" ? "O setor informado não existe, está inativo ou não pertence a este núcleo." : "A espécie informada não existe." });
        }
        const inserted = await client.query<PlantRow>(
          `INSERT INTO plants (sector_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           RETURNING id, sector_id, NULL::uuid AS nucleus_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id, created_at, updated_at`,
          [body.sectorId, body.speciesId ?? null, body.code?.trim() || null, body.name?.trim() || null, body.description ?? null, body.plantedAt ?? null, body.latitude ?? null, body.longitude ?? null, body.irrigationStatus ?? "unknown", body.status ?? "active", body.observations ?? null, request.user.sub],
        );
        const plant = inserted.rows[0];
        plant.nucleus_id = nucleusId;
        await recordPlantAudit(client, { nucleusId, actorUserId: request.user.sub, plantId: plant.id, action: "create", beforeData: null, afterData: plant });

        // Cada planta recebe um QR Code público no mesmo commit do cadastro.
        const qrResult = await client.query<{ id: string; public_token: string; is_active: boolean; created_at: Date }>(
          `INSERT INTO qr_codes (plant_id, public_token)
           VALUES ($1, $2)
           RETURNING id, public_token, is_active, created_at`,
          [plant.id, randomBytes(32).toString("base64url")],
        );
        const qr = qrResult.rows[0];
        await client.query(
          `INSERT INTO audit_events (nucleus_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
           VALUES ($1, $2, 'qr_code', $3, 'create', NULL, $4)`,
          [nucleusId, request.user.sub, qr.id, qr],
        );

        await client.query("COMMIT"); started = false;
        return reply.code(201).send({
          data: plant,
          qrCode: { id: qr.id, token: qr.public_token, publicPath: `/public/qr/${qr.public_token}`, isActive: qr.is_active, createdAt: qr.created_at },
        });
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          return reply.code(409).send({ error: "CONFLICT", message: "Já existe uma planta com esse código neste setor." });
        }
        throw error;
      } finally { client.release(); }
    },
  );

  // Visão consolidada para a página de detalhes da planta.
  app.get<{ Params: { id: string } }>(
    "/plants/:id/detail",
    { schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();

      const plantResult = await pool.query(
        `SELECT
           p.id, p.sector_id AS "sectorId", p.species_id AS "speciesId",
           p.code, p.name, p.description, p.planted_at AS "plantedAt",
           p.latitude, p.longitude, p.irrigation_status AS "irrigationStatus",
           p.status, p.observations, p.created_at AS "createdAt",
           p.updated_at AS "updatedAt", p.created_by_user_id AS "createdByUserId",
           creator.name AS "createdBy",
           s.name AS "sectorName", s.nucleus_id AS "nucleusId",
           n.name AS "nucleusName", n.city AS "nucleusCity", n.state AS "nucleusState",
           ps.common_name AS "speciesName", ps.scientific_name AS "scientificName"
         FROM plants p
         INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
         INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
         LEFT JOIN plant_species ps ON ps.id = p.species_id
         LEFT JOIN users creator ON creator.id = p.created_by_user_id
        WHERE p.id = $1
        LIMIT 1`,
        [request.params.id],
      );
      const plant = plantResult.rows[0] as (Record<string, unknown> & { nucleusId: string }) | undefined;
      if (!plant) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });

      const allowed = await checkNucleusAccess(request, reply, plant.nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;

      const [photosResult, activitiesResult, irrigationResult, qrResult, activityCountResult] = await Promise.all([
        pool.query(
          `SELECT pp.id, pp.caption, pp.is_cover AS "isCover", pp.is_public AS "isPublic",
                  pp.taken_at AS "takenAt", pp.created_at AS "createdAt",
                  pp.created_by_user_id AS "createdByUserId", uploader.name AS "createdBy",
                  ma.object_key AS "objectKey", ma.original_name AS "originalName",
                  ma.content_type AS "contentType", ma.size_bytes AS "sizeBytes"
             FROM plant_photos pp
             INNER JOIN media_assets ma ON ma.id = pp.media_asset_id
             LEFT JOIN users uploader ON uploader.id = pp.created_by_user_id
            WHERE pp.plant_id = $1
            ORDER BY pp.is_cover DESC, pp.created_at DESC
            LIMIT 50`,
          [request.params.id],
        ),
        pool.query(
          `SELECT ca.id, ca.activity_type AS "activityType", ca.title, ca.description,
                  ca.performed_at AS "performedAt", ca.performed_by AS "performedBy",
                  ca.recorded_at AS "recordedAt", ca.recorded_by_user_id AS "recordedByUserId",
                  recorder.name AS "recordedBy", ca.created_at AS "createdAt"
             FROM care_activities ca
             LEFT JOIN users recorder ON recorder.id = ca.recorded_by_user_id
            WHERE ca.plant_id = $1
            ORDER BY ca.performed_at DESC, ca.created_at DESC
            LIMIT 50`,
          [request.params.id],
        ),
        pool.query(
          `SELECT id, system_type AS "systemType", frequency_per_week AS "frequencyPerWeek",
                  schedule_description AS "scheduleDescription", notes,
                  updated_by_user_id AS "updatedByUserId", updated_at AS "updatedAt"
             FROM sector_irrigation_settings
            WHERE sector_id = $1
            LIMIT 1`,
          [plant.sectorId],
        ),
        pool.query(
          `SELECT id, public_token AS token, is_active AS "isActive", created_at AS "createdAt"
             FROM qr_codes WHERE plant_id = $1 LIMIT 1`,
          [request.params.id],
        ),
        pool.query<{ total: string }>(
          "SELECT COUNT(*)::text AS total FROM care_activities WHERE plant_id = $1",
          [request.params.id],
        ),
      ]);

      const photos = await Promise.all(photosResult.rows.map(async (photo) => {
        const { objectKey, ...metadata } = photo as Record<string, unknown> & { objectKey: string };
        return { ...metadata, url: await signedPhotoUrl(objectKey) };
      }));

      const qr = qrResult.rows[0] as { id: string; token: string; isActive: boolean; createdAt: Date } | undefined;
      return reply.send({
        data: {
          plant,
          photos,
          activities: {
            data: activitiesResult.rows,
            total: Number(activityCountResult.rows[0]?.total ?? 0),
            limit: 50,
          },
          irrigation: irrigationResult.rows[0] ?? null,
          qrCode: qr ? {
            id: qr.id,
            targetType: "plant",
            targetId: request.params.id,
            token: qr.token,
            publicPath: `/public/qr/${qr.token}`,
            isActive: qr.isActive,
            createdAt: qr.createdAt,
          } : null,
        },
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/plants/:id",
    { schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();
      const result = await pool.query<PlantRow>(
        `SELECT ${plantFields} FROM plants p
          INNER JOIN sectors s ON s.id = p.sector_id
          INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
          INNER JOIN users u ON u.id = $2 AND u.is_active = TRUE
         WHERE p.id = $1 AND s.is_active = TRUE AND (
           u.system_role = 'admin' OR EXISTS (
             SELECT 1 FROM nucleus_members nm
              WHERE nm.nucleus_id = s.nucleus_id AND nm.user_id = u.id AND nm.is_active = TRUE
           )
         ) LIMIT 1`,
        [request.params.id, request.user.sub],
      );
      if (!result.rows[0]) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
      return reply.send({ data: result.rows[0] });
    },
  );

  app.put<{ Params: { id: string }; Body: PlantBody }>(
    "/plants/:id",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["sectorId"], additionalProperties: false, properties: bodyProperties },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const client = await pool.connect();
      let started = false;
      try {
        await client.query("BEGIN"); started = true;
        const existing = await client.query<PlantRow>(
          `SELECT ${plantFields} FROM plants p
            INNER JOIN sectors s ON s.id = p.sector_id
            INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
          INNER JOIN users u ON u.id = $2 AND u.is_active = TRUE
           WHERE p.id = $1 AND p.status <> 'removed' AND s.is_active = TRUE AND (
             u.system_role = 'admin' OR EXISTS (
               SELECT 1 FROM nucleus_members nm WHERE nm.nucleus_id = s.nucleus_id
                AND nm.user_id = u.id AND nm.is_active = TRUE
             )
           ) FOR UPDATE OF p`,
          [request.params.id, request.user.sub],
        );
        const before = existing.rows[0];
        if (!before) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
        }
        if ((request.body.latitude == null) !== (request.body.longitude == null)) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(400).send({ error: "INVALID_COORDINATES", message: "Latitude e longitude devem ser informadas juntas." });
        }
        const invalid = await validatePlantReferences(client, before.nucleus_id, request.body.sectorId, request.body.speciesId ?? null);
        if (invalid) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(400).send({ error: invalid, message: invalid === "INVALID_SECTOR" ? "O setor informado não existe, está inativo ou não pertence a este núcleo." : "A espécie informada não existe." });
        }
        const body = request.body;
        const updated = await client.query<PlantRow>(
          `UPDATE plants SET sector_id=$2, species_id=$3, code=$4, name=$5, description=$6,
             planted_at=$7, latitude=$8, longitude=$9, irrigation_status=$10, status=$11,
             observations=$12, updated_at=NOW()
           WHERE id=$1
           RETURNING id, sector_id, NULL::uuid AS nucleus_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id, created_at, updated_at`,
          [
            before.id,
            body.sectorId,
            body.speciesId === undefined ? before.species_id : body.speciesId,
            body.code === undefined ? before.code : body.code?.trim() || null,
            body.name === undefined ? before.name : body.name?.trim() || null,
            body.description === undefined ? before.description : body.description,
            body.plantedAt === undefined ? before.planted_at : body.plantedAt,
            body.latitude === undefined ? before.latitude : body.latitude,
            body.longitude === undefined ? before.longitude : body.longitude,
            body.irrigationStatus ?? before.irrigation_status,
            body.status ?? before.status,
            body.observations === undefined ? before.observations : body.observations,
          ],
        );
        const after = updated.rows[0]; after.nucleus_id = before.nucleus_id;
        await recordPlantAudit(client, { nucleusId: before.nucleus_id, actorUserId: request.user.sub, plantId: before.id, action: "update", beforeData: before, afterData: after });
        await client.query("COMMIT"); started = false;
        return reply.send({ data: after });
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          return reply.code(409).send({ error: "CONFLICT", message: "Já existe uma planta com esse código neste setor." });
        }
        throw error;
      } finally { client.release(); }
    },
  );

  app.patch<{ Params: { id: string }; Body: PlantStatusBody }>(
    "/plants/:id/status",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["status"], additionalProperties: false, properties: { status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] } } },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const client = await pool.connect();
      let started = false;
      try {
        await client.query("BEGIN"); started = true;
        const existing = await client.query<PlantRow>(
          `SELECT ${plantFields} FROM plants p INNER JOIN sectors s ON s.id=p.sector_id
            INNER JOIN nuclei n ON n.id=s.nucleus_id AND n.is_active=TRUE
            INNER JOIN users u ON u.id=$2 AND u.is_active=TRUE
           WHERE p.id=$1 AND p.status <> 'removed' AND s.is_active=TRUE AND (
             u.system_role='admin' OR EXISTS (
               SELECT 1 FROM nucleus_members nm WHERE nm.nucleus_id=s.nucleus_id AND nm.user_id=u.id AND nm.is_active=TRUE
             )
           ) FOR UPDATE OF p`,
          [request.params.id, request.user.sub],
        );
        const before = existing.rows[0];
        if (!before) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
        }
        const updated = await client.query<PlantRow>(
          `UPDATE plants SET status=$2, updated_at=NOW() WHERE id=$1
           RETURNING id, sector_id, NULL::uuid AS nucleus_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id, created_at, updated_at`,
          [before.id, request.body.status],
        );
        const after = updated.rows[0]; after.nucleus_id = before.nucleus_id;
        await recordPlantAudit(client, { nucleusId: before.nucleus_id, actorUserId: request.user.sub, plantId: before.id, action: request.body.status === "removed" ? "delete" : "update", beforeData: before, afterData: after });
        await client.query("COMMIT"); started = false;
        return reply.send({ data: after });
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    },
  );
}
",
        [sector.id, prefix],
      );
      const nextNumber = Number(maxResult.rows[0]?.max_number ?? 0) + 1;
      const width = Math.max(3, lastCode.match(/[0-9]+$/)?.[0].length ?? 3);
      return reply.send({ data: { code: prefix + String(nextNumber).padStart(width, "0") } });
    },
  );

  // Lista plantas dentro do escopo autorizado do usuário.
  app.get<{
    Querystring: {
      nucleusId?: string;
      sectorId?: string;
      speciesId?: string;
      status?: PlantStatus;
      search?: string;
      page?: number;
      limit?: number;
    };
  }>(
    "/plants",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            nucleusId: { type: "string", format: "uuid" },
            sectorId: { type: "string", format: "uuid" },
            speciesId: { type: "string", format: "uuid" },
            status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] },
            search: { type: "string", maxLength: 160 },
            page: { type: "integer", minimum: 1, default: 1 },
            limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
          },
        },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const userId = request.user.sub;
      const { nucleusId, sectorId, speciesId, status, search } = request.query;
      const page = request.query.page ?? 1;
      const limit = request.query.limit ?? 20;
      const offset = (page - 1) * limit;

      const userResult = await pool.query<{ system_role: "admin" | "user" }>(
        "SELECT system_role FROM users WHERE id = $1 AND is_active = TRUE",
        [userId],
      );
      const user = userResult.rows[0];
      if (!user) {
        return reply.code(401).send({ error: "UNAUTHORIZED", message: "Usuário inexistente ou inativo." });
      }

      let scopedNucleusId: string | null = nucleusId ?? null;
      if (user.system_role !== "admin") {
        if (nucleusId) {
          const access = await checkNucleusAccess(request, reply, nucleusId, ["monitor", "collaborator"]);
          if (!access) return;
        } else {
          const memberships = await pool.query<{ nucleus_id: string }>(
            `SELECT nm.nucleus_id
               FROM nucleus_members nm
               INNER JOIN nuclei n ON n.id = nm.nucleus_id AND n.is_active = TRUE
              WHERE nm.user_id = $1 AND nm.is_active = TRUE
              ORDER BY nm.nucleus_id`,
            [userId],
          );
          if (memberships.rows.length === 0) {
            return reply.code(403).send({ error: "FORBIDDEN", message: "Você não possui acesso a nenhum núcleo." });
          }
          if (memberships.rows.length > 1) {
            return reply.code(400).send({ error: "NUCLEUS_REQUIRED", message: "Informe nucleusId para selecionar um núcleo." });
          }
          scopedNucleusId = memberships.rows[0].nucleus_id;
        }
      }

      const filters = [
        "($1::uuid IS NULL OR s.nucleus_id = $1)",
        "($2::uuid IS NULL OR p.sector_id = $2)",
        "($3::uuid IS NULL OR p.species_id = $3)",
        "($4::varchar IS NOT NULL OR p.status <> 'removed')",
        "($4::varchar IS NULL OR p.status = $4)",
        "($5::varchar IS NULL OR p.name ILIKE '%' || $5 || '%' OR p.code ILIKE '%' || $5 || '%' OR ps.common_name ILIKE '%' || $5 || '%')",
      ];
      const values = [scopedNucleusId, sectorId ?? null, speciesId ?? null, status ?? null, search?.trim() || null];

      const fromSql = `FROM plants p
        INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
        INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
        LEFT JOIN plant_species ps ON ps.id = p.species_id
        WHERE ${filters.join(" AND ")}`;

      const [countResult, result] = await Promise.all([
        pool.query<{ total: string }>(`SELECT COUNT(*)::text AS total ${fromSql}`, values),
        pool.query(
          `SELECT
             p.id,
             p.sector_id AS "sectorId",
             s.name AS "sectorName",
             s.nucleus_id AS "nucleusId",
             n.name AS "nucleusName",
             p.species_id AS "speciesId",
             ps.common_name AS "speciesName",
             p.code,
             p.name,
             p.description,
             p.planted_at AS "plantedAt",
             p.latitude,
             p.longitude,
             p.irrigation_status AS "irrigationStatus",
             p.status,
             p.observations,
             p.created_at AS "createdAt",
             p.updated_at AS "updatedAt"
           ${fromSql}
           ORDER BY p.created_at DESC, p.id
           LIMIT $6 OFFSET $7`,
          [...values, limit, offset],
        ),
      ]);

      const total = Number(countResult.rows[0]?.total ?? 0);
      return reply.send({
        data: result.rows,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    },
  );

  app.get<{ Params: { nucleusId: string }; Querystring: { status?: PlantStatus; sectorId?: string } }>(
    "/nuclei/:nucleusId/plants",
    {
      schema: {
        params: { type: "object", required: ["nucleusId"], properties: { nucleusId: { type: "string", format: "uuid" } } },
        querystring: {
          type: "object", additionalProperties: false,
          properties: {
            status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] },
            sectorId: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (request, reply) => {
      const allowed = await checkNucleusAccess(request, reply, request.params.nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;
      const result = await pool.query<PlantRow>(
        `SELECT ${plantFields} FROM plants p
          INNER JOIN sectors s ON s.id = p.sector_id
         WHERE s.nucleus_id = $1 AND s.is_active = TRUE
           AND ($2::varchar IS NULL OR p.status = $2)
           AND ($3::uuid IS NULL OR p.sector_id = $3)
         ORDER BY p.created_at DESC`,
        [request.params.nucleusId, request.query.status ?? null, request.query.sectorId ?? null],
      );
      return reply.send({ data: result.rows, total: result.rowCount ?? 0 });
    },
  );

  app.post<{ Params: { nucleusId: string }; Body: PlantBody }>(
    "/nuclei/:nucleusId/plants",
    {
      schema: {
        params: { type: "object", required: ["nucleusId"], properties: { nucleusId: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["sectorId"], additionalProperties: false, properties: bodyProperties },
      },
    },
    async (request, reply) => {
      const { nucleusId } = request.params;
      const allowed = await checkNucleusAccess(request, reply, nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;
      const body = request.body;
      if ((body.latitude == null) !== (body.longitude == null)) {
        return reply.code(400).send({ error: "INVALID_COORDINATES", message: "Latitude e longitude devem ser informadas juntas." });
      }

      const client = await pool.connect();
      let started = false;
      try {
        await client.query("BEGIN"); started = true;
        const invalid = await validatePlantReferences(client, nucleusId, body.sectorId, body.speciesId ?? null);
        if (invalid) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(400).send({ error: invalid, message: invalid === "INVALID_SECTOR" ? "O setor informado não existe, está inativo ou não pertence a este núcleo." : "A espécie informada não existe." });
        }
        const inserted = await client.query<PlantRow>(
          `INSERT INTO plants (sector_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           RETURNING id, sector_id, NULL::uuid AS nucleus_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id, created_at, updated_at`,
          [body.sectorId, body.speciesId ?? null, body.code?.trim() || null, body.name?.trim() || null, body.description ?? null, body.plantedAt ?? null, body.latitude ?? null, body.longitude ?? null, body.irrigationStatus ?? "unknown", body.status ?? "active", body.observations ?? null, request.user.sub],
        );
        const plant = inserted.rows[0];
        plant.nucleus_id = nucleusId;
        await recordPlantAudit(client, { nucleusId, actorUserId: request.user.sub, plantId: plant.id, action: "create", beforeData: null, afterData: plant });

        // Cada planta recebe um QR Code público no mesmo commit do cadastro.
        const qrResult = await client.query<{ id: string; public_token: string; is_active: boolean; created_at: Date }>(
          `INSERT INTO qr_codes (plant_id, public_token)
           VALUES ($1, $2)
           RETURNING id, public_token, is_active, created_at`,
          [plant.id, randomBytes(32).toString("base64url")],
        );
        const qr = qrResult.rows[0];
        await client.query(
          `INSERT INTO audit_events (nucleus_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
           VALUES ($1, $2, 'qr_code', $3, 'create', NULL, $4)`,
          [nucleusId, request.user.sub, qr.id, qr],
        );

        await client.query("COMMIT"); started = false;
        return reply.code(201).send({
          data: plant,
          qrCode: { id: qr.id, token: qr.public_token, publicPath: `/public/qr/${qr.public_token}`, isActive: qr.is_active, createdAt: qr.created_at },
        });
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          return reply.code(409).send({ error: "CONFLICT", message: "Já existe uma planta com esse código neste setor." });
        }
        throw error;
      } finally { client.release(); }
    },
  );

  // Visão consolidada para a página de detalhes da planta.
  app.get<{ Params: { id: string } }>(
    "/plants/:id/detail",
    { schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();

      const plantResult = await pool.query(
        `SELECT
           p.id, p.sector_id AS "sectorId", p.species_id AS "speciesId",
           p.code, p.name, p.description, p.planted_at AS "plantedAt",
           p.latitude, p.longitude, p.irrigation_status AS "irrigationStatus",
           p.status, p.observations, p.created_at AS "createdAt",
           p.updated_at AS "updatedAt", p.created_by_user_id AS "createdByUserId",
           creator.name AS "createdBy",
           s.name AS "sectorName", s.nucleus_id AS "nucleusId",
           n.name AS "nucleusName", n.city AS "nucleusCity", n.state AS "nucleusState",
           ps.common_name AS "speciesName", ps.scientific_name AS "scientificName"
         FROM plants p
         INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
         INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
         LEFT JOIN plant_species ps ON ps.id = p.species_id
         LEFT JOIN users creator ON creator.id = p.created_by_user_id
        WHERE p.id = $1
        LIMIT 1`,
        [request.params.id],
      );
      const plant = plantResult.rows[0] as (Record<string, unknown> & { nucleusId: string }) | undefined;
      if (!plant) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });

      const allowed = await checkNucleusAccess(request, reply, plant.nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;

      const [photosResult, activitiesResult, irrigationResult, qrResult, activityCountResult] = await Promise.all([
        pool.query(
          `SELECT pp.id, pp.caption, pp.is_cover AS "isCover", pp.is_public AS "isPublic",
                  pp.taken_at AS "takenAt", pp.created_at AS "createdAt",
                  pp.created_by_user_id AS "createdByUserId", uploader.name AS "createdBy",
                  ma.object_key AS "objectKey", ma.original_name AS "originalName",
                  ma.content_type AS "contentType", ma.size_bytes AS "sizeBytes"
             FROM plant_photos pp
             INNER JOIN media_assets ma ON ma.id = pp.media_asset_id
             LEFT JOIN users uploader ON uploader.id = pp.created_by_user_id
            WHERE pp.plant_id = $1
            ORDER BY pp.is_cover DESC, pp.created_at DESC
            LIMIT 50`,
          [request.params.id],
        ),
        pool.query(
          `SELECT ca.id, ca.activity_type AS "activityType", ca.title, ca.description,
                  ca.performed_at AS "performedAt", ca.performed_by AS "performedBy",
                  ca.recorded_at AS "recordedAt", ca.recorded_by_user_id AS "recordedByUserId",
                  recorder.name AS "recordedBy", ca.created_at AS "createdAt"
             FROM care_activities ca
             LEFT JOIN users recorder ON recorder.id = ca.recorded_by_user_id
            WHERE ca.plant_id = $1
            ORDER BY ca.performed_at DESC, ca.created_at DESC
            LIMIT 50`,
          [request.params.id],
        ),
        pool.query(
          `SELECT id, system_type AS "systemType", frequency_per_week AS "frequencyPerWeek",
                  schedule_description AS "scheduleDescription", notes,
                  updated_by_user_id AS "updatedByUserId", updated_at AS "updatedAt"
             FROM sector_irrigation_settings
            WHERE sector_id = $1
            LIMIT 1`,
          [plant.sectorId],
        ),
        pool.query(
          `SELECT id, public_token AS token, is_active AS "isActive", created_at AS "createdAt"
             FROM qr_codes WHERE plant_id = $1 LIMIT 1`,
          [request.params.id],
        ),
        pool.query<{ total: string }>(
          "SELECT COUNT(*)::text AS total FROM care_activities WHERE plant_id = $1",
          [request.params.id],
        ),
      ]);

      const photos = await Promise.all(photosResult.rows.map(async (photo) => {
        const { objectKey, ...metadata } = photo as Record<string, unknown> & { objectKey: string };
        return { ...metadata, url: await signedPhotoUrl(objectKey) };
      }));

      const qr = qrResult.rows[0] as { id: string; token: string; isActive: boolean; createdAt: Date } | undefined;
      return reply.send({
        data: {
          plant,
          photos,
          activities: {
            data: activitiesResult.rows,
            total: Number(activityCountResult.rows[0]?.total ?? 0),
            limit: 50,
          },
          irrigation: irrigationResult.rows[0] ?? null,
          qrCode: qr ? {
            id: qr.id,
            targetType: "plant",
            targetId: request.params.id,
            token: qr.token,
            publicPath: `/public/qr/${qr.token}`,
            isActive: qr.isActive,
            createdAt: qr.createdAt,
          } : null,
        },
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/plants/:id",
    { schema: { params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();
      const result = await pool.query<PlantRow>(
        `SELECT ${plantFields} FROM plants p
          INNER JOIN sectors s ON s.id = p.sector_id
          INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
          INNER JOIN users u ON u.id = $2 AND u.is_active = TRUE
         WHERE p.id = $1 AND s.is_active = TRUE AND (
           u.system_role = 'admin' OR EXISTS (
             SELECT 1 FROM nucleus_members nm
              WHERE nm.nucleus_id = s.nucleus_id AND nm.user_id = u.id AND nm.is_active = TRUE
           )
         ) LIMIT 1`,
        [request.params.id, request.user.sub],
      );
      if (!result.rows[0]) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
      return reply.send({ data: result.rows[0] });
    },
  );

  app.put<{ Params: { id: string }; Body: PlantBody }>(
    "/plants/:id",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["sectorId"], additionalProperties: false, properties: bodyProperties },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const client = await pool.connect();
      let started = false;
      try {
        await client.query("BEGIN"); started = true;
        const existing = await client.query<PlantRow>(
          `SELECT ${plantFields} FROM plants p
            INNER JOIN sectors s ON s.id = p.sector_id
            INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
          INNER JOIN users u ON u.id = $2 AND u.is_active = TRUE
           WHERE p.id = $1 AND p.status <> 'removed' AND s.is_active = TRUE AND (
             u.system_role = 'admin' OR EXISTS (
               SELECT 1 FROM nucleus_members nm WHERE nm.nucleus_id = s.nucleus_id
                AND nm.user_id = u.id AND nm.is_active = TRUE
             )
           ) FOR UPDATE OF p`,
          [request.params.id, request.user.sub],
        );
        const before = existing.rows[0];
        if (!before) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
        }
        if ((request.body.latitude == null) !== (request.body.longitude == null)) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(400).send({ error: "INVALID_COORDINATES", message: "Latitude e longitude devem ser informadas juntas." });
        }
        const invalid = await validatePlantReferences(client, before.nucleus_id, request.body.sectorId, request.body.speciesId ?? null);
        if (invalid) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(400).send({ error: invalid, message: invalid === "INVALID_SECTOR" ? "O setor informado não existe, está inativo ou não pertence a este núcleo." : "A espécie informada não existe." });
        }
        const body = request.body;
        const updated = await client.query<PlantRow>(
          `UPDATE plants SET sector_id=$2, species_id=$3, code=$4, name=$5, description=$6,
             planted_at=$7, latitude=$8, longitude=$9, irrigation_status=$10, status=$11,
             observations=$12, updated_at=NOW()
           WHERE id=$1
           RETURNING id, sector_id, NULL::uuid AS nucleus_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id, created_at, updated_at`,
          [
            before.id,
            body.sectorId,
            body.speciesId === undefined ? before.species_id : body.speciesId,
            body.code === undefined ? before.code : body.code?.trim() || null,
            body.name === undefined ? before.name : body.name?.trim() || null,
            body.description === undefined ? before.description : body.description,
            body.plantedAt === undefined ? before.planted_at : body.plantedAt,
            body.latitude === undefined ? before.latitude : body.latitude,
            body.longitude === undefined ? before.longitude : body.longitude,
            body.irrigationStatus ?? before.irrigation_status,
            body.status ?? before.status,
            body.observations === undefined ? before.observations : body.observations,
          ],
        );
        const after = updated.rows[0]; after.nucleus_id = before.nucleus_id;
        await recordPlantAudit(client, { nucleusId: before.nucleus_id, actorUserId: request.user.sub, plantId: before.id, action: "update", beforeData: before, afterData: after });
        await client.query("COMMIT"); started = false;
        return reply.send({ data: after });
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          return reply.code(409).send({ error: "CONFLICT", message: "Já existe uma planta com esse código neste setor." });
        }
        throw error;
      } finally { client.release(); }
    },
  );

  app.patch<{ Params: { id: string }; Body: PlantStatusBody }>(
    "/plants/:id/status",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["status"], additionalProperties: false, properties: { status: { type: "string", enum: ["active", "needs_attention", "deceased", "removed"] } } },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const client = await pool.connect();
      let started = false;
      try {
        await client.query("BEGIN"); started = true;
        const existing = await client.query<PlantRow>(
          `SELECT ${plantFields} FROM plants p INNER JOIN sectors s ON s.id=p.sector_id
            INNER JOIN nuclei n ON n.id=s.nucleus_id AND n.is_active=TRUE
            INNER JOIN users u ON u.id=$2 AND u.is_active=TRUE
           WHERE p.id=$1 AND p.status <> 'removed' AND s.is_active=TRUE AND (
             u.system_role='admin' OR EXISTS (
               SELECT 1 FROM nucleus_members nm WHERE nm.nucleus_id=s.nucleus_id AND nm.user_id=u.id AND nm.is_active=TRUE
             )
           ) FOR UPDATE OF p`,
          [request.params.id, request.user.sub],
        );
        const before = existing.rows[0];
        if (!before) {
          await client.query("ROLLBACK"); started = false;
          return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
        }
        const updated = await client.query<PlantRow>(
          `UPDATE plants SET status=$2, updated_at=NOW() WHERE id=$1
           RETURNING id, sector_id, NULL::uuid AS nucleus_id, species_id, code, name, description, planted_at, latitude, longitude, irrigation_status, status, observations, created_by_user_id, created_at, updated_at`,
          [before.id, request.body.status],
        );
        const after = updated.rows[0]; after.nucleus_id = before.nucleus_id;
        await recordPlantAudit(client, { nucleusId: before.nucleus_id, actorUserId: request.user.sub, plantId: before.id, action: request.body.status === "removed" ? "delete" : "update", beforeData: before, afterData: after });
        await client.query("COMMIT"); started = false;
        return reply.send({ data: after });
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    },
  );
}
