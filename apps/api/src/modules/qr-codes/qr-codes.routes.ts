import type { FastifyInstance } from "fastify";
import { randomBytes } from "node:crypto";
import { pool } from "../../config/database.js";
import { checkNucleusAccess } from "../../security/authorization.js";
import { signedPhotoUrl } from "../plant-photos/plant-photos.routes.js";

type QrTarget = "plant" | "sector";

interface QrRow {
  id: string;
  sector_id: string | null;
  plant_id: string | null;
  public_token: string;
  is_active: boolean;
  created_at: Date;
}

interface TargetRow {
  id: string;
  nucleus_id: string;
  name: string | null;
}

function publicPath(token: string): string {
  return `/public/qr/${token}`;
}

function mapQr(row: QrRow, target: QrTarget) {
  return {
    id: row.id,
    targetType: target,
    targetId: target === "plant" ? row.plant_id : row.sector_id,
    token: row.public_token,
    publicPath: publicPath(row.public_token),
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

async function findTarget(target: QrTarget, id: string): Promise<TargetRow | null> {
  const result = target === "plant"
    ? await pool.query<TargetRow>(
        `SELECT p.id, s.nucleus_id, COALESCE(p.name, p.code, ps.common_name) AS name
           FROM plants p
           INNER JOIN sectors s ON s.id = p.sector_id
           LEFT JOIN plant_species ps ON ps.id = p.species_id
           INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
          WHERE p.id = $1 AND p.status <> 'removed' AND s.is_active = TRUE
          LIMIT 1`,
        [id],
      )
    : await pool.query<TargetRow>(
        `SELECT s.id, s.nucleus_id, s.name
           FROM sectors s
           INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
          WHERE s.id = $1 AND s.is_active = TRUE
          LIMIT 1`,
        [id],
      );
  return result.rows[0] ?? null;
}

async function getQr(target: QrTarget, id: string): Promise<QrRow | null> {
  const column = target === "plant" ? "plant_id" : "sector_id";
  const result = await pool.query<QrRow>(
    `SELECT id, sector_id, plant_id, public_token, is_active, created_at
       FROM qr_codes WHERE ${column} = $1 LIMIT 1`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function qrCodesRoutes(app: FastifyInstance): Promise<void> {
  for (const target of ["plant", "sector"] as const) {
    const plural = target === "plant" ? "plants" : "sectors";
    const param = target === "plant" ? "plantId" : "sectorId";

    app.get<{ Params: Record<typeof param, string> }>(
      `/${plural}/:${param}/qr`,
      {
        schema: {
          params: {
            type: "object",
            required: [param],
            properties: { [param]: { type: "string", format: "uuid" } },
          },
        },
      },
      async (request, reply) => {
        const targetId = request.params[param];
        const entity = await findTarget(target, targetId);
        if (!entity) return reply.code(404).send({ error: "NOT_FOUND", message: target === "plant" ? "Planta não encontrada." : "Setor não encontrado." });
        const allowed = await checkNucleusAccess(request, reply, entity.nucleus_id, ["monitor", "collaborator"]);
        if (!allowed) return;
        const qr = await getQr(target, targetId);
        return reply.send({ data: qr ? mapQr(qr, target) : null });
      },
    );

    app.post<{ Params: Record<typeof param, string> }>(
      `/${plural}/:${param}/qr`,
      {
        schema: {
          params: {
            type: "object",
            required: [param],
            properties: { [param]: { type: "string", format: "uuid" } },
          },
        },
      },
      async (request, reply) => {
        const targetId = request.params[param];
        const entity = await findTarget(target, targetId);
        if (!entity) return reply.code(404).send({ error: "NOT_FOUND", message: target === "plant" ? "Planta não encontrada." : "Setor não encontrado." });
        const allowed = await checkNucleusAccess(request, reply, entity.nucleus_id, ["monitor"]);
        if (!allowed) return;

        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const column = target === "plant" ? "plant_id" : "sector_id";
          const existing = await client.query<QrRow>(
            `SELECT id, sector_id, plant_id, public_token, is_active, created_at
               FROM qr_codes WHERE ${column} = $1 FOR UPDATE`,
            [targetId],
          );

          let qr = existing.rows[0];
          let action: "create" | "update" = "create";
          if (qr?.is_active) {
            await client.query("COMMIT");
            return reply.send({ data: mapQr(qr, target) });
          }

          if (qr) {
            action = "update";
            const updated = await client.query<QrRow>(
              "UPDATE qr_codes SET public_token = $2, is_active = TRUE WHERE id = $1 RETURNING id, sector_id, plant_id, public_token, is_active, created_at",
              [qr.id, randomBytes(32).toString("base64url")],
            );
            qr = updated.rows[0];
          } else {
            const inserted = await client.query<QrRow>(
              `INSERT INTO qr_codes (${column}, public_token)
               VALUES ($1, $2)
               RETURNING id, sector_id, plant_id, public_token, is_active, created_at`,
              [targetId, randomBytes(32).toString("base64url")],
            );
            qr = inserted.rows[0];
          }

          await client.query(
            `INSERT INTO audit_events (nucleus_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
             VALUES ($1, $2, 'qr_code', $3, $4, $5, $6)`,
            [entity.nucleus_id, request.user.sub, qr.id, action, existing.rows[0] ?? null, qr],
          );
          await client.query("COMMIT");
          return reply.code(action === "create" ? 201 : 200).send({ data: mapQr(qr, target) });
        } catch (error) {
          await client.query("ROLLBACK").catch(() => undefined);
          throw error;
        } finally {
          client.release();
        }
      },
    );

    app.delete<{ Params: Record<typeof param, string> }>(
      `/${plural}/:${param}/qr`,
      {
        schema: {
          params: {
            type: "object",
            required: [param],
            properties: { [param]: { type: "string", format: "uuid" } },
          },
        },
      },
      async (request, reply) => {
        const targetId = request.params[param];
        const entity = await findTarget(target, targetId);
        if (!entity) return reply.code(404).send({ error: "NOT_FOUND", message: target === "plant" ? "Planta não encontrada." : "Setor não encontrado." });
        const allowed = await checkNucleusAccess(request, reply, entity.nucleus_id, ["monitor"]);
        if (!allowed) return;

        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const column = target === "plant" ? "plant_id" : "sector_id";
          const existing = await client.query<QrRow>(
            `SELECT id, sector_id, plant_id, public_token, is_active, created_at
               FROM qr_codes WHERE ${column} = $1 FOR UPDATE`,
            [targetId],
          );
          const qr = existing.rows[0];
          if (!qr || !qr.is_active) {
            await client.query("ROLLBACK");
            return reply.code(404).send({ error: "NOT_FOUND", message: "QR Code ativo não encontrado." });
          }
          await client.query("UPDATE qr_codes SET is_active = FALSE WHERE id = $1", [qr.id]);
          await client.query(
            `INSERT INTO audit_events (nucleus_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
             VALUES ($1, $2, 'qr_code', $3, 'update', $4, $5)`,
            [entity.nucleus_id, request.user.sub, qr.id, qr, { ...qr, is_active: false }],
          );
          await client.query("COMMIT");
          return reply.code(204).send();
        } catch (error) {
          await client.query("ROLLBACK").catch(() => undefined);
          throw error;
        } finally {
          client.release();
        }
      },
    );
  }

  // Endpoint público: o token é imprevisível e não expõe IDs internos.
  app.get<{ Params: { token: string } }>(
    "/public/qr/:token",
    {
      schema: {
        params: {
          type: "object",
          required: ["token"],
          properties: { token: { type: "string", minLength: 40, maxLength: 60 } },
        },
      },
    },
    async (request, reply) => {
      const result = await pool.query(
        `SELECT q.id, q.plant_id, q.sector_id,
                p.name AS plant_name, p.code AS plant_code, p.description AS plant_description,
                p.planted_at, p.status AS plant_status,
                cover.object_key AS cover_object_key, cover.caption AS cover_caption,
                ps.common_name AS species_common_name, ps.scientific_name AS species_scientific_name,
                s.id AS sector_id, s.name AS sector_name,
                n.name AS nucleus_name, n.city AS nucleus_city, n.state AS nucleus_state
           FROM qr_codes q
           LEFT JOIN plants p ON p.id = q.plant_id
           LEFT JOIN plant_species ps ON ps.id = p.species_id
           LEFT JOIN LATERAL (
             SELECT ma.object_key, pp.caption
               FROM plant_photos pp
               INNER JOIN media_assets ma ON ma.id = pp.media_asset_id
              WHERE pp.plant_id = p.id AND pp.is_cover = TRUE AND pp.is_public = TRUE
                AND ma.visibility = 'public'
              ORDER BY pp.created_at DESC
              LIMIT 1
           ) cover ON TRUE
           LEFT JOIN sectors s ON s.id = COALESCE(q.sector_id, p.sector_id)
           LEFT JOIN nuclei n ON n.id = s.nucleus_id
          WHERE q.public_token = $1 AND q.is_active = TRUE
            AND s.is_active = TRUE AND n.is_active = TRUE
            AND (q.plant_id IS NULL OR p.status <> 'removed')
          LIMIT 1`,
        [request.params.token],
      );
      const row = result.rows[0];
      if (!row) return reply.code(404).send({ error: "NOT_FOUND", message: "QR Code inválido, desativado ou não encontrado." });

      if (row.plant_id) {
        const coverPhotoUrl = row.cover_object_key ? await signedPhotoUrl(row.cover_object_key) : null;
        return reply.send({
          data: {
            type: "plant",
            coverPhoto: coverPhotoUrl ? { url: coverPhotoUrl, caption: row.cover_caption ?? null } : null,
            id: row.plant_id,
            name: row.plant_name,
            code: row.plant_code,
            description: row.plant_description,
            plantedAt: row.planted_at,
            status: row.plant_status,
            species: row.species_common_name ? {
              commonName: row.species_common_name,
              scientificName: row.species_scientific_name,
            } : null,
            sector: { id: row.sector_id, name: row.sector_name },
            nucleus: { name: row.nucleus_name, city: row.nucleus_city, state: row.nucleus_state },
          },
        });
      }
      return reply.send({
        data: {
          type: "sector",
          id: row.sector_id,
          name: row.sector_name,
          nucleus: { name: row.nucleus_name, city: row.nucleus_city, state: row.nucleus_state },
        },
      });
    },
  );
}
