# Spec: Recordings with steady scrolling

Status: ready-for-agent

Blocked by: the language work, `.scratch/ocr-languages/` (all of its tickets)

## Problem Statement

A member records the Products Info list and scrolls through it without a pause. The upload says "Done", but many cities are missing. The worker only reads frames in which the picture stands still, and while somebody scrolls steadily there are none. In the Spanish example recording it reads nothing for 12 seconds, in the German one for 13 seconds.

Other goods are missing although the picture stands still:

- With only opened city cards on the screen, the city names aren't found.
- The city name of an opened card at the top of the list counts as cut off although it is visible.
- The city name is searched for in the wrong column when the left goods cell isn't found. This loses Nantes.
- The icon of a good isn't found when a light picture touches the edge of its dark square. That is mostly Paper with a badge, but also Meat, Peanuts, Tobacco and Firearms with one, and icons that the bottom edge of the list cuts off.
- The Products Info title is sometimes not read, and then the whole frame counts as an unknown screen.
- The market's city title is sometimes read only in part ("Ba" for Basrah), and then all goods of that frame are rejected.

And some readings are noise, or wrong:

- Cards that are cut off at the edge of the list become rejected readings. Nobody wants to complete these by hand. Another screenshot is quicker.
- The compass at the bottom left covers the first digits of a stock. 51.326K is then saved as 1326, without a warning.

## Solution

- **The worker also reads while the list is scrolled.** It follows how far the list moves, and reads a frame each time enough new content has come into view.
- **Cut-off cards only count when they are complete.** Otherwise they are dropped without a trace.
- **A stock under the compass stays empty.**
- **The layout and title bugs are fixed,** for screenshots and recordings.
- **Longer recordings fit:** up to 300 frames are read per recording, and a file may have 500 MB.

The goal is to read almost everything that was fully visible, with no wrong values. It isn't a guarantee: single goods may be missed.

## User Stories

### Scrolling

1. As a member, I want goods read while I scroll without a pause, so that I don't have to stop at every city.
2. As a member, I want the cities at the very beginning of my recording read, although I start to scroll at once, so that the first ones aren't missing.
3. As a member, I want the cities read that I see right after opening a list and scrolling on, so that I don't have to wait for the worker's sake.
4. As a member who scrolls quickly, I want the goods read that were fully visible for a moment, so that my pace hardly matters.
5. As a member, I want to scroll up as well as down, so that I can go back to a city.
6. As a member, I want to mix scrolling and pausing, so that I can record as I like.
7. As a member, I want scrolling in the market's Purchase and Sell tabs read too, so that both screens work alike.
8. As an alliance member, I want no wrong price from a moving frame, so that I can trust recordings as much as screenshots.
9. As an alliance member, I want no goods of one city saved under another when somebody changes the screen, so that transitions do no harm.
10. As a member, I want recordings without scrolling read as before, so that nothing gets worse.
11. As a member, I want a good that was seen in several frames to appear once, so that the list of readings stays short.
12. As a member, I want a recording processed in a reasonable time, so that I can use its prices soon.

### Opened city cards and layout

13. As a member, I want the goods of an opened city read, whether or not a collapsed one is on the screen, so that I may open all of them.
14. As a member, I want an opened city at the top of the list read, so that the first city isn't lost.
15. As a member, I want a city's name found even if one of its goods isn't, so that the other goods still count.
16. As a member, I want Paper read like every other good, also with a badge on its icon, so that its price isn't missing.

### Titles

17. As a member, I want the Products Info popup recognised wherever the list is scrolled to, so that no frame is lost.
18. As a member with a small or compressed recording, I want the market's city read from all its frames, so that its goods aren't rejected.
19. As a member, I want screens that aren't a market or Products Info still ignored, so that the map or the chat gives no readings.

### Cut-off cards

20. As a member, I want goods without a visible city name dropped in Products Info, so that I'm not asked to fill in a city.
21. As a member, I want a city without visible goods to give no reading and no warning, so that nothing useless is listed.
22. As a member, I want a cut-off market card dropped if its good, price or percentage isn't readable, so that my upload doesn't look faulty.
23. As a member, I want a cut-off market card with everything readable to count, marked "Card cut off", so that no good data is lost.
24. As a member, I want this for screenshots and recordings alike, so that there is one rule.
25. As a member, I want a city name or good that is fully visible but not recognised still shown as rejected, so that real reading errors can be corrected.
26. As an alliance member, I want a good that is cut off in one frame of a recording still outlined there when it was read in another, so that the pictures look as they do today.

### Stock under the compass

27. As an alliance member, I want no stock instead of a wrong one when the compass covers it, so that I don't plan with 1,326 where there are 51,326.
28. As an alliance member, I want price and percentage of such a card to count, so that only what is covered is missing.
29. As an alliance member, I want the stock taken from another frame of the recording in which it is uncovered, so that it is known where possible.
30. As a member, I want no warning about a covered stock, so that I'm not asked to do something about it.

### Running and developing

31. As a member, I want to upload files of up to 500 MB, so that a recording of two and a half minutes from a new phone fits.
32. As the operator, I want up to 300 frames read per recording by default, so that long ones with much scrolling aren't thinned out.
33. As the operator, I want to change both limits as before, and also how often scrolling is checked, so that they fit my server.
34. As the operator, I want the worker to need hardly more memory, so that my server is still big enough.
35. As a developer, I want a real clip with steady scrolling among the tests, so that the problem doesn't come back.

## Implementation Decisions

### Choosing frames

- **Two checks run side by side** in the frame selection:
  - **Still moments** are found as today, at `VIDEO_SAMPLE_FPS` (default 4).
  - **Scrolling** is tracked at `VIDEO_SCROLL_FPS` (new, default 10) samples per second.
- **Tracking:** each sample is compared with the sample before, to find how far the list moved vertically. Only a clear vertical shift counts as scrolling. Other changes (another screen, an animation, a card that opens) don't.
- **The picture for the comparison** is a small greyscale strip from the middle of the screen. Its height has to be kept finer than that of today's thumbnails: with these, the shift was often wrong by whole cards, because the cards look alike.
- **A frame is read**
  - when the list has moved by about a quarter of its visible height since the last frame read, whatever the reason that one was read,
  - and when scrolling starts from a view that hasn't been read yet: at the beginning of the recording, and after a change that isn't a scroll.
- From the prototype, the rule in short:

  ```
  moved = infinite                       # nothing of this view has been read yet
  for each sample at VIDEO_SCROLL_FPS:
      shift, similarity = compare(sample, sample before)
      if similarity > 0.9 and shift != 0:
          moved += |shift|
          if moved >= a quarter of the list's visible height: read(sample)
      elif similarity <= 0.9:            # not a scroll
          moved = infinite
  read(...) for a still moment or a scroll sets moved = 0
  ```

- **The prototype's strip** covered 22 to 78 % of the picture's height and 30 to 95 % of its width, and was 80 by 610 pixels. A quarter of that region was about 300 pixels of a picture 2176 pixels high. It could follow about 400 pixels per step. These numbers are a starting point.
- **The limit of frames** counts both kinds together. Above it, the frames that differ most are kept, as today. The warnings that speak of "still moments" are reworded, and "no still moment to read" only remains for a recording in which no frame at all was chosen.
- **Decoding and memory stay as the language work leaves them** (`.scratch/ocr-languages/spec.md`, "Deciding the language (worker)"). The recording is decoded twice. Up to 12 full-size frames with a known screen are in memory until the language is clear, and one at a time after that. Only if 12 aren't enough, the recording is decoded once more, up to the last frame that is needed.
- **Whether 12 are enough is measured again,** because frames read while scrolling show only about a quarter that is new. Without them, at most 6 were needed. If 12 often aren't enough, the number is raised, or the extra decoding is accepted.
- **Merging** doesn't change, apart from cut-off cards (below).

### Products Info layout

- **The height of a collapsed card** isn't taken from an opened one. If the measured height doesn't fit the card's width, the height follows from the width. In the prototype it was 0.273 of the width, with a tolerance of 15 %.
- **The name of an opened card at the top of the list** is visible if there is room for it above the first row of goods.
- **An opened card whose name has scrolled out of view** counts as cut off.
- **The name's left edge** only follows a goods cell of the left column. Without one, it is at its usual place. Cells of the left column start at about 29 % of the card's width, those of the right one at about 65 %.
- **Icons with a light picture:** how dark an icon's square is, is measured by the convex hull of its outline, and not by the outline itself. The threshold of 75 % stays.
  - **The cause:** the outline goes around a light picture that touches the edge of the square. A badge on the corner opens the way to it. For Paper in Nantes, 55 % are left of the outline, but 88 % of the hull.
  - **Only for squares that aren't cut off** by the edge of their card. For the others, the outline stays. With the hull, the ornament in the corner of a card counts as an icon, and gives rejected readings.

### Titles

- **Products Info:** when the first engine doesn't read a known title in the bar, the second engine reads it.
- **The title bar is found** in every scroll position. Today it isn't when dark content lies directly below it.
- **Market:** when the city isn't recognised from the letters that were found, the second engine reads a wider strip at the title's usual height, from the left edge up to the numbers on the right.
- **Other screens must not become much slower.** The second try needs a candidate for a title bar, or a recognised market.

### Cut-off cards

- **One rule for all screens, for screenshots and recordings:** a cut-off card or popup row only gives a reading if city, good, price and percentage are all recognised.
  - Otherwise there is no reading, and no warning on the upload either.
  - Complete ones keep the mark `partial`, so the app shows "Card cut off".
- **Cards that aren't cut off** are rejected as today when something isn't recognised.
- **Places in a recording stay as they are:** where a cut-off card shows a good that was read in another frame, and its city and good are recognised, it is still a place that doesn't match. Only readings of its own are dropped.
- **The text of dropped cards** may still count for deciding the language.

### Stock under the compass

- When the compass reaches into a card's stock strip, the stock isn't read and is unknown, without a warning.
- In a recording, such a frame has no readable stock, so the rule for the latest readable stock takes another frame's.

### Defaults

The file size and the number of frames are changed with the first ticket of `.scratch/needs-review/`, which doesn't wait for the language work.

- **`VIDEO_SCROLL_FPS`:** new, 10. It is set where `VIDEO_SAMPLE_FPS` is, in the example settings right next to it, and has the same rules: above 0 and at most 60. Another value stops the worker at start-up.
- **`VIDEO_MAX_OCR_FRAMES`:** 300 instead of 150.
- **`UPLOAD_MAX_FILE_BYTES`:** 500,000,000 instead of 200,000,000.
- They change wherever they are written down: worker, server, Compose file, example settings, the API's description with its generated code, READMEs, fake backend, and the dashboard that groups files into up to and over 200 MB, with the metric behind it if that has this limit too.
- **Unchanged:** the length of 180 seconds, and the sizes of requests and chunks.

### Documentation

- The worker's README: choosing frames, the new numbers for time and frames, cut-off cards, titles, and the compass. The server's README: the limit, and the disk space that unfinished uploads can take.

## Testing Decisions

- **Good tests check what comes out for a file,** not how a shift is measured or which engine read a title.
- **No new seams.** The existing ones cover everything:

1. **The worker: a media file in, the result out.** Prior art: the tracked images and the real recording with their ground truth, and the recording tests that make short videos from still images.
   - **The real clip** `steady_scroll_es.mp4` next to this spec: 8 seconds of the Spanish recording, without a single still moment and without player names. Its labels are in `steady_scroll_es.json`: 21 goods in 11 cities. All are read, and nothing is wrong. Both files move to the worker's tests.
   - **Generated videos:** steady scrolling down and up; scrolling with pauses; scrolling from the first frame on; a fast flick; a change of the screen that isn't a scroll, after which no good has the wrong city; more frames than the limit.
   - **Single images** for only opened cards, an opened card at the top, a missed left cell, Paper with a badge, a Products Info title that the first engine can't read, a title bar above dark content, and a market title that is read only in part.
   - **Cut-off cards:** the six cards in the tracked images of Hangzhou (2) and Boston (4) give no reading. Bananas and Peanuts in Edo still count.
   - **The compass:** the stock of Bananas in Edo is unknown instead of 1326, and there is no warning. Its ground truth is changed to match.
   - **Everything else keeps its result:** the other tracked images, and all 83 goods of the real recording.
2. **The worker's settings:** the new default, and the new setting with valid and invalid values. Prior art: the tests of the environment variables.
3. **The server over HTTP:** the new size limit by default. Prior art: the tests of the upload rules and of chunked uploads.

- **Before they are committed,** the user looks at the clip, the new images and their labels. Player names are blacked out.
- **Once by hand, not in CI,** on the user's computer: all ten recordings of the language work, as the worker runs in production.
  - Of the Spanish and the German one, almost all of the 47 goods that are fully visible are read, and none is wrong.
  - The Italian one also has scrolling in a market.
  - Time, peak memory and the number of frames are measured before and after, and noted in the ticket. So is how many frames with a known screen each recording needs until its language is clear.

## Out of Scope

- **A guarantee that every good is read.** A card that is never fully visible in any frame can't be read.
- **Taking a city from another frame.** A good whose city name isn't visible is dropped, also when the same card was seen with its name before.
- **Completing cut-off readings by hand.**
- **The other rejected readings of the real recording:** six with "content" as the name of the good, and two misread names. They weren't looked into.
- **Reading earlier uploads again.**
- **What "Needs review" shows.** See `.scratch/needs-review/spec.md`.

## Further Notes

- **Moving frames aren't blurred.** Sharpness was the same at every speed, up to about 100 pixels per frame. About 400 moving frames gave over 1,100 accepted prices, and none contradicted another.
- **Less is known about small recordings.** The tracked one (486 by 1080 pixels, 0.6 Mbit/s) stays sharp as well, but has only five usable frames of scrolling in a market.
- **Measured with a prototype,** the whole processing on the development computer, with the layout fixes but without the title fixes:

  | Still / scrolling | Spanish (36 s) | German (43 s) | Real recording (6 min) |
  | --- | --- | --- | --- |
  | 4 fps / none: time, frames, goods | 11 s, 11, 13 of 45 | 15 s, 13, 29 of 45 | 43 s, 125, 83 of 83 |
  | **4 / 10 fps** | 18 s, 45, 36 of 45 | 24 s, 43, 45 of 45 | 50 s, 149, 83 of 83 |
  | 10 / 10 fps | 21 s, 51, 45 of 45 | 25 s, 53, 45 of 45 | 63 s, 177, 83 of 83 |

  45 is the number of goods that any run of the prototype could read. The 9 missing Spanish ones are all in Alexandria, whose title isn't read. That the title fix brings them back is expected, but wasn't tested.
- **Reading at the start of a scroll** was added after that. It found Marseille in the clip, and cost four more frames in the real recording and none in the two others.
- **Why not 10 fps for still moments too:** short pauses then count as still. That cost 28 more frames and 13 more seconds in the real recording, for no additional good. A variant that compared with a frame 200 ms earlier gave three wrong stocks.
- **Why a rate of 10 for scrolling:** from 6 per second on, the goods found were the same as with every frame. 10 leaves room for scrolling about 40 % faster than in the examples.
- **The second try for the market title** read all 5 failed titles of the real recording, and agreed with the first on the 22 others. These 5 frames cause 41 of its 49 rejected readings.
- **300 frames are enough:** the Spanish recording needs about 1.3 per second, which makes about 225 in the 180 seconds that a recording may last.
- **Disk space:** 20 unfinished uploads are allowed at the same time. With 500 MB each, they could take 10 GB instead of 4 GB until they expire.
- **The prototype** had the Spanish and German names patched in, and isn't kept. The language work replaces that part.
- **The language work, "Needs review" and this are installed together,** with one CI run and one deployment.
- **The decisions were made in a grilling session.**
