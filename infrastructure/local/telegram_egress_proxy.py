#!/usr/bin/env python3
"""ADR-030: the LOCAL egress allowlist for the Telegram capture client (the local counterpart of infrastructure/staging/capture-egress-firewall.sh).

The capture container sits on an INTERNAL Docker network with no route out, so its fail-closed egress self-test (1.1.1.1:443 must be unreachable) holds.
This proxy is the only thing on that network with a way out, and it allows exactly two things:
  1. SOCKS5 CONNECT (no authentication, CONNECT only, IPv4 addresses only - never a host name) to Telegram's published address ranges (telegram-cidr-ipv4.txt)
     on ports 443, 80 or 5222. Anything else is refused with SOCKS reply 0x02 (not allowed by ruleset). TDLib is configured with addProxy (TWINS_TELEGRAM_SOCKS5).
  2. A plain TCP relay from its port 4100 to the TWINS API on the host (host.docker.internal:4100), for the internal ingest and control endpoints only
     (the API refuses those from anything carrying proxy headers; this relay adds none).
Standard library only. It never reads, logs or stores what passes through: one content-free line per connection (allowed or refused, never an address
outside the Telegram ranges in full, never a byte of payload)."""
import ipaddress
import os
import socket
import struct
import sys
import threading

ALLOWED_PORTS = frozenset({443, 80, 5222})
BUFFER = 65536
IDLE_TIMEOUT = 600
# Only for establishing the upstream connection. socket.create_connection leaves its timeout on the socket for the socket's whole life, so every
# connected upstream is switched to IDLE_TIMEOUT straight after connecting (see _connected). Before 26 Nov 2026 it was not, and every quiet Telegram
# connection was cut after 15 s of silence (TDLib reconnected about every 15 s; full-platform audit, 25 Nov 2026).
CONNECT_TIMEOUT = 15


def load_ranges(path):
    nets = []
    with open(path, "r", encoding="ascii") as handle:
        for line in handle:
            line = line.strip()
            if line and not line.startswith("#"):
                net = ipaddress.ip_network(line, strict=True)
                if net.version != 4 or net.is_private or net.prefixlen < 16:
                    raise ValueError("refusing a non-public or too-wide range")
                nets.append(net)
    if not nets:
        raise ValueError("no Telegram ranges")
    return tuple(nets)


def allowed(ranges, address, port):
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    return ip.version == 4 and port in ALLOWED_PORTS and any(ip in net for net in ranges)


def _recv_exact(sock, n):
    data = b""
    while len(data) < n:
        chunk = sock.recv(n - len(data))
        if not chunk:
            raise ConnectionError("closed")
        data += chunk
    return data


def socks5_request(sock):
    """Reads a SOCKS5 greeting and request. Returns (ipv4 string, port) for a CONNECT to an IPv4 address, or (None, reply code) when refused."""
    version, nmethods = _recv_exact(sock, 2)
    if version != 5:
        return None, 0x01
    methods = _recv_exact(sock, nmethods)
    if 0x00 not in methods:
        sock.sendall(b"\x05\xff")
        return None, 0x01
    sock.sendall(b"\x05\x00")
    ver, cmd, _rsv, atyp = _recv_exact(sock, 4)
    if ver != 5:
        return None, 0x01
    if atyp == 0x01:
        address = socket.inet_ntoa(_recv_exact(sock, 4))
    elif atyp == 0x03:
        _recv_exact(sock, _recv_exact(sock, 1)[0])  # a host name: always refused (TDLib connects by address)
        _recv_exact(sock, 2)
        return None, 0x02
    elif atyp == 0x04:
        _recv_exact(sock, 18)
        return None, 0x08
    else:
        return None, 0x08
    port = struct.unpack("!H", _recv_exact(sock, 2))[0]
    if cmd != 0x01:
        return None, 0x07
    return address, port


def _reply(sock, code):
    sock.sendall(b"\x05" + bytes([code]) + b"\x00\x01" + b"\x00\x00\x00\x00" + b"\x00\x00")


def _pipe(a, b):
    try:
        while True:
            data = a.recv(BUFFER)
            if not data:
                break
            b.sendall(data)
    except OSError:
        pass
    finally:
        for s in (a, b):
            try:
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def _relay(a, b):
    t = threading.Thread(target=_pipe, args=(b, a), daemon=True)
    t.start()
    _pipe(a, b)
    t.join(timeout=5)
    a.close()
    b.close()


def _connected(sock):
    """A freshly connected upstream gets the relay's idle timeout instead of the connect timeout it inherited from socket.create_connection."""
    sock.settimeout(IDLE_TIMEOUT)
    return sock


def handle_socks(client, ranges, connect=socket.create_connection, log=print):
    client.settimeout(IDLE_TIMEOUT)
    try:
        address, port = socks5_request(client)
        if address is None or not allowed(ranges, address, port):
            _reply(client, 0x02 if address is not None else port)
            log("egress.refused")
            client.close()
            return False
        upstream = _connected(connect((address, port), timeout=CONNECT_TIMEOUT))
        _reply(client, 0x00)
        log("egress.allowed")
        _relay(client, upstream)
        return True
    except (OSError, ConnectionError, ValueError):
        client.close()
        return False


def serve(port, handler):
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind((os.environ.get("TWINS_PROXY_BIND", "0.0.0.0"), port))
    server.listen(32)
    while True:
        client, _addr = server.accept()
        threading.Thread(target=handler, args=(client,), daemon=True).start()


def main():
    ranges = load_ranges(os.environ.get("TWINS_TELEGRAM_RANGES", "/etc/twins/telegram-cidr-ipv4.txt"))
    api_host, api_port = os.environ.get("TWINS_API_RELAY_TARGET", "host.docker.internal:4100").rsplit(":", 1)
    def out(event):
        sys.stdout.write(event + "\n")
        sys.stdout.flush()  # one content-free line per event, delivered at once (also through a pipe)

    def api(client):
        client.settimeout(IDLE_TIMEOUT)
        try:
            upstream = _connected(socket.create_connection((api_host, int(api_port)), timeout=CONNECT_TIMEOUT))
        except OSError:
            client.close()
            out("relay.api_unreachable")
            return
        _relay(client, upstream)

    socks_port, api_port_in = int(os.environ.get("TWINS_PROXY_SOCKS_PORT", "1080")), int(os.environ.get("TWINS_PROXY_API_PORT", "4100"))
    threading.Thread(target=serve, args=(api_port_in, api), daemon=True).start()
    out("egress.ready ranges=%d" % len(ranges))
    serve(socks_port, lambda c: handle_socks(c, ranges, log=out))


if __name__ == "__main__":
    main()
