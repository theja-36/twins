# TWINS on the existing Hostinger VPS: audit and plan

*2 Dec 2026. Owner decision D: use the EXISTING Hostinger VPS; no new VPS purchase. Status: **read-only audit partly blocked** because SSH access is refused (section 2). Nothing on the VPS was changed.*

## 1. What is verified (Hostinger API, read-only, and an outside port check)

| Item | Value | Source |
|---|---|---|
| VM | id 1789481, `srv1789481.hstgr.cloud`, plan **KVM 4**, state running, created 28 Jun 2026 | API `vps_virtual-machines_list` |
| CPU / RAM / disk / bandwidth | **4 vCPU, 16 GB RAM, 200 GB disk**, 16 TB | API |
| Location | data centre 18 = **Manchester, UK** (not India) | API `vps_data-centers_list` |
| OS | Ubuntu 24.04 LTS (template); SSH banner OpenSSH 9.6p1 Ubuntu-3ubuntu13.20 | API, banner |
| Uptime | ~46 days (3,977,417 s on 2 Dec) | API metrics |
| CPU, last 7 days | median 28%, max 77% (about 1.1 of 4 cores busy at median) | API metrics, 382 samples |
| RAM, last 7 days | median 7.4 GB, **peak 10.6 GB** of 16 GB; 4.1 GB now | API metrics |
| Disk used, last 7 days | median 114 GB, peak 131.5 GB of 200 GB; **73 GB now** | API metrics |
| Hostinger backups | weekly, automatic, on Hostinger's backup node in Düsseldorf; latest 26 Nov (124 MB) and 19 Nov; 25 backup/snapshot actions since Sep | API `vps_backups_list`, `vps_actions_list` |
| Hostinger firewall | **none attached** (0 firewall groups) | API `vps_firewall_list` |
| Ports open from the internet | **22** (SSH), **80** (redirects to 443), **443** (TLS, Let's Encrypt cert for the hostname, valid to 1 Mar 2027), **8080** (accepts TCP, no HTTP answer: unidentified) | `nc` / `curl` from the Mac |
| What 443 serves | a Next.js app titled "Sign in · Theja's Kingdom" at `/login` | `curl` |
| Ports checked and closed | 3000, 3001, 5432, 5433, 6379, 8000 (Coolify default), 8443, 8888, 9000, 9090, 11434 (Ollama), 6001, 6002, 5678 | `nc` |
| Docker Manager (Hostinger) | not supported on this OS install, so the API cannot list containers | API error VPS:2044 |

## 2. Blocker: SSH access

- `ssh hostinger-vps` (root, key `~/.ssh/hostinger-vps`) and `hostinger-agentops` (agentops, same key): **Permission denied (publickey)**.
- Hostinger lists ONE root key on the VM, named `claude-code-hostinger`; it matches `~/.ssh/id_ed25519` on this Mac. Trying that key explicitly as root is ALSO refused. So the server's own `authorized_keys` or `sshd` settings (e.g. `PermitRootLogin no`) no longer match the panel; I cannot tell which without access.
- I did not change keys, sshd, or the firewall (owner rule: present SSH changes first).

**What I need from you (one of):**
1. Tell me which account and key to use (for example the `agentops` user, if its `~/.ssh/authorized_keys` should contain one of the two public keys on this Mac; fingerprints: `SHA256:+jdGWhMBTefHv5027IjUf+tVER8ySgaE3kYwK1tXDQE` (hostinger-vps) and `SHA256:8+EP6f8RNg+r3SdNtT5NGe4xWLpYnVEDiEomtil/3fg` (id_ed25519)), or
2. approve that I attach the existing `claude-code-hostinger` key to a dedicated non-root deploy user through hPanel's browser terminal steps that you run (I will give the exact commands), or
3. run the read-only audit script I prepare in hPanel's browser terminal and paste the output.

### 2a. Diagnosis (3 Dec 2026, read-only, nothing changed on the VPS or the Mac)

- **The server is fine and accepts the registered key.** `ssh -v` with `~/.ssh/id_ed25519` (fingerprint `SHA256:8+EP6f8…`, comment `claude-code-hostinger`) as root shows `Server accepts key`. Root key login is allowed; methods offered are `publickey,password`.
- **The refusal is on the Mac side:**
  - `~/.ssh/id_ed25519` is **passphrase-protected**, and the SSH agent holds no identities, so a non-interactive login cannot unlock it.
  - The `hostinger-vps` and `hostinger-agentops` aliases in `~/.ssh/config` point at a different key (`~/.ssh/hostinger-vps`, no passphrase), which is **not** authorised on the server.
- **The host key is unchanged:** the server's ED25519, RSA and ECDSA fingerprints match `~/.ssh/known_hosts`. No sign of a rebuilt or impersonated server.

**Fix (yours, about 1 minute, no server change).** In your own Terminal, load the key once into the macOS agent (it asks for the key's passphrase; the passphrase never comes to me):
```bash
ssh-add --apple-use-keychain ~/.ssh/id_ed25519
```
Then tell me "key loaded". With your approval I would also correct the two aliases in `~/.ssh/config` to use `~/.ssh/id_ed25519` (a local file; not done). Planned later on the server, for your approval: a non-root `twins-deploy` user with this key, then root login off.

Until then, these are **unknown**: running containers and their owners (Coolify? Traefik?), existing PostgreSQL/Redis, Docker networks/volumes, the OS firewall (ufw/iptables), what 8080 is, disk usage by directory, scheduled jobs, existing backups inside the VPS, monitoring.

## 3. Capacity assessment (from the API metrics)

| Resource | Existing peak | TWINS need (measured on the Mac, Linux estimate) | Headroom after TWINS |
|---|---|---|---|
| RAM | 10.6 GB of 16 GB | PostgreSQL ~0.3-0.5 GB, Redis ≤0.5 GB (capped at 512 MB), API/worker/scheduler/web 4 × 0.15-0.3 GB, Telegram capture + egress ~0.1 GB, approval bot ~0.1 GB: **about 1.5-2.5 GB** | **about 3-4 GB at the existing peak**: acceptable only with per-container memory limits; the Next.js build (~2-3 GB) should NOT run on the VPS at peak hours (build images on the Mac or in CI) |
| CPU | median 28%, peak 77% | light (event-driven; scheduler every minute) | acceptable; peaks shared with the existing apps |
| Disk | peak 131.5 GB of 200 GB | database 40 MB today; images ~3-5 GB; logs capped; local backup staging ~1 GB | ~60 GB free at the existing peak: acceptable, with the disk guard on |

Verdict: the VPS can host TWINS **if** every TWINS container has memory/CPU limits and images are built off-box. The 131.5 GB disk peak and 10.6 GB RAM peak must be explained by the SSH audit first (what other workloads spike).

## 4. TWINS architecture on this VPS (to be confirmed by the SSH audit)

- One isolated Docker Compose project `twins` from `infrastructure/production/` (exists in the repository; validated only with `docker compose config -q`): web (Next.js standalone + BFF), api, worker, scheduler, approval-bot, telegram-capture + egress proxy, **dedicated** PostgreSQL 16 and Redis 7 containers on a private `twins` network with named volumes. Reusing another app's PostgreSQL/Redis is NOT planned unless the audit shows a compatible, isolated, backed-up instance (TWINS needs PG 16, six least-privilege roles, RLS, superuser-free runtime roles).
- Ingress: if the existing app already owns 80/443 through a reverse proxy (likely, given the Let's Encrypt cert), TWINS joins THAT proxy with a new host rule instead of running a second Caddy on 443. The repository's Caddy service is then not used. This needs the audit and your approval (it touches shared ingress).
- No database, Redis, API or admin port published to the internet; only the proxy.
- Secrets: files under `/opt/twins/secrets` (0400, root-owned) mounted as Docker secrets; the vault key ring copied from the Mac Keychain over SSH, never through git or chat.
- Hostname: a sub-domain you choose (DNS change needs your approval) or the VPS hostname path; Kite's sign-in callback is loopback-only by design, so the daily Kite sign-in needs an SSH tunnel or a hosted callback (decision before cut-over).

## 5. Backup and recovery plan

- **Hostinger weekly backups exist** (Düsseldorf node). They are VPS-level, not database-consistent, not encrypted by us, weekly only: helpful as a last resort, NOT sufficient for TWINS.
- TWINS: nightly `pg_dump` (custom format) inside the compose → encrypted with the repository's `packages/backup` envelope → uploaded off-host. **There is no approved off-host destination yet.** Options: Cloudflare R2 (≈$0 at this size, 10 GB free; needs an account/bucket you create) or Backblaze B2. Free tiers have no charge but still need your approval to create.
- Retention proposal (needs your approval): 14 daily, 8 weekly, 6 monthly.
- Verification: weekly automated restore into a throwaway container + `verify-db` + row counts; alert on failure.
- Vault key ring: a second, encrypted copy outside the Mac and outside the VPS.

## 6. Security gaps seen from outside

| Finding | Risk | Proposed change (needs approval) |
|---|---|---|
| No Hostinger firewall group attached | every listening port is reachable unless the OS firewall blocks it (unknown) | attach a Hostinger firewall: allow 22 (ideally your IP only), 80, 443; deny the rest |
| Port 8080 open, unidentified | an admin UI or proxy dashboard could be exposed | identify via SSH; close if not needed |
| SSH open to the world, root key listed | brute-force surface; root login | key-only, non-root deploy user, root login off, fail2ban (after confirming access works, to avoid lock-out) |
| Server located in the UK | data residency for Indian users unknown | legal question; Hostinger has Mumbai, but moving needs a new VM (not approved) |

## 7. Next actions needing you

1. **SSH access** (section 2): choose option 1, 2 or 3.
2. Approve creating an off-host backup destination (R2 or B2 free tier) and its key.
3. Choose the TWINS host name (sub-domain) when ready; DNS change on approval.
4. Approve the firewall changes in section 6 after the SSH audit confirms nothing breaks.

## 8. SSH read-only inventory (3 Dec 2026, 02:07 UTC; nothing changed)

| Area | Finding |
|---|---|
| OS / kernel | Ubuntu 24.04.5 LTS, 6.8.0-147; 4 vCPU; 15 GiB RAM (12 GiB available); 8 GiB swap (327 MB used) |
| Disk / inodes | `/` 193 G, 71 G used, **123 G free**; inodes 7% |
| Docker | Engine 29.9.1, Compose v5.6.0, overlayfs; 6 containers all running; 49 images 25.2 GB (8.7 GB reclaimable); **build cache 26.2 GB (21 GB reclaimable)**: not pruned (owner rule) |
| Coolify / Traefik | **not installed** (ufw comments say "traefik", but Caddy owns 80/443) |
| Project | one compose project `hermes-os` in `/opt/hermes-os` (another agent's work: `hos-claude-runner` timer runs Claude on the VPS; root sessions active) |
| Containers (limits) | hos-caddy (caddy:2-alpine, host network, 256 MB); hos-postgres (postgres:17-alpine, 2 GB, network hermes-os_core, not published); hos-n8n (2 GB, 127.0.0.1:5678); hermes (6 GB, 127.0.0.1:8642/9119); hos-ollama (5 GB); arcatic-web (1 GB, 127.0.0.1:3000). Limits sum ~16.3 GB > RAM: an over-commit already, TWINS adds limits on top |
| Proxy / TLS | Caddy, one site `srv1789481.hstgr.cloud` → 127.0.0.1:3000; certificates managed by Caddy (`/opt/hermes-os/data/caddy`); certbot timer exists but no `/etc/letsencrypt/live` |
| PostgreSQL | one instance, 17-alpine, data `/opt/hermes-os/data/postgres` (bind mount); credentials in its env (not read) |
| Redis | **none** |
| Ports | public: 22, 80, 443 (tcp+udp). Loopback: 3000, 5678, 8642, 9119, 65529 (monarx). 8080 is no longer listening |
| Firewall | ufw active, default deny incoming; allow 22/80/443; fail2ban active; `PermitRootLogin yes`, password auth disabled by cloud-image drop-in (50-cloud-init sets yes, 60-cloudimg sets no; first match wins: verify) |
| Backups | hermes-os: `hos-backup.timer` + `hos-restore-drill.timer`, 2.1 GB in `/opt/backups/hermes-os` (same disk; their off-site NOT configured); Hostinger weekly VPS backups |
| Monitoring | `hos-monitor.timer`, `hos-security-scan.timer`, monarx agent, sysstat |
| DNS (`theja.tech`, Hostinger) | `@`/`www` → Hostinger CDN; `openclaw`, `portainer`, `n8n`, `store` A → 168.231.114.40 (Caddy serves none of them: stale). No `twins` record |

### Conflicts and risks
- Ports: TWINS web 127.0.0.1:3180 is free; no other TWINS port is published. Names: every TWINS resource is prefixed `twins`; no collision.
- Memory: existing limits already exceed RAM; real use is 3.5 GiB. TWINS limits ~2.5 GB. Acceptable, but Ollama/Hermes peaks (10.6 GB seen) leave ~3 GB.
- Another autonomous agent (hos-claude-runner) edits `/opt/hermes-os`: TWINS must live in `/opt/twins` and never edit hermes files except the ONE approved Caddy site block.
- Reusing hos-postgres means TWINS data sits in hermes's data directory and in hermes's backups (same disk, not encrypted by TWINS) and shares its 2 GB limit.
