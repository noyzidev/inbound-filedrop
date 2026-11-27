import 'dotenv/config';
import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { createAwsPorts } from './adapters/aws.js';
import { createMemoryPorts } from './adapters/memory.js';
import { createLogger } from './logger.js';
import { startWorker } from './worker.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  const ports = config.awsEndpoint ? await createAwsPorts(config) : createMemoryPorts();
  if (!config.awsEndpoint) {
    logger.warn('AWS_ENDPOINT is not set; using in-memory adapters. Data will not persist.');
  }

  const app = await buildApp({ config, ports, logger });
  const stopWorker = config.workerEnabled ? startWorker(ports, config, logger) : () => undefined;

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    stopWorker();
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  await app.listen({ host: config.host, port: config.port });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
