import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import SftpClient from 'ssh2-sftp-client';
import { loadConfig } from '../src/config.js';

async function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: npm run drop -- <path-to-csv>');
    process.exit(1);
  }
  const config = loadConfig();
  const body = await readFile(file);
  const name = path.basename(file);
  const sftp = new SftpClient();
  await sftp.connect({
    host: config.sftpHost,
    port: config.sftpPort,
    username: config.sftpUser,
    password: config.sftpPassword,
  });
  try {
    const remote = `${config.sftpDir.replace(/\/$/, '')}/${name}`;
    await sftp.put(body, remote);
    console.log(`Dropped ${body.length} bytes to ${remote} on ${config.sftpHost}:${config.sftpPort}`);
  } finally {
    await sftp.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
