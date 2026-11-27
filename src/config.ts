import { z } from 'zod';

const schema = z.object({
  nodeEnv: z.enum(['development', 'test', 'production']).default('development'),
  host: z.string().default('127.0.0.1'),
  port: z.coerce.number().int().positive().default(3000),
  logLevel: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  awsEndpoint: z.string().min(1).optional(),
  awsRegion: z.string().min(1).default('us-east-1'),
  landingBucket: z.string().min(1).default('inbound-landing'),
  reportsBucket: z.string().min(1).default('inbound-reports'),
  queueName: z.string().min(1).default('inbound-files'),
  dlqName: z.string().min(1).default('inbound-files-dlq'),
  filesTable: z.string().min(1).default('inbound-file-records'),
  workerEnabled: z.boolean().default(true),
  defaultPartner: z.string().min(1).default('cedar-wholesale'),
  bridgeWatchDir: z.string().min(1).default('./data/sftp/incoming'),
  bridgePollMs: z.coerce.number().int().positive().default(1000),
  sftpHost: z.string().default('127.0.0.1'),
  sftpPort: z.coerce.number().int().positive().default(2222),
  sftpUser: z.string().default('partner'),
  sftpPassword: z.string().default('pass'),
  sftpDir: z.string().default('/incoming'),
  pollWaitMs: z.coerce.number().int().positive().default(1000),
});

export type Config = z.infer<typeof schema>;

function asBool(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined) return defaultValue;
  return value === '1' || value === 'true';
}

export function loadConfig(env: NodeJS.Dict<string> = process.env): Config {
  return schema.parse({
    nodeEnv: env.NODE_ENV ?? 'development',
    host: env.HOST,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    awsEndpoint: env.AWS_ENDPOINT || undefined,
    awsRegion: env.AWS_REGION,
    landingBucket: env.LANDING_BUCKET,
    reportsBucket: env.REPORTS_BUCKET,
    queueName: env.QUEUE_NAME,
    dlqName: env.DLQ_NAME,
    filesTable: env.FILES_TABLE,
    workerEnabled: asBool(env.WORKER_ENABLED, env.NODE_ENV !== 'test'),
    defaultPartner: env.DEFAULT_PARTNER,
    bridgeWatchDir: env.BRIDGE_WATCH_DIR,
    bridgePollMs: env.BRIDGE_POLL_MS,
    sftpHost: env.SFTP_HOST,
    sftpPort: env.SFTP_PORT,
    sftpUser: env.SFTP_USER,
    sftpPassword: env.SFTP_PASSWORD,
    sftpDir: env.SFTP_DIR,
    pollWaitMs: env.POLL_WAIT_MS,
  });
}
