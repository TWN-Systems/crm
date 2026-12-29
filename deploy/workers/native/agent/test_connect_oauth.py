import runpy
from pathlib import Path
from tempfile import TemporaryDirectory
import tomllib
import unittest

module = runpy.run_path(str(Path(__file__).with_name("connect-oauth.py")))
configure = module["configure"]
servers = module["SERVERS"]


class TestOAuth(unittest.TestCase):
    def test_single_resource_and_idempotent_upgrade(self):
        with TemporaryDirectory() as root:
            path = Path(root) / "config.toml"
            configure(path)
            clean = path.read_text()
            entries = tomllib.loads(clean)["mcp_servers"]
            for name, url in servers.items():
                self.assertEqual(entries[name]["url"], url)
                if name.startswith("crm-"):
                    self.assertNotIn("oauth_resource", entries[name])
                else:
                    self.assertEqual(entries[name]["oauth_resource"], url)
            legacy = clean
            for name, url in servers.items():
                if name.startswith("crm-"):
                    legacy = legacy.replace(f'url = "{url}"', f'url = "{url}"\noauth_resource = "{url}"')
            path.write_text(legacy)
            configure(path)
            configure(path)
            self.assertEqual(path.read_text(), clean)

    def test_conflicts_unchanged(self):
        with TemporaryDirectory() as root:
            path = Path(root) / "config.toml"
            for key in ('url = "https://crm.tasmanian.cloud/mcp"', 'command = "crm-review"',
                        'url = "https://crm.webfold.ai/mcp"\nenabled = false',
                        'url = "https://crm.webfold.ai/mcp"\noauth_resource = "https://wrong.invalid/mcp"'):
                raw = "[mcp_servers.crm-webfold]\n" + key + "\n"
                path.write_text(raw)
                with self.assertRaises(ValueError):
                    configure(path)
                self.assertEqual(path.read_text(), raw)
