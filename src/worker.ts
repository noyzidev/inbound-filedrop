import type { Logger } from 'pino';
import type { Config } from './config.js';
import type { AppPorts } from './adapters/types.js';
import { PoisonFileError } from './errors.js';
import { processLandingObject } from './process.js';

export async function handleAvailableMessages(
  ports: AppPorts,
  config: Config,
  logger: Logger,
): Promise<number> {
  const messages = await ports.queue.receive();
  let handled = 0;
  for (const message of messages) {
    try {
      const record = await processLandingObject(ports, config, message.body, message.receiveCount);
      logger.info(
        {
          fileId: record.fileId,
          status: record.status,
          receiveCount: message.receiveCount,
        },
        'processed landing object',
      );
      if (record.status === 'failed') {
        // No explicit DLQ (SQS): keep the message so the redrive policy moves it there.
        if (!ports.queue.sendToDlq) continue;
        await ports.queue.sendToDlq(message.body, record.error ?? 'failed');
      }
      await ports.queue.delete(message.receiptHandle);
      handled += 1;
    } catch (error) {
      logger.warn({ err: error, receiveCount: message.receiveCount }, 'processing attempt failed');
      if (ports.queue.sendToDlq && (error instanceof PoisonFileError || message.receiveCount >= 3)) {
        await ports.queue.sendToDlq(message.body, error instanceof Error ? error.message : 'failed');
        await ports.queue.delete(message.receiptHandle);
        handled += 1;
      }
      // otherwise leave the message for retry (AWS SQS visibility timeout)
    }
  }
  return handled;
}

export function startWorker(ports: AppPorts, config: Config, logger: Logger): () => void {
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    try {
      await handleAvailableMessages(ports, config, logger);
    } catch (error) {
      logger.error({ err: error }, 'worker poll failed');
    } finally {
      if (!stopped) setTimeout(() => void tick(), config.pollWaitMs);
    }
  };
  void tick();
  return () => {
    stopped = true;
  };
}
