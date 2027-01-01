# 04 — A reading can be confirmed

**What to build:** A member whose reading "Disagrees with the price" but is right presses "Confirm values" while editing, and saves. Their price then wins at once, and the reading no longer needs a review. The upload with the other value now does. See the spec, `.scratch/needs-review/spec.md`, "Confirming".

**Blocked by:** 02 — Only open disagreements and rejected readings need a review

**Status:** ready-for-agent

- [ ] The button "Confirm values" is next to the one for deleting, while an upload is edited. It is only there for readings that are in conflict and have not been edited, not for rejected ones.
- [ ] A confirmation is part of the draft: it counts as one change, can be undone, and is sent with "Save".
- [ ] If a value of the same reading is changed as well, it is an ordinary correction.
- [ ] It is sent as an update with the values that the reading already has. The server marks the reading as edited, with its editor and the time, although no value changes. The contract gets no new form.
- [ ] The confirmed price wins against a surer one of the OCR, and the other reading is then in conflict. An admin's confirmation wins against an uploader's.
- [ ] The badge of edited readings says "Checked by uploader" or "Checked by admin" instead of "Corrected by …". Readings added by hand keep their text.
- [ ] The fake backend accepts such an update.
- [ ] Tests at the existing seams: the server over HTTP, and the web app against the fake backend.
- [ ] The READMEs of the server and the web app describe it.
