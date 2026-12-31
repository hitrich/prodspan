FROM valkey/valkey:8.0-alpine
CMD ["sh","-ec","exec valkey-server --appendonly yes --maxmemory 192mb --maxmemory-policy noeviction --requirepass \"${VALKEY_PASSWORD:?Set a private password}\""]
