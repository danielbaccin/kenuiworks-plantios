import "dotenv/config";
import Fastify from "fastify";
import { checkDatabaseConnection, pool } from "./config/database.js";
import { nucleiRoutes } from "./modules/nuclei/nuclei.routes.js";
import jwtPlugin from "./security/jwt.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { sectorsRoutes } from "./modules/sectors/sectors.routes.js";
import { sectorPublicRoutes } from "./modules/sectors/sector-public.routes.js";
import { speciesRoutes } from "./modules/species/species.routes.js";
import { plantsRoutes } from "./modules/plants/plants.routes.js";
import { careActivitiesRoutes } from "./modules/care-activities/care-activities.routes.js";
import { plantPhotosRoutes } from "./modules/plant-photos/plant-photos.routes.js";
import { irrigationRoutes } from "./modules/irrigation/irrigation.routes.js";
import { qrCodesRoutes } from "./modules/qr-codes/qr-codes.routes.js";
import { dashboardRoutes } from "./modules/dashboard/dashboard.routes.js";
import { teamRoutes } from "./modules/team/team.routes.js";
import { reportsRoutes } from "./modules/reports/reports.routes.js";
import { sectorActivitiesRoutes } from "./modules/sector-activities/sector-activities.routes.js";
import { sectorActivityPhotosRoutes } from "./modules/sector-activities/sector-activity-photos.routes.js";

const app = Fastify({ logger: true });


app.get("/health", async () => ({
  status: "ok",
  service: "kenuiworks-plantios-api",
}));

app.get("/health/database", async (_request, reply) => {
  try {
    await checkDatabaseConnection();
    return { status: "ok", database: "connected" };
  } catch (error) {
    app.log.error(error);
    return reply.code(503).send({
      status: "error",
      database: "unavailable",
    });
  }
});

await app.register(jwtPlugin);
await app.register(authRoutes);
await app.register(nucleiRoutes);
await app.register(sectorsRoutes);
await app.register(sectorPublicRoutes);
await app.register(speciesRoutes);
await app.register(plantsRoutes);
await app.register(careActivitiesRoutes);
await app.register(plantPhotosRoutes);
await app.register(irrigationRoutes);
await app.register(qrCodesRoutes);
await app.register(dashboardRoutes);
await app.register(teamRoutes);
await app.register(reportsRoutes);
await app.register(sectorActivitiesRoutes);
await app.register(sectorActivityPhotosRoutes);

app.addHook("onClose", async () => {
  await pool.end();
});

const port = Number(process.env.API_PORT ?? 3333);
const host = process.env.API_HOST ?? "127.0.0.1";

try {
  await checkDatabaseConnection();
  app.log.info("PostgreSQL connection established");
  await app.listen({ port, host });
} catch (error) {
  app.log.error(error);
  await app.close();
  process.exit(1);
}
