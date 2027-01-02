# 05 — Check the recordings, and roll out everything together

**What to build:** The ten languages, the new "Needs review" and the reading while scrolling come into production together, with one CI run and one deployment. Before that, the complete recordings are read once. An agent can do the check on the user's computer, where the recordings are. The operator does the installation, because it changes production. See the spec, `.scratch/steady-scroll/spec.md`, "Testing Decisions".

**Blocked by:** 04 — Goods are read while scrolling; all tickets of `.scratch/ocr-languages/` and of `.scratch/needs-review/`

**Status:** done

Check (agent):

- [x] The ten recordings and the five screenshots are read by the worker as it runs in production. Each still gets the right language.
- [x] Almost all of the 47 priced goods that are fully visible in the Spanish and in the German recording are read. What is missing is listed with its reason.
- [x] No accepted reading in any of them has a wrong city, good or price.
- [x] This ticket gets a table with the frames read, the accepted and the rejected readings, and the time per file, next to the numbers from the check of the language work.
- [x] The worker's peak memory is noted, with the longest recording and with the one that keeps the most frames until its language is clear.
- [x] CI passes with all three pieces of work together, with the Compose smoke test.

Roll-out (operator):

- [x] Everything is installed together, with the usual deploy command.
- [x] If the production settings name `UPLOAD_MAX_FILE_BYTES` or `VIDEO_MAX_OCR_FRAMES`, they are checked: they win against the new defaults.
- [x] Earlier uploads have the badge "English" or "No known screen".
- [x] A screenshot in another language gets its language and its readings.
- [x] A recording with steady scrolling gets the readings of the cities that were scrolled past.
- [x] "Needs review" has no uploads of earlier cycles, and a member sees it for an upload of their own.

## Comments

Checked on 2027-01-02 with the code of commit `0c8bbc5`. Installed on the same day, as version `0c8bbc5`. The production settings named both limits then, with the values of the new defaults.

- **How it was read:** as in `.scratch/ocr-languages/issues/08-check-and-roll-out.md`: in the worker's Docker image, built from that commit, with the engines and settings of `compose.yaml` and as the same user. One process read all files one after the other, with the function that the job loop calls for each file. The queue and the database weren't part of it.
- **The result:** each file gets the right language. **None of the 638 accepted readings has a wrong city, good or price,** and no percentage or stock is wrong either. Each was compared by eye with the picture of its place. Where several files show the same good on the same screen, they all agree. None of the 15 files has a rejected reading.
- **Spanish and German:** all 47 goods that are fully visible are read in both, so none is missing.

  | File | Language | Frames read: before | Now | Accepted: before | Now | Rejected: before | Now | Time: before | Now |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | `screen-20270101-113208.mp4` | Spanish | 11 | 45 | 0 | 47 | 2 | 0 | 8.3 s | 16.3 s |
  | `screen-20270101-113726.mp4` | German | 13 | 43 | 27 | 47 | 5 | 0 | 9.7 s | 17.8 s |
  | `screen-20270101-114121.mp4` | French | 14 | 41 | 21 | 49 | 6 | 0 | 8.6 s | 16.0 s |
  | `screen-20270101-114355.mp4` | Polish | 16 | 43 | 35 | 47 | 11 | 0 | 9.5 s | 16.2 s |
  | `screen-20270101-114749.mp4` | Portuguese | 15 | 43 | 25 | 52 | 6 | 0 | 9.5 s | 15.6 s |
  | `screen-20270101-115129.mp4` | Italian | 18 | 46 | 38 | 69 | 7 | 0 | 10.9 s | 18.2 s |
  | `screen-20270101-115312.mp4` | Turkish | 17 | 48 | 37 | 68 | 8 | 0 | 11.1 s | 19.2 s |
  | `screen-20270101-115429.mp4` | Romanian | 16 | 47 | 37 | 68 | 7 | 0 | 9.3 s | 15.4 s |
  | `screen-20270101-115538.mp4` | Dutch | 18 | 45 | 37 | 68 | 7 | 0 | 9.3 s | 15.3 s |
  | `screen-20270101-115649.mp4` | Indonesian | 18 | 48 | 37 | 68 | 7 | 0 | 9.1 s | 15.5 s |
  | `Screenshot_20270101-133602.png` | Spanish | | | 11 | 11 | 0 | 0 | 0.4 s | 0.3 s |
  | `Screenshot_20270101-133641.png` | German | | | 11 | 11 | 0 | 0 | 0.3 s | 0.3 s |
  | `Screenshot_20270101-133705.png` | French | | | 11 | 11 | 0 | 0 | 0.3 s | 0.3 s |
  | `Screenshot_20270101-133728.png` | Polish | | | 11 | 11 | 0 | 0 | 0.7 s | 0.7 s |
  | `Screenshot_20270101-133746.png` | Portuguese | | | 11 | 11 | 0 | 0 | 0.6 s | 0.7 s |

  "Before" is the check of the language work, at commit `d14eb89`. The times are from a run in which nothing else was running on the development machine (16 threads). A second run, with a new process for each file, gave exactly the same result documents.
- **The two tracked recordings,** read in the same runs: the English one of 6 minutes has 83 accepted and 8 rejected readings from 159 frames in 42.7 s, and the clip has its 21 from 10 frames in 3.7 s.
- **Peak memory** (resident set size of the process):

  | | Peak |
  | --- | --- |
  | The longest recording (the English one, 6 minutes), in a process of its own | 336 MB |
  | Each of the ten, in a process of its own | 359 to 380 MB, the most with Italian |
  | One process that reads the ten and the five screenshots | 410 MB (396 MB in the check of the language work) |
  | The same process, when it then reads the English one | 442 MB |
  | Turkish, with the language made to never become clear | 445 MB |

  No recording keeps more frames than another until its language is clear: the first frame with a known screen is enough in each. So the last row is a test of the worst case, in which 12 frames wait in memory and the others are decoded a third time. It took 30 s and gave the same readings.
- **CI** passed for the same commit, with all three variants of the Compose smoke test: run 53229201311. It uploaded both images to Docker Hub, so this version can be installed.
