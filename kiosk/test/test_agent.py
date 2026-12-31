"""Unit tests for the kiosk agent: python3 -m unittest discover -s kiosk/test"""

import datetime as dt
import http.client
import importlib.machinery
import importlib.util
import json
import os
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
loader = importlib.machinery.SourceFileLoader("agent", os.path.join(HERE, "..", "bin", "owyn-kiosk-agent"))
spec = importlib.util.spec_from_loader("agent", loader)
agent_mod = importlib.util.module_from_spec(spec)
loader.exec_module(agent_mod)


def cfg(**kw):
    c = dict(agent_mod.DEFAULTS)
    c.update(kw)
    return c


class ConfigTest(unittest.TestCase):
    def test_parses_shell_style(self):
        with tempfile.NamedTemporaryFile("w", delete=False) as f:
            f.write('# c\nKIOSK_PARAMS="camera=1&camfov=70"  # note\nOPEN_HOURS=09:00-17:00\nSCREEN_OFF_CMD="wlopm --off \'*\'"\n')
        c = agent_mod.load_config(f.name)
        os.unlink(f.name)
        self.assertEqual(c["KIOSK_PARAMS"], "camera=1&camfov=70")
        self.assertEqual(c["OPEN_HOURS"], "09:00-17:00")
        self.assertEqual(c["SCREEN_OFF_CMD"], "wlopm --off '*'")

    def test_app_url(self):
        self.assertEqual(agent_mod.app_url(cfg(KIOSK_PARAMS="?camera=1&kiosk=0&tier=mid"), 9333),
                         "https://owyn.ai/?camera=1&tier=mid&kiosk=1")
        self.assertEqual(agent_mod.app_url(cfg(KIOSK_URL="http://localhost:3000/?x=1", KIOSK_PARAMS=""), 9400),
                         "http://localhost:3000/?x=1&kiosk=1&kioskport=9400")
        self.assertEqual(agent_mod.health_url(cfg(KIOSK_URL="http://localhost:3000/a")), "http://localhost:3000/api/health")


class HoursTest(unittest.TestCase):
    wed = dt.datetime(2026, 12, 23)  # a Wednesday

    def at(self, h, m=0, day=0):
        return self.wed.replace(hour=h, minute=m) + dt.timedelta(days=day)

    def test_always_open(self):
        self.assertTrue(agent_mod.is_open(cfg(), self.at(3)))

    def test_day_window(self):
        c = cfg(OPEN_HOURS="10:00-18:00")
        self.assertFalse(agent_mod.is_open(c, self.at(9, 59)))
        self.assertTrue(agent_mod.is_open(c, self.at(10)))
        self.assertFalse(agent_mod.is_open(c, self.at(18)))

    def test_days_and_midnight(self):
        c = cfg(OPEN_HOURS="18:00-02:00", OPEN_DAYS="wed-thu")
        self.assertTrue(agent_mod.is_open(c, self.at(23)))
        self.assertTrue(agent_mod.is_open(c, self.at(1, day=1)))   # Thu 01:00 belongs to Wed evening
        self.assertTrue(agent_mod.is_open(c, self.at(1, day=2)))   # Fri 01:00 belongs to Thu evening
        self.assertFalse(agent_mod.is_open(c, self.at(1, day=3)))  # Sat 01:00: Fri is closed
        self.assertFalse(agent_mod.is_open(c, self.at(19, day=2)))
        self.assertTrue(agent_mod.is_open(cfg(OPEN_DAYS="sat-mon"), self.at(12, day=5)))  # Mon, wraps

    def test_override(self):
        c = cfg(OPEN_HOURS="10:00-11:00")
        self.assertTrue(agent_mod.is_open(c, self.at(3), "open"))
        self.assertFalse(agent_mod.is_open(c, self.at(10), "closed"))


class HeartbeatTest(unittest.TestCase):
    def test_actions(self):
        a = agent_mod.Agent(cfg(), 9333)
        self.assertEqual(a.heartbeat({"page": "app", "fps": 60}), "none")
        for _ in range(2):
            self.assertEqual(a.heartbeat({"page": "app", "fps": 0}), "none")
        self.assertEqual(a.heartbeat({"page": "app", "fps": 0}), "reload")
        self.assertEqual(a.heartbeat({"page": "app", "fps": 0, "visible": False}), "none")
        a.online = False
        self.assertEqual(a.heartbeat({"page": "app", "fps": 60}), "offline")
        self.assertEqual(a.heartbeat({"page": "offline"}), "none")
        a.online = True
        self.assertEqual(a.heartbeat({"page": "offline"}), "reload")
        a.open = False
        self.assertEqual(a.heartbeat({"page": "app", "fps": 60}), "closed")
        self.assertEqual(a.start_target(), "/closed")


class HttpTest(unittest.TestCase):
    def setUp(self):
        www = tempfile.mkdtemp()
        with open(os.path.join(www, "offline.html"), "w") as f:
            f.write("<p>resting</p>")
        self.agent = agent_mod.Agent(cfg(WWW_DIR=www), 9333)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), agent_mod.make_handler(self.agent))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.port = self.server.server_address[1]

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def req(self, method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request(method, path, body=body, headers=headers or {})
        r = c.getresponse()
        return r, r.read()

    def test_start_redirects(self):
        r, _ = self.req("GET", "/start")
        self.assertEqual(r.status, 302)
        self.assertEqual(r.getheader("Location"), "https://owyn.ai/?camera=1&attract=1&renderer=webgl&kiosk=1")

    def test_heartbeat_cors(self):
        r, _ = self.req("OPTIONS", "/heartbeat", headers={"Origin": "https://owyn.ai"})
        self.assertEqual(r.status, 204)
        self.assertEqual(r.getheader("Access-Control-Allow-Private-Network"), "true")
        r, body = self.req("POST", "/heartbeat", json.dumps({"fps": 50}), {"Origin": "https://owyn.ai"})
        self.assertEqual(json.loads(body), {"action": "none"})
        self.assertEqual(r.getheader("Access-Control-Allow-Origin"), "https://owyn.ai")

    def test_rejects_other_origins(self):
        r, _ = self.req("POST", "/heartbeat", "{}", {"Origin": "https://evil.example"})
        self.assertEqual(r.status, 403)
        r, _ = self.req("OPTIONS", "/heartbeat", headers={"Origin": "https://evil.example"})
        self.assertEqual(r.status, 403)

    def test_pages(self):
        r, body = self.req("GET", "/offline")
        self.assertEqual((r.status, body), (200, b"<p>resting</p>"))
        r, _ = self.req("GET", "/closed")
        self.assertEqual(r.status, 404)
        r, _ = self.req("GET", "/../../etc/passwd")
        self.assertEqual(r.status, 404)


if __name__ == "__main__":
    unittest.main()
