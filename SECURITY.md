# Security reporting

Use [Report a vulnerability](https://github.com/hitrich/prodspan/security/advisories/new) to send a private report to the maintainers. Include the affected version or commit, steps to reproduce with synthetic data, and the impact you observed. Omit credentials, tenant identifiers and customer content.

If the form is unavailable, arrange a private exchange with the maintainers. Keep security details out of public issues and pull requests.

## Deployment boundaries

The seeded demo signs requests in as a synthetic owner. Bind it to loopback. Use an authenticated deployment with TLS, production secrets and a restricted network for real data. Treat the Docker daemon and database administrator credentials as privileged. Leave the crawler profile off unless required. Configure local inference hosts independently of crawler egress.

Do not expose database, queue or renderer ports publicly. Back up the credential vault keys separately from database backups. Rotate exposed keys and revoke affected sessions. Review outbound destinations, provider terms and data retention before enabling an integration. Treat all customer quotes, website content and external tool output as untrusted. Review proposals and CLI plans before execution.

