# KoboToolbox surveys (Phase 18a)

How the five KoboToolbox surveys come into the system (BRD §6.15; D-51; technical notes in T-35). The dashboards, the management overview and the leads list come in Phase 18b.

## The five surveys

| Survey | Kobo project ID | City |
|---|---|---|
| Hargeisa Survey | `a6dNL6iU7JyBQxRTHqugHz` | Hargeisa |
| Hargeisa SME Survey | `anYt6mLNwagRRRjmAPv3oR` | Hargeisa |
| Burco Survey | `aFncYDsdEzanZcUC3x2RU5` | Burco |
| Borama Survey | `aT6CT4vs3aKvYW2FxyfY6P` | Borama |
| Berbera Survey | `amoEcjapncRnusM2H6uh7o` | Berbera |

All five are in one Kobo account on **kf.kobotoolbox.org**, so one API key reads them all. Each survey still has its own sync, its own stored submissions and its own errors; if one fails, the others carry on.

## Setting up the key (owner, once per computer or server)

1. Kobo → profile icon → **Account Settings → Security → API Key → Display**, copy it.
2. Add `KOBO_API_TOKEN=<the key>` to `.env.local` (main site) and `.env.training.local` (training site). Never in chat, Git or a document.
3. Restart the site. The Integration page shows **Not set up** while the key is missing.

If the key is regenerated in Kobo, the old one stops working: replace it in both files and restart. The cards then show "Kobo refused the API key" until it is fixed.

## How the sync works

- **Automatic:** every 5 minutes while the site runs (main and training each sync into their own database). After failures the wait grows (10, 20, 40, then 60 minutes) so a broken connection does not hammer Kobo; one success brings it back to 5 minutes. Set `KOBO_AUTO_SYNC=off` to stop the timer.
- **Sync now:** on each card (Super Admin). **Reload all** reads every submission again, for when something looks missing.
- **When hosted:** the host's scheduler can call `GET /api/cron/kobo-sync` with `Authorization: Bearer <CRON_SECRET>`. Kobo's instant push (REST Services) needs a public address, so it waits for hosting (D-43).
- Each run lists every submission's id and version stamp, asks the database which are new or edited, fetches only those and stores them. No duplicates: one row per survey and Kobo id.
- **Edited in Kobo:** the stored answers are replaced; the change log keeps every earlier version.
- **Deleted in Kobo:** kept, marked "deleted in Kobo" and left out of the counts. If it appears again it is restored.
- **Form design:** every form version is kept (the deployed one and any version a submission was made with), so changing a questionnaire never changes how older submissions are read.
- **Nothing lost on failure:** whatever was stored stays; the next run compares again. Two runs of the same survey never overlap; a run that never finished is closed as "stopped" after 15 minutes.
- Survey data never changes customers, sales or payroll.

## Integration page (KoboToolbox surveys in the menu)

Super Admin only (D-51). Each card shows: status (Connected / Syncing / Failing / Not synced yet / Switched off / Not set up), last successful sync, last check, next automatic check, latest submission, submissions stored (plus deleted and test), form versions kept, records with problems, and the buttons **Sync now**, **Fields and history**, **Reload all**, **Switch off / on**.

**Sync history** lists runs that brought something in, were started by a person, failed for the first time or recovered. Quiet automatic checks that found nothing are not listed (the card shows the last check).

**Fields and history** (one survey): the field list of each form version — question, field name in the data, answer type, required, answer choices and a first guess of its kind (location, enumerator, personal details, number, date, choice, text). The owner checks these lists before Phase 18b designs the dashboards.

## Problems and what to do

| Card says | Do this |
|---|---|
| Not set up | Add `KOBO_API_TOKEN` (above) and restart the site. |
| Kobo refused the API key | The key was changed or removed in Kobo: put the new one in both files and restart. |
| Kobo could not find this project | The project was deleted or moved to another account; check the project ID with the owner. |
| Kobo could not be reached / did not answer | Internet or Kobo problem; it retries by itself. Use Sync now when the connection is back. |
| Stopped | The site was closed during a sync; the next check carries on. |

## Permissions

`surveys.read`, `surveys.history`, `surveys.sync`, `surveys.submissions`, `surveys.export`, `surveys.mappings`, `surveys.quality` and the existing `integrations.manage` (switch a survey on or off). Only Super Admin holds them at release; the database refuses everyone else, and only the server can write survey data.
