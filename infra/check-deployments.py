"""Check the service contracts without starting machines or reading credentials."""

import json
from pathlib import Path
import re
import subprocess
import tomllib
from xml.etree import ElementTree

infra = Path(__file__).resolve().parent
root = infra.parent
dockerfile = (root / "Dockerfile").read_text()
targets = set(re.findall(r"^FROM \S+ AS (\S+)$", dockerfile, re.M))
assert "FROM ${PRODSPAN_IMAGE_TARGET} AS deployment" in dockerfile
services = {
    "web": ("hosted-web", 8080, "/overview"),
    "api": ("api", 4000, "/readyz"),
    "worker": ("worker", 4001, "/healthz"),
}
for service, (target, port, path) in services.items():
    assert target in targets, target
    fly = tomllib.loads((infra / "fly" / f"fly.{service}.toml").read_text())
    assert fly["build"]["build-target"] == target
    if service == "web":
        assert fly["http_service"]["force_https"]
        assert fly["http_service"]["internal_port"] == port
        assert fly["http_service"]["checks"][0]["path"] == path
        assert fly["env"]["PRODSPAN_API_UPSTREAM"] == "prodspan-api.internal:4000"
    else:
        assert "http_service" not in fly and "services" not in fly
        assert fly["env"]["PRODSPAN_DEMO"] == "false"
        assert fly["env"]["PRODSPAN_ARTIFACT_STORAGE"] == "s3"
        assert fly["checks"]["ready"]["port"] == port
        assert fly["checks"]["ready"]["path"] == path

railway = {}
for config in (infra / "railway").glob("*.json"):
    data = json.loads(config.read_text())
    railway["web" if config.stem == "railway" else config.stem] = data["deploy"]
    assert data["build"]["builder"] == "DOCKERFILE"
    assert (root / data["build"]["dockerfilePath"]).is_file()
    assert data["deploy"]["restartPolicyType"] in {"NEVER", "ON_FAILURE"}
assert set(railway) == {*services, "migrate", "clickhouse", "postgres", "valkey"}
for name, (_, _, probe) in services.items():
    assert railway[name]["healthcheckPath"] == probe
assert railway["api"]["numReplicas"] == 1
assert railway["migrate"]["startCommand"].endswith("packages/db/src/migrate.ts")
assert railway["migrate"]["restartPolicyType"] == "NEVER"

cfg = ElementTree.parse(infra / "docker/clickhouse/backup-s3.xml")
assert cfg.find("s3/prodspan_backups/secret_access_key").get("from_env") == "PRODSPAN_CH_BACKUP_SECRET_ACCESS_KEY"
for path in infra.rglob("*.sh"):
    subprocess.run(["bash", "-n", path], check=True)
subprocess.run(["bash", infra / "check-operations.sh"], cwd=root, check=True)
print("Deployment contracts passed for Fly, Railway, production sandbox and native S3 backup")
