# Off-host encrypted backup: provider choice and owner setup

*3 Dec 2026. Gate 10 of the deployment gate report. Nothing has been purchased or created. Prices are from the official pages read on 3 Dec 2026: https://developers.cloudflare.com/r2/pricing/ (page metadata 30 Oct 2026), https://www.backblaze.com/cloud-storage/pricing, https://developers.cloudflare.com/r2/buckets/bucket-locks/ (28 Oct 2026). Design: `OFF_HOST_BACKUP_AND_RECOVERY.md`.*

## 1. What TWINS will store

| Item | Size |
|---|---|
| One encrypted backup (database dump + manifest, age-encrypted) | about 3 MB today (dump 2.6 MB) |
| Retention (design default; your approval) | 7 daily + 4 weekly + 6 monthly = about 17 objects + manifests |
| Total | **about 50-100 MB**, growing slowly |
| Requests per month | about 30 uploads + 30 re-download checks + weekly verify + monthly drill: **a few hundred** |

## 2. Comparison

| | **Cloudflare R2** | **Backblaze B2** |
|---|---|---|
| Storage | $0.015 per GB-month (Standard) | from $6.95 per TB-month (≈ $0.007 per GB) |
| Free storage | 10 GB-month per month (Standard only) | first 10 GB always free |
| Write / list requests | Class A $4.50 per million; 1 million free per month | Class A, B, C free (pay-as-you-go) |
| Read requests | Class B $0.36 per million; 10 million free per month | free (Class D: $0.004 per 10,000 after 2,500 free a day) |
| Download (egress) | free, every storage class | free up to 3× average stored per month, then $0.01/GB |
| Minimum storage duration | Standard: none (Infrequent Access: 30 days) | none |
| Immutability | **Bucket Locks**: prefix rules, objects cannot be deleted or overwritten for a period, even with a valid key | Object Lock exists (not on the pricing page; not verified here) |
| Already in TWINS | **yes**: the account and a private bucket `twins-backups` were used on 29 Oct 2026 by `scripts/ops/offhost-backup.ts` (synthetic data); real-provider upload, re-download and checksum proven | code works with any S3 endpoint; never exercised against B2 |
| **Expected cost for TWINS** | **$0.00 / month** (far below every free allowance) | **$0.00 / month** |

Neither page says whether a payment method must be on file to enable the service. Cloudflare's dashboard may ask for one to activate R2 even inside the free tier. Since R2 is already active on your account, this should not come up.

## 3. Recommendation: Cloudflare R2

- Your account and the private bucket already exist, and the TWINS code path was proven against it on 29 Oct.
- Egress is free, which suits the weekly verification and the monthly restore drill.
- Bucket Locks give deletion protection by prefix.
- Cost at this size: $0. B2 would also be $0, but would add an untested provider and a new account.

## 4. Exact steps for you (about 15 minutes)

**Never paste a secret into this chat, a file in the repository, or a commit.** The two secrets go only into the macOS Keychain, through Terminal prompts that do not echo.

### Step 1: bucket
1. Cloudflare dashboard → R2 → open the bucket `twins-backups`. Create a new private bucket only if you prefer to keep live data apart from the October drill data (e.g. `twins-backups-live`).
2. Settings: no public access (`r2.dev` disabled), no custom domain, no CORS.
3. **Bucket Lock** rules (Settings → Bucket lock rules):
   - prefix `daily/` = 8 days;
   - prefix `weekly/` = 29 days;
   - prefix `monthly/` = 190 days.
4. **Lifecycle** rules (delete after):
   - `daily/` 14 days;
   - `weekly/` 40 days;
   - `monthly/` 200 days.

### Step 2: API token (write)
1. R2 → **Manage R2 API Tokens** → Create API token.
2. Permission: **Object Read & Write**. Scope: **only this bucket**. TTL: your choice.
3. The page shows an **Access Key ID**, a **Secret Access Key** and the **S3 endpoint** (`https://<account-id>.r2.cloudflarestorage.com`). Leave the page open for Step 4.

### Step 3: encryption key pair (age), on this Mac
In your own Terminal:
```bash
mkdir -p ~/twins-backup-keys && chmod 700 ~/twins-backup-keys
```
```bash
age-keygen -o ~/twins-backup-keys/twins-backup-age-identity.txt && chmod 400 ~/twins-backup-keys/twins-backup-age-identity.txt
```
It prints `Public key: age1…`. The **public** key is not secret; you may tell me it.

Then store the private identity file in **two** places, neither in git nor in a chat:
- your password manager (attach the file);
- an offline copy, e.g. an encrypted USB drive.

Keep the file at that path for now: the restore drill reads it there. Afterwards you may delete it from the Mac; I will ask for it again only when a drill is run.

### Step 4: the two secrets into the Keychain
Each command prompts "password data for new item"; paste the value there. Nothing is echoed.
```bash
security add-generic-password -U -s twins-local -a offhost-s3-access-key-id -w
```
```bash
security add-generic-password -U -s twins-local -a offhost-s3-secret-access-key -w
```

### Step 5: tell me the non-secret settings
Reply in chat with:
- the **S3 endpoint**: it contains your Cloudflare account id, which is an identifier, not a secret;
- the **bucket name**;
- the **age public key** (`age1…`).

I will then:
- write `~/.twins-local/local/offhost.env` (mode 0600; non-secret settings only);
- run the first encrypted off-host backup;
- re-download it and check its checksum;
- restore it into an isolated throwaway database with every database check;
- update the gate report with the evidence.

### Step 6: vault key ring escrow (separate from the backup key)
The database's stored credentials (11) can only be opened with the TWINS vault key ring, which today exists only in this Mac's Keychain. Copy it into your password manager in your own Terminal:
```bash
security find-generic-password -s twins-local -a vault-key-ids -w
```
For each id it prints (today one, `k20261116`):
```bash
security find-generic-password -s twins-local -a vault-key.k20261116 -w
```
Store both values in your password manager entry "TWINS vault key ring". Do not paste them anywhere else. Tell me only "vault key escrowed".

## 5. What is checked once you are done

| Check | How | Pass condition |
|---|---|---|
| Credentials present | Keychain item names only | both items exist (values never read into logs) |
| Encrypted upload | `offhost-backup` | object starts with the age header; contains no plaintext canary |
| Integrity | re-download + SHA-256 of the ciphertext vs manifest | match |
| Restore | download, decrypt with the identity file, restore into a throwaway PostgreSQL 16, `verify-db`, row counts, vault check | all database checks PASS; no table missing; 11/11 credentials open |
| Gate report | update with object name, sizes, checksums, timings | evidence recorded |
