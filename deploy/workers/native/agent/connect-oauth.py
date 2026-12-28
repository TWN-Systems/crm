"""Configure separate HTTP MCP servers in a Codex profile. Python 3.11+."""
import argparse
import copy
import json
import os
import re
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
    def read_config():
        with path.open("r", encoding="utf-8", newline="") as f:
            return f.read()

    raw = read_config() if path.exists() else ""
    cfg = tomllib.loads(raw)
    prefix = ""
    for key, expected in (("mcp_oauth_callback_port", 14555), ("mcp_oauth_callback_url", CALLBACK)):
        if key in cfg and cfg[key] != expected:
            raise ValueError(f"Existing {key} differs. Use a separate CODEX_HOME.")
        if key not in cfg:
            prefix += f"{key} = {json.dumps(expected)}\n"
    output = prefix + raw
    expected = copy.deepcopy(cfg)
    expected.setdefault("mcp_oauth_callback_port", 14555)
    expected.setdefault("mcp_oauth_callback_url", CALLBACK)
    entries = expected.setdefault("mcp_servers", {})
    for name, url in SERVERS.items():
        entry = entries.get(name)
        if entry is None:
            # Managed OAuth discovery derives the resource from this URL.
            # Supplying it again produces two resource parameters in Codex.
            output += f'\n[mcp_servers.{name}]\nurl = "{url}"\n'
            entries[name] = {"url": url}
        elif entry.get("url") != url or entry.get("enabled") is False:
            raise ValueError(f"Existing {name} differs. Preserve the VPN bridge with a separate CODEX_HOME.")
        elif "oauth_resource" in entry:
            if entry["oauth_resource"] != url:
                raise ValueError(f"Existing {name} uses a different OAuth resource. Use a separate CODEX_HOME.")
            # Only migrate the exact three-line block emitted by the previous
            # helper; do not rewrite quoted/multi-line/custom TOML or other
            # server entries. Compare the complete parsed document afterward.
            header = re.escape(f"[mcp_servers.{name}]")
            assignment = re.escape(f'url = "{url}"')
            resource = re.escape(f'oauth_resource = "{url}"')
            pattern = re.compile(
                rf"^({header}\r?\n{assignment}\r?\n){resource}(?:\r?\n|$)",
                re.MULTILINE,
            )
            output, count = pattern.subn(r"\1", output)
            if count != 1:
                raise ValueError(f"Existing {name} uses custom TOML. Preserve it in a separate CODEX_HOME.")
            del entry["oauth_resource"]
    if tomllib.loads(output) != expected:
        raise ValueError("Profile edit would change unrelated configuration; use a separate CODEX_HOME.")
    if output != raw:
        tmp = path.with_name("config.toml.captable-new")
        with os.fdopen(os.open(tmp,os.O_WRONLY|os.O_EXCL|os.O_CREAT,0o600),"w",encoding="utf-8",newline="") as f:
            f.write(output)
        if path.exists() and read_config()!=raw:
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
