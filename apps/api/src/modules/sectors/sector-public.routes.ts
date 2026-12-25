import type { FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import { randomUUID } from "node:crypto";
import { Client } from "minio";
import sharp from "sharp";
import { pool } from "../../config/database.js";
import { checkNucleusAccess } from "../../security/authorization.js";
import { signedPhotoUrl } from "../plant-photos/plant-photos.routes.js";

const MAX_FILE_SIZE = 8 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 40_000_000;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const endpoint = process.env.MINIO_ENDPOINT;
const accessKey = process.env.MINIO_ACCESS_KEY;
const secretKey = process.env.MINIO_SECRET_KEY;
const bucket = process.env.MINIO_BUCKET ?? "plantios";
const port = Number(process.env.MINIO_PORT ?? (process.env.MINIO_USE_SSL === "true" ? 443 : 9000));
const useSSL = process.env.MINIO_USE_SSL === "true";
if (!endpoint || !accessKey || !secretKey) throw new Error("MINIO_ENDPOINT, MINIO_ACCESS_KEY e MINIO_SECRET_KEY devem ser configuradas.");
const minio = new Client({ endPoint: endpoint, port, useSSL, accessKey, secretKey });

function hasImageSignature(type: string, buffer: Buffer): boolean {
  if (type === "image/jpeg") return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (type === "image/png") return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (type === "image/webp") return buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
  return false;
}

async function optimizeImage(input: Buffer, type: string): Promise<Buffer> {
  const expected = type === "image/jpeg" ? "jpeg" : type === "image/png" ? "png" : type === "image/webp" ? "webp" : null;
  if (!expected || !ALLOWED_TYPES.has(type) || !hasImageSignature(type, input)) throw new Error("INVALID_IMAGE");
  const image = sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS, animated: false, failOn: "error" });
  const metadata = await image.metadata();
  if (metadata.format !== expected || !metadata.width || !metadata.height || (metadata.pages ?? 1) > 1) throw new Error("INVALID_IMAGE");
  return image.rotate().resize({ width: 1600, height: 1200, fit: "inside", withoutEnlargement: true }).webp({ quality: 82, effort: 4 }).toBuffer();
}

async function getSector(id: string) {
  const result = await pool.query<{ id: string; nucleus_id: string; name: string }>(
    `SELECT s.id, s.nucleus_id, s.name FROM sectors s
      JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
     WHERE s.id = $1 AND s.is_active = TRUE LIMIT 1`, [id]);
  return result.rows[0] ?? null;
}

export async function sectorPublicRoutes(app: FastifyInstance): Promise<void> {
  await app.register(multipart, { limits: { files: 1, fileSize: MAX_FILE_SIZE, fields: 0, parts: 1 } });

  app.get<{ Params: { id: string } }>("/sectors/:id/cover", async (request, reply) => {
    await request.jwtVerify();
    const sector = await getSector(request.params.id);
    if (!sector) return reply.code(404).send({ error: "NOT_FOUND", message: "Setor não encontrado." });
    const allowed = await checkNucleusAccess(request, reply, sector.nucleus_id, ["monitor"]);
    if (!allowed) return;
    const result = await pool.query<{ object_key: string }>(
      `SELECT ma.object_key FROM sector_cover_photos scp
        JOIN media_assets ma ON ma.id = scp.media_asset_id WHERE scp.sector_id = $1`, [sector.id]);
    return reply.send({ data: { url: result.rows[0] ? await signedPhotoUrl(result.rows[0].object_key) : null } });
  });

  app.post<{ Params: { id: string } }>("/sectors/:id/cover", async (request, reply) => {
    await request.jwtVerify();
    const sector = await getSector(request.params.id);
    if (!sector) return reply.code(404).send({ error: "NOT_FOUND", message: "Setor não encontrado." });
    const allowed = await checkNucleusAccess(request, reply, sector.nucleus_id, ["monitor"]);
    if (!allowed) return;

    let file: Buffer | undefined;
    let contentType = "";
    let originalName = "";
    try {
      for await (const part of request.parts()) {
        if (part.type === "file") {
          file = await part.toBuffer();
          contentType = part.mimetype;
          originalName = part.filename;
        }
      }
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "FST_REQ_FILE_TOO_LARGE") {
        return reply.code(413).send({ error: "FILE_TOO_LARGE", message: "A imagem deve ter no máximo 8 MB." });
      }
      throw error;
    }
    if (!file?.length) return reply.code(400).send({ error: "FILE_REQUIRED", message: "Selecione uma imagem." });
    let optimized: Buffer;
    try { optimized = await optimizeImage(file, contentType); }
    catch { return reply.code(415).send({ error: "INVALID_IMAGE", message: "Envie uma imagem JPEG, PNG ou WebP válida, sem animação." }); }

    const assetId = randomUUID();
    const objectKey = `sectors/${sector.id}/cover-${assetId}.webp`;
    let uploaded = false;
    const client = await pool.connect();
    let previous: { media_asset_id: string; bucket_name: string; object_key: string } | undefined;
    try {
      await minio.putObject(bucket, objectKey, optimized, optimized.length, { "Content-Type": "image/webp" });
      uploaded = true;
      await client.query("BEGIN");
      const existing = await client.query<{ media_asset_id: string; bucket_name: string; object_key: string }>(
        `SELECT ma.id AS media_asset_id, ma.bucket_name, ma.object_key
           FROM sector_cover_photos scp JOIN media_assets ma ON ma.id = scp.media_asset_id
          WHERE scp.sector_id = $1 FOR UPDATE OF scp, ma`, [sector.id]);
      previous = existing.rows[0];
      await client.query(
        `INSERT INTO media_assets (id, bucket_name, object_key, original_name, content_type, size_bytes, visibility, uploaded_by_user_id)
         VALUES ($1, $2, $3, $4, 'image/webp', $5, 'public', $6)`,
        [assetId, bucket, objectKey, originalName.slice(0, 255), optimized.length, request.user.sub]);
      await client.query(
        `INSERT INTO sector_cover_photos (sector_id, media_asset_id, created_by_user_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (sector_id) DO UPDATE SET media_asset_id = EXCLUDED.media_asset_id, created_by_user_id = EXCLUDED.created_by_user_id, updated_at = NOW()`,
        [sector.id, assetId, request.user.sub]);
      await client.query(
        `INSERT INTO audit_events (nucleus_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
         VALUES ($1, $2, 'sector_cover', $3, 'update', $4, $5)`,
        [sector.nucleus_id, request.user.sub, sector.id, previous ? { mediaAssetId: previous.media_asset_id } : null, { mediaAssetId: assetId, sizeBytes: optimized.length }]);
      if (previous) await client.query("DELETE FROM media_assets WHERE id = $1", [previous.media_asset_id]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      if (uploaded) await minio.removeObject(bucket, objectKey).catch(() => undefined);
      throw error;
    } finally { client.release(); }
    if (previous) await minio.removeObject(previous.bucket_name, previous.object_key).catch((error) => request.log.error({ err: error }, "Falha ao remover capa anterior do setor"));
    return reply.code(201).send({ data: { url: await signedPhotoUrl(objectKey) } });
  });

  app.delete<{ Params: { id: string } }>("/sectors/:id/cover", async (request, reply) => {
    await request.jwtVerify();
    const sector = await getSector(request.params.id);
    if (!sector) return reply.code(404).send({ error: "NOT_FOUND", message: "Setor não encontrado." });
    const allowed = await checkNucleusAccess(request, reply, sector.nucleus_id, ["monitor"]);
    if (!allowed) return;

    const client = await pool.connect();
    let previous: { media_asset_id: string; bucket_name: string; object_key: string } | undefined;
    try {
      await client.query("BEGIN");
      const existing = await client.query<{ media_asset_id: string; bucket_name: string; object_key: string }>(
        `SELECT ma.id AS media_asset_id, ma.bucket_name, ma.object_key
           FROM sector_cover_photos scp JOIN media_assets ma ON ma.id = scp.media_asset_id
          WHERE scp.sector_id = $1 FOR UPDATE OF scp, ma`, [sector.id]);
      previous = existing.rows[0];
      if (previous) {
        await client.query("DELETE FROM sector_cover_photos WHERE sector_id = $1", [sector.id]);
        await client.query("DELETE FROM media_assets WHERE id = $1", [previous.media_asset_id]);
        await client.query(
          `INSERT INTO audit_events (nucleus_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
           VALUES ($1, $2, 'sector_cover', $3, 'delete', $4, NULL)`,
          [sector.nucleus_id, request.user.sub, sector.id, { mediaAssetId: previous.media_asset_id }]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
    if (previous) await minio.removeObject(previous.bucket_name, previous.object_key).catch((error) => request.log.error({ err: error }, "Falha ao remover foto do setor"));
    return reply.code(204).send();
  });

  app.get<{ Params: { id: string } }>("/public/sectors/:id", async (request, reply) => {
    const sectorResult = await pool.query(
      `SELECT s.id, s.name, s.description, s.responsible_user_id,
              u.name AS "responsibleName", n.id AS "nucleusId", n.name AS "nucleusName",
              n.city AS "nucleusCity", n.state AS "nucleusState",
              cover.object_key AS "coverObjectKey",
              (SELECT COUNT(*)::int FROM plants p WHERE p.sector_id = s.id AND p.status <> 'removed') AS "totalPlants",
              (SELECT COUNT(*)::int FROM sector_activities a WHERE a.sector_id = s.id) AS "collectiveActivities",
              (SELECT COUNT(*)::int FROM care_activities ca WHERE ca.sector_id = s.id) AS "plantCareActivities"
         FROM sectors s JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
         LEFT JOIN users u ON u.id = s.responsible_user_id AND u.is_active = TRUE
         LEFT JOIN LATERAL (
           SELECT ma.object_key FROM sector_cover_photos scp
           JOIN media_assets ma ON ma.id = scp.media_asset_id
           WHERE scp.sector_id = s.id AND ma.visibility = 'public' LIMIT 1
         ) cover ON TRUE
        WHERE s.id = $1 AND s.is_active = TRUE LIMIT 1`, [request.params.id]);
    const sector = sectorResult.rows[0] as Record<string, unknown> | undefined;
    if (!sector) return reply.code(404).send({ error: "NOT_FOUND", message: "Setor não encontrado." });

    const [plants, activities] = await Promise.all([
      pool.query(
        `SELECT p.id, COALESCE(p.name, p.code, ps.common_name, 'Planta sem identificação') AS name,
                p.code, ps.common_name AS "speciesName", p.status, cover.object_key AS "coverObjectKey"
           FROM plants p LEFT JOIN plant_species ps ON ps.id = p.species_id
           LEFT JOIN LATERAL (
             SELECT ma.object_key FROM plant_photos pp
             JOIN media_assets ma ON ma.id = pp.media_asset_id
             WHERE pp.plant_id = p.id AND pp.is_cover = TRUE AND pp.is_public = TRUE AND ma.visibility = 'public'
             ORDER BY pp.created_at DESC LIMIT 1
           ) cover ON TRUE
          WHERE p.sector_id = $1 AND p.status <> 'removed'
          ORDER BY p.created_at DESC LIMIT 100`, [request.params.id]),
      pool.query(
        `SELECT a.id, a.title, a.description, a.activity_type AS "activityType",
                a.performed_at AS "performedAt",
                photo.object_key AS "photoObjectKey"
           FROM sector_activities a
           LEFT JOIN LATERAL (
             SELECT ma.object_key FROM sector_activity_photos sap
             JOIN media_assets ma ON ma.id = sap.media_asset_id
             WHERE sap.activity_id = a.id AND ma.visibility = 'public'
             ORDER BY sap.created_at LIMIT 1
           ) photo ON TRUE
          WHERE a.sector_id = $1
          ORDER BY a.performed_at DESC LIMIT 30`, [request.params.id]),
    ]);
    const coverUrl = sector.coverObjectKey ? await signedPhotoUrl(String(sector.coverObjectKey)) : null;
    const plantData = await Promise.all(plants.rows.map(async (plant: Record<string, unknown>) => ({
      ...plant,
      imageUrl: plant.coverObjectKey ? await signedPhotoUrl(String(plant.coverObjectKey)) : null,
      coverObjectKey: undefined,
    })));
    const activityData = await Promise.all(activities.rows.map(async (activity: Record<string, unknown>) => ({
      ...activity,
      imageUrl: activity.photoObjectKey ? await signedPhotoUrl(String(activity.photoObjectKey)) : null,
      photoObjectKey: undefined,
    })));
    const collectiveActivities = Number(sector.collectiveActivities ?? 0);
    const plantCareActivities = Number(sector.plantCareActivities ?? 0);
    return reply.send({ data: {
      sector: { id: sector.id, name: sector.name, description: sector.description, responsibleName: sector.responsibleName, coverUrl },
      nucleus: { id: sector.nucleusId, name: sector.nucleusName, city: sector.nucleusCity, state: sector.nucleusState },
      indicators: { totalPlants: Number(sector.totalPlants ?? 0), totalActivities: collectiveActivities + plantCareActivities, collectiveActivities, plantCareActivities },
      plants: plantData,
      activities: activityData,
    }});
  });
}
