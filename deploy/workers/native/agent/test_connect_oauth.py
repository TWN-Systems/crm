"""Configure-only regressions for the managed OAuth resource fix; no login or tokens."""
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import tomllib
import unittest

SCRIPT = Path(__file__).with_name("connect-oauth.py")
spec = importlib.util.spec_from_file_location("connect_oauth", SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ConfigureTests(unittest.TestCase):
    def test_new_configure_only_uses_discovery_and_fixed_callback(self):
        with tempfile.TemporaryDirectory() as directory:
            env = os.environ.copy()
            env["CODEX_HOME"] = directory
            subprocess.run([sys.executable, str(SCRIPT), "--configure-only"], env=env, check=True)
            path = Path(directory) / "config.toml"
            parsed = tomllib.loads(path.read_text())
            self.assertEqual(parsed["mcp_oauth_callback_port"], 14555)
            self.assertEqual(parsed["mcp_oauth_callback_url"], module.CALLBACK)
            self.assertEqual(parsed["mcp_servers"], {key: {"url": value} for key, value in module.SERVERS.items()})
            raw = path.read_bytes()
            module.configure(path)
            self.assertEqual(path.read_bytes(), raw)

    def test_migrates_exact_old_generated_entries_without_editing_unrelated_server(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.toml"
            unrelated = '# retain this exact comment\r\n[mcp_servers.other]\r\nurl = "https://other.example.org/mcp"\r\noauth_resource = "https://other.example.org/mcp"\r\n'
            old = unrelated + "".join(f'\r\n[mcp_servers.{key}]\r\nurl = "{url}"\r\noauth_resource = "{url}"\r\n' for key, url in module.SERVERS.items())
            path.write_bytes(old.encode())
            module.configure(path)
            raw = path.read_bytes()
            self.assertIn(unrelated.encode(), raw)
            parsed = tomllib.loads(raw.decode())
            self.assertEqual(parsed["mcp_servers"]["other"]["oauth_resource"],"https://other.example.org/mcp")
            for key,url in module.SERVERS.items():
                self.assertEqual(parsed["mcp_servers"][key], {"url": url})
            module.configure(path)
            self.assertEqual(raw,path.read_bytes())

    def test_existing_discovery_entry_keeps_nonconflicting_settings(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.toml"
            path.write_text('[mcp_servers.crm-webfold]\nurl = "https://crm.webfold.ai/mcp"\nstartup_timeout_sec = 30\n')
            module.configure(path)
            row = tomllib.loads(path.read_text())["mcp_servers"]["crm-webfold"]
            self.assertEqual(row, {"url":"https://crm.webfold.ai/mcp","startup_timeout_sec":30})

    def test_refuses_conflicting_or_nontrivial_existing_profile_without_changes(self):
        cases = [
            'mcp_oauth_callback_port = 12345\n',
            '[mcp_servers.crm-webfold]\nurl = "https://other.example.org/mcp"\n',
            '[mcp_servers.crm-webfold]\nurl = "https://crm.webfold.ai/mcp"\noauth_resource = "https://other.example.org/mcp"\n',
            '[mcp_servers.crm-webfold]\nurl = "https://crm.webfold.ai/mcp"\n# Custom formatting\noauth_resource = "https://crm.webfold.ai/mcp"\n',
            '[mcp_servers.crm-webfold]\nurl = "https://crm.webfold.ai/mcp"\nenabled = false\n',
        ]
        for old in cases:
            with self.subTest(old=old), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "config.toml"
                path.write_text(old)
                with self.assertRaises(ValueError):
                    module.configure(path)
                self.assertEqual(path.read_text(),old)


if __name__ == "__main__":
    unittest.main()
