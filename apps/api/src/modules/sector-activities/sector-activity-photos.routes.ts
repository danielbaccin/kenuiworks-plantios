import type { FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import { Client } from "minio";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { pool } from "../../config/database.js";
import { checkNucleusAccess } from "../../security/authorization.js";

const endpoint=process.env.MINIO_ENDPOINT, accessKey=process.env.MINIO_ACCESS_KEY, secretKey=process.env.MINIO_SECRET_KEY;
const bucket=process.env.MINIO_BUCKET??"plantios", port=Number(process.env.MINIO_PORT??(process.env.MINIO_USE_SSL==="true"?443:9000)), useSSL=process.env.MINIO_USE_SSL==="true";
if(!endpoint||!accessKey||!secretKey) throw new Error("Configuração do MinIO ausente.");
const minio=new Client({endPoint:endpoint,port,useSSL,accessKey,secretKey});
const allowed=new Set(["image/jpeg","image/png","image/webp"]);
export async function sectorActivityPhotosRoutes(app:FastifyInstance):Promise<void>{
  await app.register(multipart,{limits:{files:1,fileSize:8*1024*1024,fields:0,parts:1}});

  app.get<{Params:{nucleusId:string;activityId:string}}>("/nuclei/:nucleusId/sector-activities/:activityId/photos",async(req,reply)=>{
    const {nucleusId,activityId}=req.params;
    const allowed=await checkNucleusAccess(req,reply,nucleusId,["monitor","collaborator"]);if(!allowed)return;
    const result=await pool.query<{id:string;object_key:string}>(`SELECT p.id,m.object_key FROM sector_activity_photos p JOIN media_assets m ON m.id=p.media_asset_id JOIN sector_activities a ON a.id=p.activity_id WHERE a.id=$1 AND a.nucleus_id=$2 ORDER BY p.created_at`,[activityId,nucleusId]);
    const data=await Promise.all(result.rows.map(async photo=>({id:photo.id,url:await minio.presignedGetObject(bucket,photo.object_key,300)})));
    return reply.send({data});
  });

  app.post<{Params:{nucleusId:string;activityId:string}}>("/nuclei/:nucleusId/sector-activities/:activityId/photos",async(req,reply)=>{
    const {nucleusId,activityId}=req.params;
    const access=await checkNucleusAccess(req,reply,nucleusId,["monitor","collaborator"]);if(!access)return;
    const activity=await pool.query<{id:string;recorded_by_user_id:string;system_role:"admin"|"user";nucleus_role:"monitor"|"collaborator"|null}>(
      `SELECT a.id, a.recorded_by_user_id, u.system_role, nm.role AS nucleus_role
         FROM sector_activities a
         JOIN users u ON u.id = $3 AND u.is_active = TRUE
         LEFT JOIN nucleus_members nm ON nm.nucleus_id = a.nucleus_id AND nm.user_id = u.id AND nm.is_active = TRUE
        WHERE a.id = $1 AND a.nucleus_id = $2`,
      [activityId,nucleusId,req.user.sub],
    );
    const activityRecord=activity.rows[0];
    if(!activityRecord)return reply.code(404).send({message:"Atividade não encontrada."});
    if(activityRecord.system_role!=="admin" && activityRecord.nucleus_role==="collaborator" && activityRecord.recorded_by_user_id!==req.user.sub){
      return reply.code(403).send({message:"Colaboradores só podem anexar fotos às atividades que cadastraram."});
    }
    let file:Buffer|undefined, mime="", originalName="foto";
    try{const part=await req.file({limits:{fileSize:8*1024*1024}});if(part){mime=part.mimetype;originalName=part.filename;file=await part.toBuffer();}}
    catch(e){if(typeof e==="object"&&e!==null&&"code"in e&&e.code==="FST_REQ_FILE_TOO_LARGE")return reply.code(413).send({message:"A foto deve ter no máximo 8 MB."});throw e;}
    if(!file||!allowed.has(mime))return reply.code(415).send({message:"Envie uma foto JPEG, PNG ou WebP de até 8 MB."});
    const signature=(mime==="image/jpeg"&&file[0]===255&&file[1]===216&&file[2]===255)||(mime==="image/png"&&file.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))||(mime==="image/webp"&&file.toString("ascii",0,4)==="RIFF"&&file.toString("ascii",8,12)==="WEBP");
    if(!signature)return reply.code(415).send({message:"O conteúdo do arquivo não corresponde ao formato informado."});
    const optimized=await sharp(file,{limitInputPixels:40_000_000,animated:false,failOn:"error"}).rotate().resize({width:1600,height:1600,fit:"inside",withoutEnlargement:true}).webp({quality:82}).toBuffer();
    const id=randomUUID(),assetId=randomUUID(),key=`sector-activities/${activityId}/${id}.webp`;
    await minio.putObject(bucket,key,optimized,optimized.length,{"Content-Type":"image/webp"});
    const client=await pool.connect();let started=false;
    try{await client.query("BEGIN");started=true;
      await client.query("INSERT INTO media_assets(id,bucket_name,object_key,original_name,content_type,size_bytes,visibility,uploaded_by_user_id) VALUES($1,$2,$3,$4,'image/webp',$5,'private',$6)",[assetId,bucket,key,originalName.slice(0,255),optimized.length,req.user.sub]);
      await client.query("INSERT INTO sector_activity_photos(id,activity_id,media_asset_id,created_by_user_id) VALUES($1,$2,$3,$4)",[id,activityId,assetId,req.user.sub]);
      await client.query("INSERT INTO audit_events(nucleus_id,actor_user_id,entity_type,entity_id,action,after_data) VALUES($1,$2,'sector_activity_photo',$3,'create',$4)",[nucleusId,req.user.sub,id,{activityId,contentType:"image/webp",sizeBytes:optimized.length}]);
      await client.query("COMMIT");started=false;
    }catch(e){if(started)await client.query("ROLLBACK");await minio.removeObject(bucket,key).catch(()=>undefined);throw e;}finally{client.release();}
    return reply.code(201).send({data:{id}});
  });
}
