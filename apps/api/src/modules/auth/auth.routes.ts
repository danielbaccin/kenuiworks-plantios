
import type { FastifyPluginAsync } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { authenticateUser } from "./auth.service.js";

interface LoginBody {
  email: string;
  password: string;
}

export const authRoutes: FastifyPluginAsync = async (app) => {
  await app.register(rateLimit, {
    global: false,
  });

  app.post<{ Body: LoginBody }>(
    "/auth/login",
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: "15 minutes",
        },
      },
      schema: {
        body: {
          type: "object",
          required: ["email", "password"],
          additionalProperties: false,
          properties: {
            email: { type: "string", format: "email", maxLength: 254 },
            password: { type: "string", minLength: 1, maxLength: 128 },
          },
        },
      },
    },
    async (request, reply) => {
      let user: Awaited<ReturnType<typeof authenticateUser>>;
      try {
        user = await authenticateUser(request.body.email, request.body.password);
      } catch (error) {
        if (error instanceof Error && error.message === "NUCLEUS_INACTIVE") {
          return reply.code(403).send({
            error: "NUCLEUS_INACTIVE",
            message: "Núcleo inativo. Entre em contato com o administrador.",
          });
        }
        throw error;
      }

      if (!user) {
        return reply.code(401).send({
          error: "UNAUTHORIZED",
          message: "E-mail ou senha inválidos.",
        });
      }

      const token = app.jwt.sign(
        {
          sub: user.id,
          role: user.systemRole,
        },
        {
          expiresIn: "1h",
        },
      );

      return reply.send({
        token,
        tokenType: "Bearer",
        expiresIn: 3600,
        user,
      });
    },
  );

  app.get("/auth/me", async (request, reply) => {
    try {
      await request.jwtVerify();
      return reply.send({ user: request.user });
    } catch {
      return reply.code(401).send({
        error: "UNAUTHORIZED",
        message: "Autenticação necessária.",
      });
    }
  });
};
