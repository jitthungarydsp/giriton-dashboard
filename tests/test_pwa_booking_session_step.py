import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


ROOT = Path(__file__).resolve().parents[1]


class PwaBookingSessionStepTest(unittest.TestCase):
    def test_runner_entry_point_with_and_without_saved_session(self):
        workflow = (ROOT / ".github/workflows/pwa-auto-booking.yml").read_text(encoding="utf-8")
        step = workflow.split("id: saved_session", 1)[1]
        source = step.split("python - <<'PY'\n", 1)[1].split("\n          PY", 1)[0]
        source = "\n".join(line.removeprefix("          ") for line in source.splitlines())
        fake_transport = """
import os
import sys
from types import SimpleNamespace

def storage(method, url, **kwargs):
    assert method == "GET" and url.endswith("/hub-session-cache/session.json")
    if os.environ["TEST_SESSION"] == "cached":
        return SimpleNamespace(status_code=200, json=lambda: {"headers": {"Cookie": "test-cookie"}})
    return SimpleNamespace(status_code=404)

def probe(url, **kwargs):
    assert "warehouses/2/dsps/8" in url
    assert kwargs["headers"]["Cookie"] == "test-cookie"
    return SimpleNamespace(status_code=200, json=list)

sys.modules["requests"] = SimpleNamespace(request=storage, get=probe, RequestException=OSError)
"""
        for mode in ("cached", "unavailable"):
            with self.subTest(mode=mode), TemporaryDirectory() as directory:
                root = Path(directory)
                env = {
                    **os.environ,
                    "BOOKING_DATE": "2026-12-17",
                    "BOOKING_COURIER": "9996",
                    "APPROVED_SHIFTS": "BUD2@05:30@218",
                    "COURIER_HUB_AUTH_CACHE_FILE": str(root / "session.json"),
                    "GITHUB_OUTPUT": str(root / "output"),
                    "GITHUB_ENV": str(root / "env"),
                    "SUPABASE_URL": "https://supabase.example.test",
                    "SUPABASE_SERVICE_ROLE_KEY": "test-key",
                    "PYTHONUTF8": "1",
                    "TEST_SESSION": mode,
                }
                result = subprocess.run(
                    [sys.executable, "-"], input=fake_transport + "\n" + source, text=True,
                    encoding="utf-8", capture_output=True, cwd=ROOT, env=env, timeout=15,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                output = (root / "output").read_text(encoding="utf-8")
                self.assertIn(f"mode={mode}\n", output)
                self.assertIn("warehouses=2\n", output)
                self.assertEqual((root / "session.json").exists(), mode == "cached")
