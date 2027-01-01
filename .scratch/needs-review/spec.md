# Spec: "Needs review" shows only what needs work

Status: ready-for-agent

## Problem Statement

The tab "Needs review" on the uploads page is full of uploads that need nothing. Every reading with a warning puts its upload there, although most of them are right. Uploads from earlier price cycles stay there for good, although their prices no longer count. So nobody looks at the tab any more, and the uploads that do need work are overlooked.

Members who aren't admins don't see the tab at all, although they can correct their own uploads. And nothing tells anybody that there is something to do.

There is also a dead end. When two uploads disagree, the price that the OCR was surer of wins, even if it is the misread one. The member whose value is right is told "Disagrees with the price", but can only save a reading after changing it. They can't say that theirs is right.

Two smaller things: the search for routes in "Current stock" mode stops after one second and then misses longer routes. And the page for routes is called "Analyzer", which doesn't say what it is for.

## Solution

- **"Needs review" has only uploads of the current price cycle** with readings that disagree with the price or were rejected, and that nobody has edited yet. Warnings don't count.
- **Members see it too,** for their own uploads. Admins see all of them.
- **The tab is only there when there is something to review,** with the number of uploads in a red circle.
- **A button "Confirm values"** says that a reading is right as it is.
- **The search for routes** may take 1.5 seconds.
- **"Analyzer" is called "Routes".**

## User Stories

### What needs a review

1. As an admin, I want only disagreements and rejected readings under "Needs review", so that every entry is worth opening.
2. As an admin, I want readings that only have a warning left out, so that the list isn't inflated.
3. As an admin, I want uploads from earlier cycles left out, so that I don't work on prices that no longer count.
4. As an admin, I want the list to empty itself at a price reset, so that I start each cycle afresh.
5. As an admin, I want readings that somebody has edited left out, so that nothing is checked twice.
6. As an admin, I want an upload to stay until all its open readings are dealt with, so that none is forgotten.
7. As an alliance member, I want to see warnings on the page of an upload as before, so that I can still judge a reading.

### Who sees what

8. As a member, I want to see which of my own uploads need a review, so that I can correct them myself.
9. As a member, I want only uploads there that I can edit, so that I'm not shown something I can't do anything about.
10. As an admin, I want the uploads of all members there, so that I can correct what they don't.
11. As a member with uploads in several alliances, I want only those of the open alliance, so that the number fits what I see.

### The tab and its number

12. As a member, I want the tab to be there only when there is something to review, so that it means something when it is.
13. As a member, I want the number of uploads in a red circle on the tab, so that I notice it while I look at another list.
14. As a member, I want the number to match the rows in the list, so that I understand it.
15. As a member, I want the number to change after I saved a correction, so that I see that I'm getting somewhere.
16. As a member, I want the number to change when an upload of mine has been read, so that I learn of problems at once.
17. As a member who settles the last entry, I want the open list to stay and say that nothing needs a review, so that the page doesn't jump.
18. As a member using a screen reader, I want to hear "3 uploads need review" and not just a number, so that I know what it means.
19. As a member who can't tell red apart, I want the number itself to be readable, so that the colour isn't needed.
20. As a member on a phone, I want the tabs to fit with the number, so that I can still use them.
21. As an admin of a large alliance, I want "99+" for more than 99, so that the tab stays small.
22. As a member, I want links to the tab to work, also when there is nothing in it, so that they don't lead nowhere.

### Confirming

23. As a member whose reading is right, I want to confirm it without changing it, so that it leaves the list.
24. As a member, I want the button next to the one for deleting, so that I find it where I edit.
25. As a member, I want a confirmation to take effect when I save, like every other change, so that I can still take it back.
26. As an alliance member, I want a confirmed price to win against prices that only the OCR has read, so that the price table is right at once.
27. As a member whose reading is the wrong one, I want it listed once somebody confirmed another price, so that I can correct it.
28. As an admin, I want my confirmation to win against that of an uploader, as with corrections, so that I can settle a dispute.
29. As a member, I want the button only on readings that disagree, so that I don't confirm what needs no confirmation.
30. As a member, I want rejected readings corrected or deleted as before, so that nothing incomplete is confirmed.

### Routes

31. As an alliance member, I want the search for routes in "Current stock" mode to take a little longer, so that it finds longer routes.
32. As an alliance member, I want to be told as before when a search was cut short, so that I know the routes may be shorter.
33. As an alliance member, I want the page called "Routes", so that I know what it is for.
34. As an alliance member, I want my old links to the page to work, so that nothing breaks.

## Implementation Decisions

### What needs a review

- **An upload needs a review** if it was captured in the current cycle and has at least one reading that is in conflict or rejected and that nobody has edited.
- **The API's filter `needs_review`** gets this meaning. Its form stays. `false` gives all other uploads.
- It is decided per reading, not per upload: an upload with one edited and one open disagreement still needs a review.
- **Statuses, prices and warnings don't change,** and neither do the counts in an upload's summary. An edited reading can still disagree with the price and then shows its badge, but doesn't ask for a review.
- **No migration.** Statuses are calculated when they are read, as today.

### Who sees what

- **Admins** ask for all uploads that need a review.
- **Members** ask for those among the uploads that this device has an edit token for, in the open alliance. The filter by IDs exists. If there are more IDs than one request may have, they are asked for in several.
- Nothing changes about who may read or edit an upload. Members still see all uploads under "All uploads".

### The tab

- **The tab "Needs review"** is the last one. It is there when at least one upload needs a review, for members too.
- **The number** counts uploads and not readings. It is in a red circle, and "99+" above 99. At zero there is neither a number nor a tab.
- **It is only on this tab,** not in the main navigation.
- **For screen readers** the tab is named with the number in words.
- **It is fetched** when the uploads page is opened, after changes to an upload were saved or an upload was deleted, when an upload of this device is finished, and when the price cycle ends while the page is open.
- **When the last entry is gone while the tab is open,** the tab stays without a number, and its list says "Nothing needs a review." It disappears when another tab is opened.
- **An address with this tab** opens it, for members as well. With nothing to review, it shows the same text.
- **If the number can't be fetched,** there is no error message, and what was there before stays. The other lists work.

### Confirming

- **"Confirm values"** is a button next to the one for deleting, while an upload is edited. It is there for readings that are in conflict and haven't been edited.
- **It is part of the draft,** as deleting is: it counts as one change, can be undone, and is sent with "Save".
- **If a value of that reading is changed as well,** it is an ordinary correction.
- **It is sent as an update with the values the reading already has.** The contract's form for updates is enough. The server notes who edited the reading and when, also when no value changes. If it doesn't do that today, it is changed to.
- **A confirmation never overwrites somebody's correction** (decided after the tickets were built). The update says `if_unedited`, a new optional field of the contract. The server checks it while it holds the lock on the upload, and refuses the whole change with `409` if somebody has edited the reading. Ordinary corrections still overwrite the fields they change.
- **The existing price rules do the rest:** an edited reading wins against those of the OCR, one of an admin against one of an uploader, and a later one against an earlier one.
- **The badge "Corrected by …"** would be wrong for a confirmed reading, and the API doesn't tell the two apart. So it says "Checked by uploader" or "Checked by admin" for both. The badges of readings added by hand keep their text.

### Routes

- **The time limit** of the route search in "Current stock" mode is 1.5 seconds instead of 1. It stays a constant. As today, it is checked after each sailing, so a search can take somewhat longer than that.
- The other modes have no time limit, and get none. The bound of their speed test stays at 1 second.
- **"Analyzer" becomes "Routes"** in the main navigation and as the title of the page. The address is `/routes` already. Names inside the code may stay.

### Limits

- The new defaults for the size of a file and the number of frames are part of the first ticket here. They are described in `.scratch/steady-scroll/spec.md`, "Defaults".

### Fake backend and documentation

- The fake backend follows the new meaning of the filter, and accepts updates without a changed value.
- Its seed has an upload of the current cycle with a disagreement, one with a rejected reading, one with only warnings, and one from an earlier cycle.
- The contract's description with its generated code, and the READMEs of the server and the web app, are updated: the filter, the tab, confirming, the time limit and the new name.

## Testing Decisions

- **Good tests check what a member sees or what the server answers,** not how the number is fetched or stored.
- **No new seams.** The existing ones cover everything:

1. **The server over HTTP** (in-process, real Postgres). Prior art: the tests of the list's filters, of edits and of prices.
   - The filter has uploads with an unedited disagreement or rejected reading of the current cycle.
   - It doesn't have uploads with only warnings, with only edited readings, or from an earlier cycle. After a price reset it is empty.
   - Together with IDs, it gives only those among them.
   - An update without a changed value marks the reading as edited. Its price then wins against a surer one of the OCR, and the other reading is in conflict.
   - An admin's confirmation wins against an uploader's.
2. **The whole web app against the fake backend.** Prior art: the tests of the upload lists, of the upload's page and of editing.
   - The tab and its number for an admin, and for a member with uploads of their own. No tab without anything to review, and none for a member if only others' uploads need a review.
   - The number after a correction was saved, and after an own upload is finished.
   - The last entry is settled while the tab is open. An address with the tab and nothing to review.
   - "Confirm values": only on readings that disagree, undone, saved, and the badge afterwards.
   - The name that a screen reader gets, and "99+".
   - "Routes" in the navigation and as the title.
3. **The route search.** Prior art: its test with a clock that moves on by itself.
   - The search goes on after 1 second and stops after 1.5.

- The existing tests of the filter and the admin-only tab are changed to the new meaning.

## Out of Scope

- **A number in the main navigation,** and notifications of any kind.
- **A list of readings with warnings,** or a filter for rejected readings of earlier cycles.
- **Changing what a warning or a rejection is.** That cut-off cards are no longer rejected is in `.scratch/steady-scroll/spec.md`.
- **Confirming several readings at once.**
- **Telling confirmed and corrected readings apart** in the API.
- **Changes to how the price is decided.**
- **Updating the number while other members upload.** It is fetched again at the moments above.
- **A setting for the time limit** of the route search.

## Further Notes

- **This doesn't depend on the language work** or on the spec for scrolling, and can be built before both. All three are installed together, see the last ticket of `.scratch/steady-scroll/`. It touches the same lists in the web app as the language badge, which is already in.
- **How long something can stay:** a cycle lasts at most 12 hours, from the reset at 20:00 UTC to the one at 08:00.
- **Until cut-off cards are no longer rejected,** they still put uploads under "Needs review". The spec for scrolling removes most of that noise.
- **The decisions were made in a grilling session.** The badge "Checked by …", and when the number is fetched at the end of a cycle, were added while writing this.
