# 03 — Members get the tab too, with a number

**What to build:** A member opens the uploads page and sees the tab "Needs review" with a number in a red circle if some of their own uploads need a review. Without any, there is no tab. Admins see it for all uploads of the alliance. See the spec, `.scratch/needs-review/spec.md`, "Who sees what" and "The tab".

**Blocked by:** 02 — Only open disagreements and rejected readings need a review

**Status:** ready-for-agent

- [ ] Members get the uploads that this device has an edit token for, in the open alliance. It also works with more of them than one request may ask for. Admins get all.
- [ ] The tab is the last one, and only there when at least one upload needs a review.
- [ ] The number counts uploads, in a red circle. Above 99 it is "99+". It is not in the main navigation.
- [ ] A screen reader gets the number in words, such as "3 uploads need review".
- [ ] The number is fetched when the page is opened, after a correction was saved or an upload deleted, when an upload of this device is finished, and when the price cycle ends while the page is open.
- [ ] When the last entry is settled while the tab is open, the list says "Nothing needs a review.", and the tab stays until another one is opened.
- [ ] An address with this tab opens it for members as well, also with nothing to review.
- [ ] If the number cannot be fetched, there is no error message, and the other lists work.
- [ ] The tabs with the number fit on a phone.
- [ ] Tests against the fake backend cover these points, among them a member for whom only others' uploads need a review.
- [ ] The web app's README describes the tab.
