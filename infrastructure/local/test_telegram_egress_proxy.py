"""ADR-030: the local Telegram egress allowlist proxy. Socket pairs only; nothing here touches a network."""
import os
import socket
import struct
import sys
import threading
import unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import telegram_egress_proxy as proxy  # noqa: E402

RANGES = proxy.load_ranges(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "staging", "telegram-cidr-ipv4.txt"))


def request(atyp_payload, cmd=1):
    return b"\x05\x01\x00" + b"\x05" + bytes([cmd]) + b"\x00" + atyp_payload


def ipv4(addr, port):
    return b"\x01" + socket.inet_aton(addr) + struct.pack("!H", port)


class Rules(unittest.TestCase):
    def test_only_telegram_ranges_and_ports(self):
        self.assertTrue(proxy.allowed(RANGES, "149.154.167.51", 443))
        self.assertTrue(proxy.allowed(RANGES, "91.108.56.10", 5222))
        for address, port in (("1.1.1.1", 443), ("149.154.167.51", 22), ("10.0.0.1", 443), ("not-an-ip", 443), ("2001:67c:4e8::1", 443)):
            self.assertFalse(proxy.allowed(RANGES, address, port), (address, port))

    def test_a_private_or_too_wide_range_file_is_refused(self):
        import tempfile
        for content in ("10.0.0.0/8\n", "0.0.0.0/0\n", "\n"):
            with tempfile.NamedTemporaryFile("w", delete=False, suffix=".txt") as f:
                f.write(content)
            with self.assertRaises(ValueError):
                proxy.load_ranges(f.name)
            os.unlink(f.name)


class Socks(unittest.TestCase):
    def run_one(self, payload):
        client, server = socket.socketpair()
        connected = []

        def fake_connect(addr, timeout=None):
            connected.append(addr)
            a, b = socket.socketpair()
            threading.Thread(target=lambda: (b.recv(10), b.close()), daemon=True).start()
            return a
        t = threading.Thread(target=proxy.handle_socks, args=(server, RANGES), kwargs={"connect": fake_connect, "log": lambda e: None}, daemon=True)
        t.start()
        client.sendall(payload)
        greeting = client.recv(2)
        reply = client.recv(10)
        client.close()
        t.join(timeout=5)
        return greeting, reply, connected

    def test_telegram_address_is_relayed(self):
        greeting, reply, connected = self.run_one(request(ipv4("149.154.167.51", 443)))
        self.assertEqual((greeting, reply[1]), (b"\x05\x00", 0x00))
        self.assertEqual(connected, [("149.154.167.51", 443)])

    def test_other_address_host_name_and_bind_are_refused_without_connecting(self):
        for payload, code in ((request(ipv4("1.1.1.1", 443)), 0x02), (request(b"\x03\x0bexample.com" + struct.pack("!H", 443)), 0x02), (request(ipv4("149.154.167.51", 443), cmd=2), 0x07)):
            _greeting, reply, connected = self.run_one(payload)
            self.assertEqual((reply[1], connected), (code, []))


class IdleTimeout(unittest.TestCase):
    """26 Nov 2026 regression: socket.create_connection's connect timeout used to stay on the upstream socket, so a Telegram connection that was quiet for
    15 s was cut (TDLib reconnected every ~15 s). Real loopback sockets and the real create_connection; the timeouts are shortened for the test."""

    def setUp(self):
        self.saved = (proxy.CONNECT_TIMEOUT, proxy.IDLE_TIMEOUT)
        proxy.CONNECT_TIMEOUT, proxy.IDLE_TIMEOUT = 0.3, 3.0

    def tearDown(self):
        proxy.CONNECT_TIMEOUT, proxy.IDLE_TIMEOUT = self.saved

    def relay_after_silence(self, silence):
        import time
        up = socket.socket()
        up.bind(("127.0.0.1", 0))
        up.listen(1)
        port = up.getsockname()[1]

        def upstream():
            c, _ = up.accept()
            time.sleep(silence)
            try:
                c.sendall(b"after-silence")
                time.sleep(0.5)
            except OSError:
                pass
            c.close()
            up.close()
        threading.Thread(target=upstream, daemon=True).start()
        timeouts = []

        def connect(addr, timeout=None):
            timeouts.append(timeout)
            return socket.create_connection(("127.0.0.1", port), timeout=timeout)  # the real call: it leaves `timeout` on the socket
        client, server = socket.socketpair()
        threading.Thread(target=proxy.handle_socks, args=(server, RANGES), kwargs={"connect": connect, "log": lambda e: None}, daemon=True).start()
        client.sendall(request(ipv4("149.154.167.51", 443)))
        self.assertEqual(client.recv(2), b"\x05\x00")
        self.assertEqual(client.recv(10)[1], 0x00)
        client.settimeout(silence + 5)
        data = client.recv(100)
        client.close()
        return data, timeouts

    def test_a_quiet_connection_outlives_the_connect_timeout(self):
        data, timeouts = self.relay_after_silence(1.0)  # silent for > 3x the connect timeout, < the idle timeout
        self.assertEqual(timeouts, [0.3])
        self.assertEqual(data, b"after-silence")

    def test_the_idle_timeout_still_ends_a_dead_connection(self):
        data, _ = self.relay_after_silence(4.0)  # silent for longer than the idle timeout
        self.assertEqual(data, b"")


class RealProcess(unittest.TestCase):
    """The proxy as its own process on real loopback sockets: the API relay works; SOCKS refuses a non-Telegram address and a host name before connecting anywhere."""

    def test_relay_and_refusals(self):
        import http.server
        import subprocess
        import time

        class Health(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"status":"ok"}')

            def log_message(self, *args):
                pass
        api = http.server.HTTPServer(("127.0.0.1", 0), Health)
        threading.Thread(target=api.serve_forever, daemon=True).start()
        socks_port, relay_port = free_port(), free_port()
        env = dict(os.environ, TWINS_TELEGRAM_RANGES=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "staging", "telegram-cidr-ipv4.txt"),
                   TWINS_API_RELAY_TARGET="127.0.0.1:%d" % api.server_address[1], TWINS_PROXY_SOCKS_PORT=str(socks_port), TWINS_PROXY_API_PORT=str(relay_port), TWINS_PROXY_BIND="127.0.0.1")
        proc = subprocess.Popen([sys.executable, "-E", "-s", "-B", os.path.join(os.path.dirname(os.path.abspath(__file__)), "telegram_egress_proxy.py")], env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        try:
            self.assertTrue(proc.stdout.readline().decode().startswith("egress.ready"))
            for _ in range(50):
                try:
                    socket.create_connection(("127.0.0.1", relay_port), timeout=1).close()
                    break
                except OSError:
                    time.sleep(0.1)
            c = socket.create_connection(("127.0.0.1", relay_port), timeout=5)
            c.sendall(b"GET /health HTTP/1.0\r\nHost: x\r\n\r\n")
            data = b""
            while True:
                chunk = c.recv(4096)
                if not chunk:
                    break
                data += chunk
            c.close()
            self.assertIn(b'{"status":"ok"}', data)
            for payload, code in ((request(ipv4("1.1.1.1", 443)), 0x02), (request(b"\x03\x0bexample.com" + struct.pack("!H", 443)), 0x02)):
                s = socket.create_connection(("127.0.0.1", socks_port), timeout=5)
                s.sendall(payload)
                self.assertEqual(s.recv(2), b"\x05\x00")
                self.assertEqual(s.recv(10)[1], code)
                s.close()
        finally:
            proc.terminate()
            proc.wait(timeout=5)
            proc.stdout.close()
            api.shutdown()
            api.server_close()


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


if __name__ == "__main__":
    unittest.main()
