"""Configure separate HTTP MCP servers in a Codex profile. Python 3.11+."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tomllib

SERVERS = {
    "crm-webfold": "https://crm.webfold.ai/mcp",
    "crm-tascloud": "https://crm.tasmanian.cloud/mcp",
    "captable": "https://captable.twn.systems/mcp",
}
CALLBACK = "http://127.0.0.1:14555/callback"


def configure(path):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.is_symlink():
        raise ValueError("Use a regular Codex profile")
    raw = path.read_text() if path.exists() else ""
    cfg = tomllib.loads(raw)
    prefix = ""
    for key, expected in (("mcp_oauth_callback_port", 14555), ("mcp_oauth_callback_url", CALLBACK)):
        if key in cfg and cfg[key] != expected:
            raise ValueError(f"Existing {key} differs. Use a separate CODEX_HOME.")
        if key not in cfg:
            prefix += f"{key} = {json.dumps(expected)}\n"
    output = prefix + raw
    for name, url in SERVERS.items():
        entry = cfg.get("mcp_servers", {}).get(name)
        generated = f'[mcp_servers.{name}]\nurl = "{url}"\n'
        legacy = generated + f'oauth_resource = "{url}"\n'
        crm = name.startswith("crm-")
        if entry is None:
            output += "\n" + (generated if crm else legacy)
        elif crm and entry == {"url": url, "oauth_resource": url} and output.count(legacy) == 1:
            output = output.replace(legacy, generated, 1)
        elif entry.get("url") != url or entry.get("oauth_resource") != (None if crm else url) or entry.get("enabled") is False:
            raise ValueError(f"Existing {name} differs. Preserve the VPN bridge with a separate CODEX_HOME.")
    updated = tomllib.loads(output)
    for name, url in SERVERS.items():
        entry = updated["mcp_servers"][name]
        if entry.get("url") != url or (name.startswith("crm-") and "oauth_resource" in entry):
            raise ValueError(f"Check the resource for {name} in a separate profile.")
    if output != raw:
        tmp = path.with_name("config.toml.captable-new")
        with os.fdopen(os.open(tmp,os.O_WRONLY|os.O_EXCL|os.O_CREAT,0o600),"w") as f:
            f.write(output)
        if path.exists() and path.read_text()!=raw:
            tmp.unlink()
            raise ValueError("Profile changed during setup")
        os.replace(tmp,path)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--configure-only",action="store_true")
    args = parser.parse_args()
    configure(Path(os.environ.get("CODEX_HOME",Path.home()/".codex"))/"config.toml")
    if args.configure_only:
        return
    for name in SERVERS:
        subprocess.run(["codex","mcp","login",name],check=True)
    rows=json.loads(subprocess.check_output(["codex","mcp","list","--json"]))
    states={row["name"]:row["auth_status"] for row in rows if row["name"] in SERVERS}
    for name in SERVERS:
        print(name,states.get(name,"missing"))
    if any(states.get(name)!="oauth" for name in SERVERS):
        raise SystemExit("OAuth connection incomplete")


if __name__=="__main__":
    main()
