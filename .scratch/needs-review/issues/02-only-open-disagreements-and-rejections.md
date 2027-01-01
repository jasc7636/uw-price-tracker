# 02 — Only open disagreements and rejected readings need a review

**What to build:** An admin opens "Needs review" and sees only uploads of the current price cycle with readings that disagree with the price or were rejected, and that nobody has edited. Warnings no longer put an upload there, and neither do earlier cycles. See the spec, `.scratch/needs-review/spec.md`, "What needs a review".

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] The filter `needs_review` of the API gives the uploads captured in the current cycle with at least one unedited reading that is in conflict or rejected. `false` gives all others.
- [ ] An upload with one edited and one open disagreement still needs a review. One whose disagreements were all edited does not.
- [ ] Uploads with only warnings, and uploads of earlier cycles with rejected readings, are not in it. After a price reset it is empty.
- [ ] Together with the filter by IDs, it gives only those among them.
- [ ] Statuses, prices, warnings and the counts in the summary of an upload do not change. There is no migration.
- [ ] The fake backend follows the same rule. Its seed has an upload of the current cycle with a disagreement, one with a rejected reading, one with only warnings, and one from an earlier cycle.
- [ ] Tests at the existing seams: the server over HTTP, and the web app against the fake backend. Those of the old meaning are changed.
- [ ] The contract's description with its generated code, and the READMEs of the server and the web app, describe the new meaning.
