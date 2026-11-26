// Design preview helper: answers on the IPv6 loopback ([::1]:<port>) and passes every connection, byte for byte, to the preview on the IPv4 loopback (127.0.0.1:<port>), so
// "localhost" works whichever address a client tries first. Loopback only on both sides; nothing listens on a network interface. It exits when the preview run that started it ends
// (optional second argument: that run's process id), so a stale bridge never holds the port. Usage: node scripts/loopback6.mjs <port> [<owner pid>]
import net from "node:net";
const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port <= 0) { console.error("usage: node scripts/loopback6.mjs <port> [<owner pid>]"); process.exit(2); }
const owner = Number(process.argv[3] ?? 0);
if (owner > 0) setInterval(() => { try { process.kill(owner, 0); } catch { process.exit(0); } }, 2000).unref();
net.createServer((client) => {
  const upstream = net.connect(port, "127.0.0.1"), end = () => { client.destroy(); upstream.destroy(); };
  client.pipe(upstream).pipe(client); client.on("error", end); upstream.on("error", end); client.on("close", end); upstream.on("close", end);
}).on("error", (e) => { console.error(`[loopback6] IPv6 loopback bridge not started (${e.code ?? e.message}); localhost still works over 127.0.0.1`); process.exit(0); })
  .listen(port, "::1", () => console.log(`[loopback6] [::1]:${port} -> 127.0.0.1:${port}`));
