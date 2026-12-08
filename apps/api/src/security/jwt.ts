
import fastifyJwt from "@fastify/jwt";
import fp from "fastify-plugin";
import type { FastifyPluginAsync } from "fastify";

const secret = process.env.JWT_SECRET;

if (!secret || secret.length < 32) {
  throw new Error("JWT_SECRET ausente ou muito curto.");
}

const jwtPlugin: FastifyPluginAsync = async (app) => {
  await app.register(fastifyJwt, {
    secret,
    sign: {
      expiresIn: "1h",
    },
  });
};

export default fp(jwtPlugin, {
  name: "plantios-jwt",
});
