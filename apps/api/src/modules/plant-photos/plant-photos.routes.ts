import type { FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { Client } from "minio";
import sharp from "sharp";
import { pool } from "../../config/database.js";
import { checkNucleusAccess } from "../../security/authorization.js";

const MAX_FILE_SIZE = 8 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_IMAGE_DIMENSION = 1600;
const WEBP_QUALITY = 82;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const URL_EXPIRY_SECONDS = 5 * 60;

interface PlantPhotoRow {
  id: string;
  plant_id: string;
  media_asset_id: string;
  caption: string | null;
  is_cover: boolean;
  is_public: boolean;
  taken_at: Date | null;
  created_by_user_id: string | null;
  created_at: Date;
  bucket_name: string;
  object_key: string;
  original_name: string | null;
  content_type: string;
  size_bytes: string | null;
}

const endpoint = process.env.MINIO_ENDPOINT;
const accessKey = process.env.MINIO_ACCESS_KEY;
const secretKey = process.env.MINIO_SECRET_KEY;
const bucket = process.env.MINIO_BUCKET ?? "plantios";
const port = Number(process.env.MINIO_PORT ?? (process.env.MINIO_USE_SSL === "true" ? 443 : 9000));
const useSSL = process.env.MINIO_USE_SSL === "true";

if (!endpoint || !accessKey || !secretKey) {
  throw new Error("MINIO_ENDPOINT, MINIO_ACCESS_KEY e MINIO_SECRET_KEY devem ser configuradas.");
}

const minio = new Client({ endPoint: endpoint, port, useSSL, accessKey, secretKey });

async function ensureBucket(): Promise<void> {
  if (!(await minio.bucketExists(bucket))) {
    throw new Error(`Bucket MinIO "${bucket}" não existe ou não está acessível.`);
  }
}

export async function signedPhotoUrl(objectKey: string): Promise<string> {
  return minio.presignedGetObject(bucket, objectKey, URL_EXPIRY_SECONDS);
}

async function findPlantAccess(plantId: string): Promise<{ nucleusId: string } | null> {
  const result = await pool.query<{ nucleus_id: string }>(
    `SELECT s.nucleus_id
       FROM plants p
       INNER JOIN sectors s ON s.id = p.sector_id AND s.is_active = TRUE
       INNER JOIN nuclei n ON n.id = s.nucleus_id AND n.is_active = TRUE
      WHERE p.id = $1 AND p.status <> 'removed'
      LIMIT 1`,
    [plantId],
  );
  return result.rows[0] ? { nucleusId: result.rows[0].nucleus_id } : null;
}

async function recordPhotoAudit(
  client: PoolClient,
  data: { nucleusId: string; actorUserId: string; photoId: string; action: "create" | "update" | "delete"; beforeData?: unknown; afterData?: unknown },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (nucleus_id, actor_user_id, entity_type, entity_id, action, before_data, after_data)
     VALUES ($1, $2, 'plant_photo', $3, $4, $5, $6)`,
    [data.nucleusId, data.actorUserId, data.photoId, data.action, data.beforeData ?? null, data.afterData ?? null],
  );
}

function hasImageSignature(type: string, buffer: Buffer): boolean {
  if (type === "image/jpeg") return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (type === "image/png") return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (type === "image/webp") return buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
  return false;
}

type SupportedImageFormat = "jpeg" | "png" | "webp";

function expectedImageFormat(type: string): SupportedImageFormat | null {
  if (type === "image/jpeg") return "jpeg";
  if (type === "image/png") return "png";
  if (type === "image/webp") return "webp";
  return null;
}

async function optimizePlantPhoto(input: Buffer, declaredType: string): Promise<Buffer> {
  const expectedFormat = expectedImageFormat(declaredType);
  if (!expectedFormat || !ALLOWED_TYPES.has(declaredType) || !hasImageSignature(declaredType, input)) {
    throw new Error("UNSUPPORTED_IMAGE_FORMAT");
  }

  const image = sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS, animated: false, failOn: "error" });
  const metadata = await image.metadata();
  if (
    metadata.format !== expectedFormat ||
    !metadata.width ||
    !metadata.height ||
    (metadata.pages ?? 1) > 1
  ) {
    throw new Error("INVALID_IMAGE_CONTENT");
  }

  return image
    .rotate()
    .resize({
      width: MAX_IMAGE_DIMENSION,
      height: MAX_IMAGE_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: WEBP_QUALITY, effort: 4, smartSubsample: true })
    .toBuffer();
}

export async function plantPhotosRoutes(app: FastifyInstance): Promise<void> {
  await app.register(multipart, {
    limits: { files: 1, fileSize: MAX_FILE_SIZE, fields: 3, parts: 4 },
  });
  await ensureBucket();

  app.post<{ Params: { plantId: string } }>(
    "/plants/:plantId/photos",
    { schema: { params: { type: "object", required: ["plantId"], properties: { plantId: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();
      const plant = await findPlantAccess(request.params.plantId);
      if (!plant) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
      const allowed = await checkNucleusAccess(request, reply, plant.nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;

      let fileBuffer: Buffer | undefined;
      let contentType = "";
      let originalName = "";
      let caption: string | null = null;
      let isCover = false;
      let isPublic = false;

      try {
        for await (const part of request.parts()) {
          if (part.type === "file") {
            contentType = part.mimetype;
            originalName = part.filename;
            fileBuffer = await part.toBuffer();
          } else if (part.type === "field") {
            if (part.fieldname === "caption" && typeof part.value === "string") caption = part.value.trim() || null;
            if (part.fieldname === "isCover" && typeof part.value === "string") isCover = part.value === "true";
            if (part.fieldname === "isPublic" && typeof part.value === "string") isPublic = part.value === "true";
          }
        }
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "FST_REQ_FILE_TOO_LARGE") {
          return reply.code(413).send({ error: "FILE_TOO_LARGE", message: "A imagem deve ter no máximo 8 MB." });
        }
        throw error;
      }

      // A foto de capa é exibida no QR Code público; mantenha as duas camadas de visibilidade sincronizadas.
      isPublic = isCover || isPublic;

      if (!fileBuffer?.length) return reply.code(400).send({ error: "FILE_REQUIRED", message: "Envie uma imagem no campo file." });
      if (!ALLOWED_TYPES.has(contentType) || !hasImageSignature(contentType, fileBuffer)) {
        return reply.code(415).send({ error: "UNSUPPORTED_MEDIA_TYPE", message: "Formatos permitidos: JPEG, PNG e WebP. O conteúdo do arquivo também precisa corresponder ao formato informado." });
      }

      const originalSizeBytes = fileBuffer.length;
      const originalContentType = contentType;
      try {
        fileBuffer = await optimizePlantPhoto(fileBuffer, contentType);
      } catch (error) {
        request.log.warn({ err: error, plantId: request.params.plantId }, "Imagem inválida ou não suportada para otimização");
        return reply.code(415).send({ error: "INVALID_IMAGE", message: "Não foi possível processar a imagem. Envie um JPEG, PNG ou WebP válido, sem animação." });
      }
      contentType = "image/webp";

      const photoId = randomUUID();
      const assetId = randomUUID();
      const objectKey = `plants/${request.params.plantId}/${photoId}.webp`;
      const client = await pool.connect();
      let uploaded = false;
      let started = false;

      try {
        await minio.putObject(bucket, objectKey, fileBuffer, fileBuffer.length, { "Content-Type": contentType });
        uploaded = true;
        await client.query("BEGIN"); started = true;

        if (isCover) {
          await client.query("UPDATE plant_photos SET is_cover = FALSE WHERE plant_id = $1 AND is_cover = TRUE", [request.params.plantId]);
        }
        await client.query(
          `INSERT INTO media_assets (id, bucket_name, object_key, original_name, content_type, size_bytes, visibility, uploaded_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [assetId, bucket, objectKey, originalName.slice(0, 255), contentType, fileBuffer.length, isPublic ? "public" : "private", request.user.sub],
        );
        await client.query(
          `INSERT INTO plant_photos (id, plant_id, media_asset_id, caption, is_cover, is_public, created_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [photoId, request.params.plantId, assetId, caption, isCover, isPublic, request.user.sub],
        );
        await recordPhotoAudit(client, { nucleusId: plant.nucleusId, actorUserId: request.user.sub, photoId, action: "create", afterData: { plantId: request.params.plantId, caption, isCover, isPublic, originalContentType, contentType, originalSizeBytes, sizeBytes: fileBuffer.length } });
        await client.query("COMMIT"); started = false;
      } catch (error) {
        if (started) await client.query("ROLLBACK");
        if (uploaded) await minio.removeObject(bucket, objectKey).catch((cleanupError) => app.log.error({ err: cleanupError }, "Falha ao limpar upload sem registro"));
        throw error;
      } finally {
        client.release();
      }

      return reply.code(201).send({
        data: { id: photoId, plant_id: request.params.plantId, caption, is_cover: isCover, is_public: isPublic, content_type: contentType, size_bytes: fileBuffer.length, original_size_bytes: originalSizeBytes, url: await signedPhotoUrl(objectKey) },
      });
    },
  );

  app.get<{ Params: { plantId: string } }>(
    "/plants/:plantId/photos",
    { schema: { params: { type: "object", required: ["plantId"], properties: { plantId: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();
      const plant = await findPlantAccess(request.params.plantId);
      if (!plant) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
      const allowed = await checkNucleusAccess(request, reply, plant.nucleusId, ["monitor", "collaborator"]);
      if (!allowed) return;
      const result = await pool.query<PlantPhotoRow>(
        `SELECT pp.id, pp.plant_id, pp.media_asset_id, pp.caption, pp.is_cover, pp.is_public, pp.taken_at,
                pp.created_by_user_id, pp.created_at, ma.bucket_name, ma.object_key, ma.original_name,
                ma.content_type, ma.size_bytes
           FROM plant_photos pp
           INNER JOIN media_assets ma ON ma.id = pp.media_asset_id
          WHERE pp.plant_id = $1
          ORDER BY pp.is_cover DESC, pp.created_at DESC`,
        [request.params.plantId],
      );
      const data = await Promise.all(result.rows.map(async ({ object_key, ...photo }) => ({ ...photo, url: await signedPhotoUrl(object_key) })));
      return reply.send({ data, total: data.length });
    },
  );

  app.patch<{ Params: { plantId: string; photoId: string }; Body: { isPublic: boolean } }>(
    "/plants/:plantId/photos/:photoId/visibility",
    {
      schema: {
        params: { type: "object", required: ["plantId", "photoId"], properties: { plantId: { type: "string", format: "uuid" }, photoId: { type: "string", format: "uuid" } } },
        body: { type: "object", required: ["isPublic"], additionalProperties: false, properties: { isPublic: { type: "boolean" } } },
      },
    },
    async (request, reply) => {
      await request.jwtVerify();
      const plant = await findPlantAccess(request.params.plantId);
      if (!plant) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
      const allowed = await checkNucleusAccess(request, reply, plant.nucleusId, ["monitor"]);
      if (!allowed) return;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existing = await client.query<{
          id: string;
          is_public: boolean;
          media_asset_id: string;
          visibility: string;
        }>(
          `SELECT pp.id, pp.is_public, pp.media_asset_id, ma.visibility
             FROM plant_photos pp
             INNER JOIN media_assets ma ON ma.id = pp.media_asset_id
            WHERE pp.id = $1 AND pp.plant_id = $2
            FOR UPDATE OF pp, ma`,
          [request.params.photoId, request.params.plantId],
        );

        const photo = existing.rows[0];
        if (!photo) {
          await client.query("ROLLBACK");
          return reply.code(404).send({ error: "NOT_FOUND", message: "Foto não encontrada." });
        }

        await client.query(
          "UPDATE plant_photos SET is_public = $2 WHERE id = $1",
          [photo.id, request.body.isPublic],
        );
        await client.query(
          "UPDATE media_assets SET visibility = $2 WHERE id = $1",
          [photo.media_asset_id, request.body.isPublic ? "public" : "private"],
        );
        await recordPhotoAudit(client, {
          nucleusId: plant.nucleusId,
          actorUserId: request.user.sub,
          photoId: photo.id,
          action: "update",
          beforeData: { isPublic: photo.is_public, visibility: photo.visibility },
          afterData: {
            isPublic: request.body.isPublic,
            visibility: request.body.isPublic ? "public" : "private",
          },
        });

        await client.query("COMMIT");
        return reply.send({ data: { id: photo.id, is_public: request.body.isPublic } });
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
  );

  app.patch<{ Params: { plantId: string; photoId: string } }>(
    "/plants/:plantId/photos/:photoId/cover",
    { schema: { params: { type: "object", required: ["plantId", "photoId"], properties: { plantId: { type: "string", format: "uuid" }, photoId: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();
      const plant = await findPlantAccess(request.params.plantId);
      if (!plant) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
      const allowed = await checkNucleusAccess(request, reply, plant.nucleusId, ["monitor"]);
      if (!allowed) return;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const photo = await client.query("SELECT id, is_cover FROM plant_photos WHERE id = $1 AND plant_id = $2 FOR UPDATE", [request.params.photoId, request.params.plantId]);
        if (!photo.rowCount) {
          await client.query("ROLLBACK");
          return reply.code(404).send({ error: "NOT_FOUND", message: "Foto não encontrada." });
        }
        await client.query("UPDATE plant_photos SET is_cover = FALSE WHERE plant_id = $1", [request.params.plantId]);
        await client.query(
          `UPDATE plant_photos
              SET is_cover = TRUE, is_public = TRUE
            WHERE id = $1`,
          [request.params.photoId],
        );
        await client.query(
          `UPDATE media_assets ma
              SET visibility = 'public'
             FROM plant_photos pp
            WHERE pp.id = $1 AND ma.id = pp.media_asset_id`,
          [request.params.photoId],
        );
        await recordPhotoAudit(client, { nucleusId: plant.nucleusId, actorUserId: request.user.sub, photoId: request.params.photoId, action: "update", beforeData: photo.rows[0], afterData: { is_cover: true } });
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
      return reply.send({ data: { id: request.params.photoId, is_cover: true } });
    },
  );

  app.delete<{ Params: { plantId: string; photoId: string } }>(
    "/plants/:plantId/photos/:photoId",
    { schema: { params: { type: "object", required: ["plantId", "photoId"], properties: { plantId: { type: "string", format: "uuid" }, photoId: { type: "string", format: "uuid" } } } } },
    async (request, reply) => {
      await request.jwtVerify();
      const plant = await findPlantAccess(request.params.plantId);
      if (!plant) return reply.code(404).send({ error: "NOT_FOUND", message: "Planta não encontrada." });
      const allowed = await checkNucleusAccess(request, reply, plant.nucleusId, ["monitor"]);
      if (!allowed) return;
      const client = await pool.connect();
      let photo: {
        media_asset_id: string;
        bucket_name: string;
        object_key: string;
        original_name: string | null;
        content_type: string;
        size_bytes: string | null;
        is_cover: boolean;
        is_public: boolean;
        caption: string | null;
      } | undefined;
      try {
        await client.query("BEGIN");
        const existing = await client.query<{
          media_asset_id: string;
          bucket_name: string;
          object_key: string;
          original_name: string | null;
          content_type: string;
          size_bytes: string | null;
          is_cover: boolean;
          is_public: boolean;
          caption: string | null;
        }>(
          `SELECT ma.id AS media_asset_id, ma.bucket_name, ma.object_key,
                  ma.original_name, ma.content_type, ma.size_bytes,
                  pp.is_cover, pp.is_public, pp.caption
             FROM plant_photos pp
             INNER JOIN media_assets ma ON ma.id = pp.media_asset_id
            WHERE pp.id = $1 AND pp.plant_id = $2
            FOR UPDATE OF pp, ma`,
          [request.params.photoId, request.params.plantId],
        );
        photo = existing.rows[0];
        if (!photo) {
          await client.query("ROLLBACK");
          return reply.code(404).send({ error: "NOT_FOUND", message: "Foto não encontrada." });
        }

        await client.query("DELETE FROM plant_photos WHERE id = $1", [request.params.photoId]);
        await client.query("DELETE FROM media_assets WHERE id = $1", [photo.media_asset_id]);
        await recordPhotoAudit(client, {
          nucleusId: plant.nucleusId,
          actorUserId: request.user.sub,
          photoId: request.params.photoId,
          action: "delete",
          beforeData: {
            mediaAssetId: photo.media_asset_id,
            originalName: photo.original_name,
            contentType: photo.content_type,
            sizeBytes: photo.size_bytes,
            isCover: photo.is_cover,
            isPublic: photo.is_public,
            caption: photo.caption,
          },
        });
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }

      // PostgreSQL e MinIO não compartilham uma transação distribuída.
      // Primeiro confirmamos a exclusão lógica/relacional; depois removemos o objeto.
      // Se a limpeza do MinIO falhar, o registro não volta a apontar para um objeto ausente.
      try {
        await minio.removeObject(photo.bucket_name, photo.object_key);
      } catch (cleanupError) {
        request.log.error(
          { err: cleanupError, photoId: request.params.photoId, objectKey: photo.object_key },
          "Foto removida do banco, mas falhou a limpeza do objeto no MinIO",
        );
      }

      return reply.code(204).send();
    },
  );
}
