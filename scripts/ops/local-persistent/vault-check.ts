/**
 * Offline vault check: opens every stored integration credential of ONE database with the key ring supplied in the environment (from the Keychain, by
 * twins-local.sh) and reports COUNTS only. It never prints, logs or returns a secret, a key or a ciphertext, and it writes nothing to the database.
 * AES-256-GCM authenticates what it opens (and the row's user, connection, version and provider), so "opened" means the right key and an intact row.
 */
import pg from "pg";
import { enforceLiveTradingGuard } from "../../../packages/config/src/index";

enforceLiveTradingGuard("local-vault-check"); // like every TWINS process: refuses to run in a live-trading configuration
import { EnvelopeCipher, loadKeyRing, secretAad, SecretStoreError } from "../../../apps/api/src/integrations/secretCipher";

async function main(): Promise<void> {
  const url = process.env["V_OWNER"]; if (!url) throw new Error("start this through twins-local.sh vault-check");
  const ring = loadKeyRing(process.env); if (!ring) throw new Error("no key ring in the environment");
  const cipher = new EnvelopeCipher(ring), client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query("select c.user_id, c.instance_id, c.version, c.envelope, c.key_id, c.status, i.provider_id from integration_credentials c join integration_instances i on i.id = c.instance_id order by c.created_at");
    const byKey: Record<string, { opened: number; failed: Record<string, number> }> = {};
    let opened = 0;
    for (const r of rows as { user_id: string; instance_id: string; version: number; envelope: string; key_id: string; provider_id: string }[]) {
      const k = (byKey[r.key_id] ??= { opened: 0, failed: {} });
      try { cipher.open(r.envelope, secretAad({ userId: r.user_id, instanceId: r.instance_id, version: r.version, providerId: r.provider_id })); k.opened++; opened++; }
      catch (e) { const code = e instanceof SecretStoreError ? e.code : "ERROR"; k.failed[code] = (k.failed[code] ?? 0) + 1; }
    }
    console.log(`database ${process.argv[2] ?? ""}: ${rows.length} credential version(s), ${opened} opened, ${rows.length - opened} not opened; key ring holds ${[...ring.keys.keys()].join(", ")} (active ${ring.activeId})`);
    for (const [id, v] of Object.entries(byKey)) console.log(`  sealed under ${id}: ${v.opened} opened${Object.entries(v.failed).map(([c, n]) => `, ${n} failed with ${c}`).join("")}`);
    process.exitCode = opened === rows.length ? 0 : 3;
  } finally { await client.end(); }
}
main().catch((e: unknown) => { console.error(`vault check failed: ${e instanceof Error ? e.message.replace(/postgres(ql)?:\/\/\S+/g, "[url]") : "error"}`); process.exit(1); });
