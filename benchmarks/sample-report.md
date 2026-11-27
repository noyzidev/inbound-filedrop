# Inbound Filedrop — sample report

**Lab-only numbers.** These figures were measured in-process against the demo's in-memory adapters (no AWS account, no production traffic). Do not treat them as capacity claims.

Measured at: 2026-11-27T10:26:13.389Z

## 10,000-row fixture

- rows in file: 10000 (9900 valid, 100 rejected for quantity=0)
- first ingest: 1 message handled in 21 ms (476190 rows/sec)
- accepted: 9900
- rejected: 100
- status: processed_with_errors
- retries: 0
- dead-lettered files: 0

## Idempotent replay

- same partner + checksum resolved to fileId a7f59eba-7889-461e-a2e3-dd455f11093a
- fileId unchanged: true
- replay handling time: 1 ms
