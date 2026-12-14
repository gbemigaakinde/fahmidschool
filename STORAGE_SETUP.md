# Backblaze storage: setup

All Backblaze access happens inside the Cloudflare Worker (`worker/storage.js`). The browser never sees a
Backblaze address or key, and the bucket has no public access, so **no Backblaze CORS settings are needed**.

## 1. Backblaze (one time)
1. Sign up at backblaze.com, choose **B2 Cloud Storage**, verify your email, and enable 2-factor sign-in.
2. **Buckets > Create a Bucket**. Name it (e.g. `fahmid-school-storage`, must be globally unique).
   **Files in Bucket are: Private.** Default Encryption: Enable. Object Lock: Disable. Create.
3. Open the bucket and note the **Endpoint** shown (e.g. `s3.us-east-005.backblazeb2.com`).
   The region is the middle part: `us-east-005`.
4. **Application Keys > Add a New Application Key**:
   Name `fahmid-worker`, Allow access to **only your bucket**, Type of access **Read and Write**,
   leave file-name prefix, duration, and "List all bucket names" blank/unticked. Create.
5. **Copy the keyID and applicationKey now** (the applicationKey is shown only once).
6. Optional: Account > Caps & Alerts: set a daily storage/download cap so a surprise can never bill you.
   (10 GB is free; no card is needed until you exceed it.)

## 2. Cloudflare Worker secrets
Cloudflare dashboard > Workers > `fahmidschool` > Settings > Variables and Secrets. Add 5 entries, type **Secret**:

| Name | Value |
|---|---|
| `B2_KEY_ID` | keyID from step 4 |
| `B2_APP_KEY` | applicationKey from step 4 |
| `B2_BUCKET` | bucket name |
| `B2_ENDPOINT` | `https://s3.us-east-005.backblazeb2.com` (yours) |
| `B2_REGION` | `us-east-005` (yours) |

Then push this update to GitHub (the Worker redeploys itself). Check: `https://api.fahmidschool.com.ng/health`.

## 3. Firestore rules (add; clients must never touch these)
```
match /admin_documents/{id}       { allow read, write: if false; }
match /report_archive_index/{id}  { allow read, write: if false; }
match /storage_orphans/{id}       { allow read, write: if false; }
```
The Worker uses the service account and bypasses rules.

## 4. Using it (Admin portal > System & Security)
* **School Documents**: upload (PDF, Word, Excel, PowerPoint, images, zip, txt, csv; 50 MB each), search, view, download, edit, delete.
* **Report Archive**: sessions at least 10 years old are listed. "Move to archive" copies each pupil to
  `archive/reports/<session>/<pupilId>.json`, reads it back and verifies a SHA-256 checksum, then removes the
  Firestore `results` and `report_snapshots` for that pupil in one atomic step. Resumable and safe to stop.
  Never-locked old terms are locked first (a full report card, with class position, is what gets saved).
* Pupil dashboard, print page, admin "View report" and the public result checker keep working for archived sessions.
* Restore puts a pupil's session back into Firestore. "Download JSON" exports the raw record.

## Notes
* `report_signatures` stay in Firestore (shared by many reports; tiny), so archived cards keep their signatures.
* The admin **View Results** screen reads live data only; use **Report Archive** for sessions over 10 years.
* Batches are 5 pupils per request (Cloudflare Free allows 50 outside calls per request).
  On a paid Workers plan you can raise `ARCHIVE_BATCH_MAX` in `worker/storage.js`.
* Old unlocked terms need class positions from the server (about 60 per minute), so a big session can take a while.
