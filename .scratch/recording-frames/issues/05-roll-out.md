# 05 — Roll out and check on a real phone

**What to build:** Members see the frames of recordings quickly in production, also on a phone. The operator does this, because it changes production. An agent can prepare and measure. See the spec, `.scratch/recording-frames/spec.md`, "Checked by hand" in "Testing Decisions", and "Further Notes".

**Blocked by:** 02, 03 and 04

**Status:** done

**Install**

- [x] CI has passed for the commit and uploaded both images.
- [x] It is installed with the deploy command. Nothing has to be set up on the VPS.
- [x] The recording that was read before is deleted, and then uploaded again. In this order: otherwise the server takes it for a duplicate and doesn't read it. Corrections made to it are lost.

**Check**

- [x] Every frame of the recording shows its picture, with the boxes in the right place, and the log has no warning about pictures that couldn't be saved.
- [x] The numbers on the pictures are easy to read on a phone, also at full size. Real recordings may look worse than the screenshots that the quality was chosen with. If they aren't readable, quality or size are raised.
- [ ] The traffic is measured again and written into this ticket. Before, with the same recording of 116 MB, in Chromium on a computer:

  | | Full speed | Limited to 10 Mbit/s |
  |---|---|---|
  | First frame | 2.5 s, 6.4 MB | 5.4 s, 5.8 MB |
  | Each further frame | 1.4 to 1.9 s | 2.5 to 3.0 s |
  | 5 of 12 frames | 21.3 MB | 16.5 MB |

- [x] The page is opened on the phone on which it was slow, over mobile data.

**If it has to be undone:** the deploy command can go back to the version before. Recordings that were read by the new version then have their boxes in the wrong place, and have to be deleted and uploaded again.

## Comments

- Installed on 2027-01-01 as `c42d2b2`, together with `.scratch/goods-in-every-frame/`. The version before was `640c7be`.
- The recording that was read before was test data. It was deleted with its whole alliance and not uploaded again. Everything was checked with another recording instead, the one of 116 MB from the other spec (`worker/examples/01MB84WENM1Y0ZMY0RA8PJVCY5.mp4`).
- The operator checked it in production: the page is good on the phone, and the frames load quickly.
- The traffic wasn't written down, so there are no new numbers for the table. What is known is the size of the pictures, from reading the same recording with this version on the development machine: 5 frames with 121 to 128 KB each, 626 KB together. Before, 5 frames took 21.3 MB. The time until the first frame shows wasn't noted.
