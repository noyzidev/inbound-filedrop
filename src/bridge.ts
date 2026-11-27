import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from './config.js';
import { createAwsPorts } from './adapters/aws.js';
import { createLogger } from './logger.js';

async function uploadNewFiles() {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  if (!config.awsEndpoint) {
    throw new Error('AWS_ENDPOINT is required for the SFTP-to-S3 bridge');
  }
  const ports = await createAwsPorts(config);
  const seen = new Set<string>();

  const tick = async () => {
    let entries: string[];
    try {
      entries = await fs.readdir(config.bridgeWatchDir);
    } catch (error) {
      logger.warn({ err: error, dir: config.bridgeWatchDir }, 'watch directory not ready');
      return;
    }
    for (const name of entries) {
      if (name.startsWith('.')) continue;
      const full = path.join(config.bridgeWatchDir, name);
      const stat = await fs.stat(full).catch(() => undefined);
      if (!stat?.isFile()) continue;
      const fingerprint = `${name}:${stat.size}:${stat.mtimeMs}`;
      if (seen.has(fingerprint)) continue;
      const body = await fs.readFile(full);
      const key = `${config.defaultPartner}/${name}`;
      await ports.objects.put(config.landingBucket, key, body, 'text/csv');
      // LocalStack notifications can be delayed or missing; enqueue explicitly as well.
      await ports.queue.send({ bucket: config.landingBucket, key });
      seen.add(fingerprint);
      logger.info({ key, bytes: body.length }, 'bridged SFTP drop to landing bucket');
    }
  };

  logger.info({ dir: config.bridgeWatchDir }, 'sftp bridge started');
  for (;;) {
    try {
      await tick();
    } catch (error) {
      logger.error({ err: error }, 'bridge tick failed');
    }
    await new Promise((resolve) => setTimeout(resolve, config.bridgePollMs));
  }
}

uploadNewFiles().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
