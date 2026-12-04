# inbound-filedrop: idempotent partner CSV intake over SFTP

A small, production-shaped demo of **Integration Delivery**.

**The problem:** Partners drop CSV files into an SFTP inbox. The service should ingest each file once, reject bad rows with a clear report, and not stall silently on a poison file.

**This service:** a fictional partner (`cedar-wholesale`) drops an orders CSV over SFTP. A bridge copies the file into an S3 landing bucket, SQS delivers the event to a worker, and DynamoDB stores file status keyed by `partnerId + content checksum`. Invalid rows are written to a JSON report in a reports bucket. After three failed attempts, the message is dead-lettered. Throughput numbers in `benchmarks/sample-report.md` were measured on this demo and are labeled lab-only.

This is an original portfolio demo. It is not a client project and does not use client schemas, hosts, or credentials.

## Architecture

```mermaid
flowchart LR
  Partner[Partner SFTP drop] --> SFTP[SFTP inbox]
  SFTP --> Bridge[Bridge]
  Bridge --> S3[(S3 landing bucket)]
  S3 --> SQS[SQS]
  SQS --> Worker
  Worker --> DDB[(DynamoDB file records)]
  Worker --> Reports[(S3 reports)]
  SQS --> DLQ[Dead-letter queue]
  Client[GET /files] --> API
  API --> DDB
```

```mermaid
sequenceDiagram
  participant Partner
  participant SFTP
  participant Bridge
  participant S3
  participant SQS
  participant Worker
  participant DDB as DynamoDB

  Partner->>SFTP: PUT incoming/orders.csv
  SFTP->>Bridge: new file on the landing volume
  Bridge->>S3: put cedar-wholesale/orders.csv
  Bridge->>SQS: enqueue object notice
  SQS->>Worker: receive
  Worker->>S3: get object, checksum
  Worker->>DDB: lookup partner+checksum
  alt already processed
    Worker-->>SQS: delete message
  else new or in progress
    Worker->>Worker: validate rows
    Worker->>S3: write error report
    Worker->>DDB: status + counts
    Worker-->>SQS: delete, or retry / DLQ
  end
```

## Stack

TypeScript, Fastify, Zod, Pino, AWS SDK v3 (S3, SQS, DynamoDB), Terraform, LocalStack, SFTP (atmoz/sftp), Docker Compose, Vitest, GitHub Actions.

Default `npm test` and `npm run bench` use in-memory adapters, so they do not need Docker. Compose and CI exercise LocalStack + SFTP + Terraform.

The worker is written so it can also be packaged as a Lambda handler later; v1 runs it as a long-polling process next to the API.

## Quick start

Requires Node.js 22+.

```bash
npm install
npm test
npm run bench
npm run dev
```

Without `AWS_ENDPOINT`, the API uses in-memory stores (useful for tests, not for SFTP).

### Docker Compose (LocalStack + SFTP)

Requires Docker, and Terraform is applied inside the Compose stack.

```bash
docker compose up --build --wait
npm run drop -- fixtures/orders-sample.csv
# then poll
curl -s 'http://127.0.0.1:3000/files?idempotencyKey=cedar-wholesale:'$(shasum -a 256 fixtures/orders-sample.csv | awk '{print $1}')
```

`fixtures/orders-sample.csv` has two valid rows and one rejected row (`quantity=0`). Interactive docs: [http://127.0.0.1:3000/docs](http://127.0.0.1:3000/docs).

LocalStack and SFTP credentials in `.env.example` (`test` / `test`, `partner` / `pass`) are well-known demo values, not production secrets. Do not point Terraform at a real AWS account unless you intend to.

## Scripts

| Script | Purpose |
|---|---|
| `npm test` | Unit tests (in-memory adapters) |
| `npm run bench` | 10,000-row lab throughput measurement |
| `npm run test:compose` | SFTP + LocalStack smoke test |
| `npm run drop -- <file>` | Upload a CSV to the local SFTP inbox |
| `npm run tf:validate` | `terraform init -backend=false` and `validate` |
| `npm run lint` / `npm run typecheck` | ESLint and `tsc` |
| `npm run scan` | Secretlint |

## Trade-offs and limitations

- **Lab-only metrics.** The 10k-row bench runs in-process against in-memory adapters. It is a fixture measurement, not an AWS capacity number.
- **Demo IAM and credentials.** Terraform uses the LocalStack `test`/`test` keys and a worker role that the v1 process does not actually assume. A production deploy would run the worker as that role on Lambda or ECS.
- **Bridge is a pragmatic SFTP-to-S3 copy.** It also enqueues SQS itself because LocalStack S3 notifications can lag. In AWS you would rely on the bucket notification declared in Terraform.
- **Named SFTP volume ownership.** Docker creates `sftp_incoming` as root. The Compose service chowns `/home/partner/incoming` to uid 1001 before `sshd` starts, otherwise partner uploads fail with "Permission denied".
- **Terraform sidecar command.** The official `hashicorp/terraform` image already uses `terraform` as its entrypoint, so Compose runs `init` and `apply` as a single `sh -c` string.
- **S3 test events are ignored.** Attaching a bucket notification publishes an `s3:TestEvent` to the queue. The worker deletes that payload instead of treating it as a file.
- **Idempotency is content-based.** The same CSV dropped under a new filename is treated as the same file. That is usually what you want for a partner resend; it is not versioning.
- **Exactly-once is not guaranteed.** A crash after writing the report and before deleting the SQS message may retry; the checksum lookup makes the retry a no-op once status is terminal.
- **No authentication on the status API.** This is a local lab, not a public portal.
- **Helmet CSP is relaxed** so `/docs` can render.

## License

MIT. This is a portfolio demo; it is not accepting feature requests.
