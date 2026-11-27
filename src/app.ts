import { randomUUID } from 'node:crypto';
import helmet from '@fastify/helmet';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyBaseLogger, type FastifyError, type FastifyInstance } from 'fastify';
import type { Logger } from 'pino';
import type { Config } from './config.js';
import { HttpError, errors } from './errors.js';
import { createLogger } from './logger.js';
import type { AppPorts } from './adapters/types.js';

export type BuildAppOptions = {
  config: Config;
  ports: AppPorts;
  logger?: Logger;
};

declare module 'fastify' {
  interface FastifyInstance {
    config: Config;
    ports: AppPorts;
  }
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: (options.logger ?? createLogger(options.config.logLevel)) as FastifyBaseLogger,
    genReqId: (request) => {
      const incoming = request.headers['x-request-id'];
      return typeof incoming === 'string' && incoming.trim() ? incoming.trim() : randomUUID();
    },
    requestIdHeader: 'x-request-id',
  });

  app.decorate('config', options.config);
  app.decorate('ports', options.ports);

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Inbound Filedrop',
        version: '1.0.0',
        description:
          'Demo integration: partner CSVs land via SFTP, are ingested once from S3/SQS, and get a per-file error report. Lab-only.',
      },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });
  app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    if (error instanceof HttpError) {
      return reply
        .status(error.statusCode)
        .send({ error: { code: error.code, message: error.message } });
    }
    const fastifyError = error as FastifyError;
    if (fastifyError.validation || fastifyError.code === 'FST_ERR_VALIDATION') {
      return reply.status(400).send({ error: { code: 'bad_request', message: 'Invalid request' } });
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply
      .status(500)
      .send({ error: { code: 'internal_error', message: 'Internal server error' } });
  });

  app.get('/health', async () => ({ status: 'ok' as const }));

  app.get('/files', async (request) => {
    const query = request.query as { idempotencyKey?: string };
    if (!query.idempotencyKey) {
      throw errors.badRequest('idempotencyKey query parameter is required');
    }
    const record = await app.ports.files.findByIdempotencyKey(query.idempotencyKey);
    if (!record) throw errors.notFound();
    return record;
  });

  app.get('/files/:id', async (request) => {
    const params = request.params as { id: string };
    const record = await app.ports.files.get(params.id);
    if (!record) throw errors.notFound();
    return record;
  });

  return app;
}
