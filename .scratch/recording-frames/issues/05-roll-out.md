# 05 — Roll out and check on a real phone

**What to build:** Members see the frames of recordings quickly in production, also on a phone. The operator does this, because it changes production. An agent can prepare and measure. See the spec, `.scratch/recording-frames/spec.md`, "Checked by hand" in "Testing Decisions", and "Further Notes".

**Blocked by:** 02, 03 and 04

**Status:** ready-for-human

**Install**

- [ ] CI has passed for the commit and uploaded both images.
- [ ] It is installed with the deploy command. Nothing has to be set up on the VPS.
- [ ] The recording that was read before is deleted, and then uploaded again. In this order: otherwise the server takes it for a duplicate and doesn't read it. Corrections made to it are lost.

**Check**

- [ ] Every frame of the recording shows its picture, with the boxes in the right place, and the log has no warning about pictures that couldn't be saved.
- [ ] The numbers on the pictures are easy to read on a phone, also at full size. Real recordings may look worse than the screenshots that the quality was chosen with. If they aren't readable, quality or size are raised.
- [ ] The traffic is measured again and written into this ticket. Before, with the same recording of 116 MB, in Chromium on a computer:

  | | Full speed | Limited to 10 Mbit/s |
  |---|---|---|
  | First frame | 2.5 s, 6.4 MB | 5.4 s, 5.8 MB |
  | Each further frame | 1.4 to 1.9 s | 2.5 to 3.0 s |
  | 5 of 12 frames | 21.3 MB | 16.5 MB |

- [ ] The page is opened on the phone on which it was slow, over mobile data.

**If it has to be undone:** the deploy command can go back to the version before. Recordings that were read by the new version then have their boxes in the wrong place, and have to be deleted and uploaded again.
