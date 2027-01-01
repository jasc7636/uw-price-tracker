# 02 — Uploads show their language, or that no known screen was seen

**What to build:** In the list of uploads and on the page of an upload, a member sees a badge with the language it was read in. For now that is always "English". If the worker recognised no screen, the badge says "No known screen" instead, and the page says that the game's language may not be supported. Both work for earlier uploads too. See the spec, `.scratch/ocr-languages/spec.md`, "Rules file", "Result document, database and API", "Web app" and "Fake backend".

**Blocked by:** None — can start immediately

**Status:** done

Rules file and worker:

- [x] The rules file has the list `languages` with one entry, English: code, name and labels, but no names. The form is that of `.scratch/ocr-languages/languages.json`. The schema and all copies are updated.
- [x] The worker takes its labels from there instead of from its code.
- [x] The result document has the required, nullable field `language`: `en` when a screen was recognised in any frame, otherwise null. The command-line tool prints it.

Server:

- [x] A migration adds the language to observations. Finished uploads with a recognised screen get English, all others none.
- [x] Completing a job stores the language. A document without the field is refused under the current schema, and stored without a language under the earlier one, so that going back stays possible.
- [x] The API has `language` in the summary and in the details of an observation: nullable, from a closed list. The contract check fails when that list differs from the rules file's languages.

Web app:

- [x] A finished upload with a language has a neutral badge with the language's English name from the rules file, in the lists and on its page. There is none while it is waiting, being processed or failed.
- [x] A finished upload in which only the unknown screen was seen has the neutral badge "No known screen" in the same place.
- [x] The page of such an upload says "No market or Products Info screen was recognised. The game's language may not be supported." An upload with a known screen but without readings keeps the present text.
- [x] The fake backend has English uploads and one without a known screen. Its results are generated anew.

Checks:

- [x] Tests at the existing seams: worker, server over HTTP (also for uploads from before the migration), web app.
- [x] The Compose smoke test checks the language of its upload.
- [x] The values read from the tracked images and the real recording don't change.
- [x] The READMEs of worker, server and frontend, and the descriptions in the contract and the schemas, are updated.

## Comments

- **The result document doesn't list the languages.** Its `language` is any text that isn't empty, or null. The closed list is in the API contract, and the contract check in CI compares it with the rules file. So a new language needs no change of the result document's schema.
- **Going back:** the migration keeps the column optional. The schema in the database decides whether a document without a language is accepted, as for the places of a reading. Uploads that an earlier version reads have no language, also after the next update, because the migration runs only once.
- **A recording without a still moment** has no screens at all, so it has no badge and keeps the text "No readings were found in this file."
- **An own rules file** (`RULES_FILE`) now needs `languages`, or server and worker don't start.
- **The CSV of the uploads** has no column for the language, as the ticket asks for it in the summary and the details only.
- **The fake backend's upload without a known screen** is `sell_goods.jpg`, a frame of the tracked recording with the dialog for selling a good. None of the tracked images has an unknown screen. It is the newest upload, so that the others keep their places in the tests.
- **The values stay the same:** the documents and pictures of all tracked images and of the real recording were compared with those of the version before. Only `language` was added.
- **Checked with a database this time:** the tests of the job loop and the Compose smoke test (its default variant, with a recording) ran on the development machine, and not only in CI.
