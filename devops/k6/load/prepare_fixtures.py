"""Build offline fixtures for an isolated WireMock + M5 deployment. No network."""

import argparse
import copy
import json
import os
from pathlib import Path
import re
import runpy
from urllib.parse import urlsplit
from uuid import NAMESPACE_URL, uuid5

DEVOPS = Path(__file__).resolve().parents[2]


def plan(seed, count, m4_template):
    def identity(kind, slot):
        return str(uuid5(NAMESPACE_URL, f"m5-load/{seed}/{kind}/{slot}"))

    for slot in range(1, count + 1):
        # El paso de 0.0001 conserva cada slot tras la lectura de FLOAT en G13.
        lat = f"{-(274512 + slot) / 10000:.4f}".rstrip("0")
        drivers = [identity(kind, slot) for kind in ("driver-a", "driver-b")]
        row = {"clientId": identity("client", slot), "lat": float(lat), "drivers": drivers}
        mapping = copy.deepcopy(m4_template)
        mapping.update(name=f"M5 load: M4 slot {slot:04}", priority=2)
        query = mapping["request"]["queryParameters"]
        query["origen_latitud"] = {"matches": re.escape(lat) + "0*"}
        query["origen_longitud"] = {"matches": r"-58\.98670*"}
        for candidate, driver in zip(mapping["response"]["jsonBody"]["conductores"], drivers, strict=True):
            candidate["conductor_id"] = driver
        yield row, mapping


def write(path, value):
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w", encoding="utf-8") as f:
        json.dump(value, f, indent=2)
        f.write("\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="Existing empty private directory outside the repo")
    parser.add_argument("--seed", default="m5-comparable-v1")
    parser.add_argument("--count", type=int, default=1000)
    args = parser.parse_args()
    dest = args.output.resolve()
    if not 1 <= args.count <= 1000 or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", args.seed):
        parser.error("Invalid --seed or --count (1 to 1000)")
    if not dest.is_dir() or DEVOPS.parent in (dest, *dest.parents) or any(dest.iterdir()):
        parser.error("Use an existing empty private directory outside the repository")
    if os.name == "posix" and dest.stat().st_mode & 0o077:
        parser.error("Use a private output directory (chmod 700)")
    issuer = os.environ.get("KEYCLOAK_ISSUER", "")
    audience = os.environ.get("KEYCLOAK_AUDIENCE", "")
    parsed = urlsplit(issuer)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.query or parsed.fragment or not audience:
        parser.error("Set KEYCLOAK_ISSUER and KEYCLOAK_AUDIENCE for the dedicated mocked realm")

    # Reuse the committed CI signer and claims, but never call publicar_jwks.
    signer = runpy.run_path(str(DEVOPS / "ci" / "m1_tokens_prueba.py"))
    key = signer["rsa"].generate_private_key(public_exponent=65537, key_size=2048)
    jwk = json.loads(signer["jwt"].algorithms.RSAAlgorithm.to_jwk(key.public_key()))
    jwk.update(kid=signer["KID"], use="sig", alg="RS256")
    service = signer["firmar"](key, issuer, audience, "m3-conductores", ["SERVICIO"], "m5:offers:respond")
    static = DEVOPS / "mocks" / "mappings"
    template = json.loads((static / "m4-cercanos-con-candidatos.json").read_text(encoding="utf-8"))
    target = dest / "wiremock" / "mappings"
    target.mkdir(parents=True)
    for path in sorted(static.glob("*.json")):
        if path.name != "m4-cercanos-con-candidatos.json":
            write(target / path.name, json.loads(path.read_text(encoding="utf-8")))
    write(target / "load-jwks.json", {
        "name": "Load-only JWKS", "request": {"method": "GET", "urlPath": parsed.path.rstrip("/") + "/protocol/openid-connect/certs"},
        "response": {"status": 200, "headers": {"Content-Type": "application/json"}, "jsonBody": {"keys": [jwk]}},
    })
    clients = []
    for slot, (row, mapping) in enumerate(plan(args.seed, args.count, template), 1):
        row["token"] = signer["firmar"](key, issuer, audience, row["clientId"], ["CLIENTE"])
        clients.append(row)
        write(target / f"load-m4-{slot:04}.json", mapping)
    write(dest / "fixtures.json", {"schema": 1, "serviceToken": service, "clients": clients})
    print(f"Prepared {args.count} slots; mount only wiremock/ and keep fixtures.json private")


if __name__ == "__main__":
    main()
