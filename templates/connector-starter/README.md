# Add an event adapter

The example adapts a ticket with an external ID and a subject. It uses the custom webhook contract. Send the current Unix time in seconds in `X-ProdSpan-Timestamp`. Sign the ASCII timestamp followed by a period and the exact body bytes with HMAC-SHA256 using the shared signing secret. Set `X-ProdSpan-Signature` to `sha256=` followed by the hex digest. Refresh the timestamp and signature before retrying a stale delivery. A stable upstream ticket ID gives each delivery a consistent deduplication key.

Copy the adapter into `packages/connectors/src`, adjust the import to `./adapters.js`, and register the adapter in the connector registry there. Use a distinct provider name for a new integration. Update the database and API provider enums and add it to Data sources. Include fixtures for duplicates, bad signatures, missing fields, customer data redaction and valid delivery. Run the connector tests and the integration suite before deployment.

