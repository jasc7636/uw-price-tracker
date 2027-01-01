# 02 — Uploads show their language, or that no known screen was seen

**What to build:** In the list of uploads and on the page of an upload, a member sees a badge with the language it was read in. For now that is always "English". If the worker recognised no screen, the badge says "No known screen" instead, and the page says that the game's language may not be supported. Both work for earlier uploads too. See the spec, `.scratch/ocr-languages/spec.md`, "Rules file", "Result document, database and API", "Web app" and "Fake backend".

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

Rules file and worker:

- [ ] The rules file has the list `languages` with one entry, English: code, name and labels, but no names. The form is that of `.scratch/ocr-languages/languages.json`. The schema and all copies are updated.
- [ ] The worker takes its labels from there instead of from its code.
- [ ] The result document has the required, nullable field `language`: `en` when a screen was recognised in any frame, otherwise null. The command-line tool prints it.

Server:

- [ ] A migration adds the language to observations. Finished uploads with a recognised screen get English, all others none.
- [ ] Completing a job stores the language. A document without the field is refused under the current schema, and stored without a language under the earlier one, so that going back stays possible.
- [ ] The API has `language` in the summary and in the details of an observation: nullable, from a closed list. The contract check fails when that list differs from the rules file's languages.

Web app:

- [ ] A finished upload with a language has a neutral badge with the language's English name from the rules file, in the lists and on its page. There is none while it is waiting, being processed or failed.
- [ ] A finished upload in which only the unknown screen was seen has the neutral badge "No known screen" in the same place.
- [ ] The page of such an upload says "No market or Products Info screen was recognised. The game's language may not be supported." An upload with a known screen but without readings keeps the present text.
- [ ] The fake backend has English uploads and one without a known screen. Its results are generated anew.

Checks:

- [ ] Tests at the existing seams: worker, server over HTTP (also for uploads from before the migration), web app.
- [ ] The Compose smoke test checks the language of its upload.
- [ ] The values read from the tracked images and the real recording don't change.
- [ ] The READMEs of worker, server and frontend, and the descriptions in the contract and the schemas, are updated.
