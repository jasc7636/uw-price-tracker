# Spec: Goods outlined in every frame, and a wider price check

Status: ready-for-agent

## Problem Statement

A member uploaded a recording of 51 seconds that shows the markets of two cities, and thought that most of it was missed: the upload page shows only a few readings per frame, although each frame shows up to 12 goods. All 30 goods had in fact been read correctly. Two things are wrong:

- **The page hides what was read.** The worker combines the sightings of a good into one reading, and that reading points to a single frame, the one where it was read most confidently. The 30 readings are spread over 12 frames, with 1 to 6 each. All other cards on a frame have no outline and look missed.
- **A correct price was rejected.** The game shows Porcelain at `812 (101%)`. Its base price is 800, so this is exactly 101.5 %. The price check rounds halves up, expects 102 % and rejects the reading as implausible. The game seems to calculate with floating-point numbers, where the result is 101.49999… and rounds down.

There is a smaller problem as well: when a good is misread in one frame and read correctly in another, the misreading is kept as a rejected reading of its own. It puts the upload into "Needs review" although nothing needs to be corrected.

## Solution

- **The page shows few frames, and every recognised good on them.** Only frames that show a reading no other kept frame shows are kept. On these, every recognised good is outlined: solid where the reading's values were read, dashed where the good is visible but its values come from another frame.
- **Each reading has one card.** The list is grouped by city instead of by frame, and a card names the frames that its good is on.
- **The price check accepts a percentage that is at most 0.51 away from the calculated one.** So exact halves are accepted with both neighbouring percentages.
- **A misreading of a good that was read correctly elsewhere in the recording is no longer kept.**

Which values a reading gets doesn't change.

## User Stories

### Frames of a recording

1. As an alliance member, I want every recognised good on a frame outlined, so that I see at a glance that nothing was missed.
2. As an alliance member, I want a good that is on several frames outlined on each of them, so that no frame looks incomplete.
3. As an alliance member, I want the number on a frame to be the number of its outlined goods, so that it matches what I see.
4. As an alliance member, I want only frames that add something, so that I don't go through the same list several times.
5. As an alliance member, I want every reading to be on at least one frame, so that I can check each of them.
6. As an alliance member, I want the earlier of two equally good frames, so that the frames follow the recording.
7. As an alliance member, I want a solid outline where a reading's values were read, so that I know that the picture backs up the numbers.
8. As an alliance member, I want a dashed outline where a good is visible but its values come from another frame, so that I'm not confused by other numbers on the picture.
9. As an alliance member, I want a good whose stock changed during the recording dashed on the frame with the old stock, so that I see that the reading has the newer one.
10. As an alliance member, I want a good whose price changed at a price reset dashed on the frame with the old price, so that I don't take the old price for the current one.
11. As an alliance member, I want a good that is partly covered by a notice still outlined, so that it doesn't look missed.
12. As an alliance member, I want a good that is cut off at the edge of the list still outlined, so that it doesn't look missed.
13. As an alliance member, I want a good that was misread on a frame outlined as part of its correct reading, so that I don't get two outlines on one card.
14. As an alliance member, I want a frame kept when it has a rejected reading that is on no other frame, so that I can see what to correct.
15. As an alliance member, I want to choose a frame below the picture and only have that frame opened, so that my place in the list stays where it was.

### Selecting readings

16. As an alliance member, I want the picture to stay where it is when the reading I select has a solid outline on it, so that it doesn't jump while I go down the list.
17. As an alliance member, I want the picture to go to the earliest frame with the reading's values otherwise, so that I see where they were read.
18. As an alliance member, I want to tap a dashed outline and get the reading's values, so that I learn the right numbers without searching.
19. As an alliance member, I want a dashed outline to say at which time the values were read, and to go there with a tap, so that I can check them.
20. As an alliance member, I want to tap an outline to select its card in the list, as today, so that I get from the picture to the reading.
21. As an alliance member, I want a link to a reading to open the earliest frame with its values, so that links go on working.
22. As an alliance member, I want "Where this price comes from" to show the earliest frame with the reading's values, so that the picture there always backs up the price.
23. As a keyboard user, I want to reach the frames of a card and the "Read at" time with the keyboard, so that I can do everything without a mouse.
24. As an alliance member using a screen reader, I want to be told whether a good's values were read on a frame or on another one, so that I don't depend on the style of a line.

### The list of readings

25. As an alliance member, I want one card per reading, so that I never see the same good of a city twice.
26. As an alliance member, I want the readings of a recording grouped by city, so that I can go through one market at a time.
27. As an alliance member, I want the cities in the order of the recording, and the goods in the order in which they first appear, so that I can compare the list with the picture.
28. As an alliance member, I want the times of a reading's frames on its card, so that I know where I can see it.
29. As an alliance member, I want to tap such a time to open that frame with the reading marked, so that I can compare frames.
30. As an alliance member, I want the times of dashed frames to look weaker, so that I go to the right frame first.
31. As an alliance member, I want readings without a recognised city in a group of their own after the cities, so that I find what needs work.
32. As an alliance member, I want readings added by hand in a group of their own at the end, as today, so that I can tell them from what was read.
33. As an alliance member, I want the page of a screenshot to stay as it is, so that nothing changes where nothing was wrong.

### Price check

34. As an alliance member, I want correct prices at an exact half of a percent accepted, so that they count in the market without a correction by hand.
35. As an alliance member, I want wrong readings still rejected, so that misread prices don't get into the market.
36. As an uploader, I want to save a correction with the percentage that the game shows, so that the server doesn't refuse what is on my screen.
37. As an uploader, I want the percentage that is filled in with a new price to be the one that the game shows, so that I don't have to correct it.
38. As an uploader, I want to be able to change the filled-in percentage, so that I can go by the picture.
39. As an alliance member, I want this for screenshots too, so that the kind of upload makes no difference.

### Needs review

40. As an alliance member, I want no rejected reading of a good that was read correctly in the same city of the same recording, so that "Needs review" has only what needs work.
41. As an alliance member, I want rejected readings kept when the good was never read correctly, so that I can correct them.
42. As an alliance member, I want rejected readings kept when their city or good wasn't recognised, so that nothing is dropped on a guess.

### Running and developing

43. As the operator, I want uploads that were read before to go on working, so that the update needs no work on my side.
44. As the operator, I want to install this with the usual deploy command, and to be able to go back, so that the update is as safe as the others.
45. As the operator, I want fewer pictures per recording, so that they take up less space.
46. As a developer of an API client, I want all places of a reading in the contract, each with whether the values were read there, so that I can show the same as the web app.
47. As a developer, I want the fake backend to have recordings with solid and dashed outlines, so that I can try the page without the server.

## Implementation Decisions

### Terms

- **Place:** a frame (or the screenshot) and a box in it, where a reading's good can be seen.
- **Matching place:** the card is fully readable there, and the price, the percentage and the stock read there are those of the final reading. A solid outline. All other places get a dashed one.
- **Kept frame:** a frame that at least one reading of the final result has a place in.

### Price check

- **Rule:** a percentage is consistent with a price when `price × 100 ÷ base price` is at most 0.51 away from it. 101 % is accepted from 100.49 % to 101.51 %.
- **Calculated in whole numbers,** so that the limits are exact: `100 × |100 × price − percentage × base price| ≤ 51 × base price`.
- **The same in the worker and in the server,** for the market cards and for the goods of Products Info.
- **What it changes:** with today's base prices there is no price between the .49 and .51 limits other than the exact halves. So 135 prices are accepted with a second percentage, and every other price is checked as strictly as before.
- **The rules file keeps the mode `rounded_pct`.** Its description in the rules schema states the new rule, in all its copies. There is no new setting for the distance.
- **The suggested percentage** in the web app is calculated as the game seems to do it: with floating-point numbers, dividing first, then times 100, then rounding halves up. `812` of 800 gives 101, `876` of 800 gives 110. This is only a suggestion. What can be saved is decided by the server's check.

### Merging a recording's frames (worker)

- **The values of a reading are chosen as today:** price and percentage of the latest frame, the stock of the latest frame with a readable one, confidences and raw texts of the most confident agreeing frame, cut-off cards only when there is no full view. The warnings don't change either.
- **Where a reading matches:** the frames that count for it (not cut off, if there is a full view) whose price, percentage and stock are the final ones.
  - A stock that is covered or unreadable doesn't match a final stock that is known.
  - When the final stock isn't known, price and percentage are enough, as on the Sell tab.
  - A good that is cut off in all its frames matches where its values are the final ones.
- **If no frame has all final values,** because the price and the stock come from different frames: the frames with the final price and percentage match, and a frame with the final stock is kept as well, dashed if it has another price. So every final value can be seen on a kept frame. This occurs in neither of the two recordings that were examined.
- **Which frames are kept:** as few as possible, so that every reading has a matching place.
  - Chosen step by step: always the frame that adds the most readings that no chosen frame matches yet, the earlier one on a tie. Then every frame that the others make unnecessary is dropped.
  - Finding the smallest possible number in every case isn't required. That no kept frame is unnecessary is.
  - A rejected reading that stays counts as a reading, and its only match is the frame it was first seen in.
- **A reading's places** are all kept frames in which a card or goods cell was recognised as its city and good, in the order of the recording, one per frame. This includes cards that are cut off, partly covered, misread, or rejected there. A card whose city or good wasn't recognised belongs to no other reading.
- **Rejected readings** whose city and good were recognised are dropped when the recording has an accepted reading of the same city and good. Only their places stay. All others are kept, and exact repeats are dropped as today.
- **Order:** the readings stay in the order in which they were first seen.
- **`screen` and `partial`** of a reading are those of its first matching place.

### Result document, database and API

- **A reading has a list of places instead of one.** In the result document and in the API, `locations` replaces `location`. Each has the frame's time (null for a screenshot), the box, and whether it is a matching place. The name of that flag is `matches`.
- **In the result document the list has at least one place, at least one of which matches.** A screenshot's reading has exactly one, which matches. In the API, readings added by hand have an empty list.
- **The server stores the list with the reading.** A migration adds it and converts existing readings: their one place becomes a list with one matching place. Readings added by hand get an empty list.
- **Going back to an earlier version stays possible,** because that doesn't undo migrations:
  - the existing columns for the frame and the box stay, and get the first matching place
  - the function that completes a job takes documents in the old form too, and fills both
- **Server and worker are updated together,** as the deploy command does. A document of a worker with another version is refused by the schema, as today.
- **Editing a reading doesn't change its places.**
- The generated server code and the frontend's API types are regenerated.

### Pictures of frames

This builds on `.scratch/recording-frames/spec.md`, which is partly done:

- **Pictures are saved for the kept frames.** That is the rule there ("frames that a reading points to"), applied to all places. There will be fewer pictures than now.
- **Every box is converted to the picture's pixels,** not only one per reading.
- **`preview_url`** is the picture of the earliest kept frame.
- **Order of work:** the page and the boxes here come after ticket 03 there, and `preview_url` after ticket 04, because they change the same code. The price check doesn't depend on any of it.

### Upload page, recordings

- **The frame shown is the page's own state** and no longer follows only from the selected reading. It isn't in the address. `?reading=` stays as it is.
  - At first it is the first matching place of the reading in the address, or else the first kept frame.
- **Outlines:** solid for matching places and dashed for others, in all states: unselected, selected, and while another one is selected. Both can be tapped.
- **The strip of frames** has the number of outlined goods per frame. Choosing a frame opens it, and neither selects a reading nor scrolls the list. If the selected reading is on the new frame, it is marked there.
- **Selecting a card:** the picture stays if the reading has a matching place on it. Otherwise it goes to the first matching place. On a phone the page scrolls to the picture, as today.
- **Selecting an outline:** the picture stays, and the list scrolls to the card, as today.
- **The label at a marked outline** has the reading's values, as today. At a dashed one it also has "Read at 0:20", a button that opens the first matching place.
- **A card's frame times** are buttons that select the reading and open that frame. Those of dashed places look weaker, and their accessible name says that the values are from another frame. A card that is being edited keeps them.
- **The list** has a group per city, in the order of the first reading of each, then "City not recognised", then "Added by hand". The groups go by the saved city, so a card doesn't move while it is being edited.
- **Names for assistive technology** tell dashed outlines from solid ones.
- **Screenshots:** the page doesn't change.

### Where a price comes from

- It opens the first matching place of the reading, with the outlines of that frame. The time it names is the one of that frame.

### Fake backend

- Its results are written by the worker with the existing script, and are generated anew in the new form. Its recording has at least one good with a solid and a dashed place. If the tracked recordings don't give one, the seed data adds it.

### Documentation

- The worker's README (price check, merging, pictures), the server's (readings, the function that completes a job, going back), and the frontend's (upload detail, the suggested percentage). The contract's descriptions of the places and the rules schema's description of the price check.

## Testing Decisions

- **Good tests check behaviour through a public seam:** what comes out of the worker for a file, what the server answers over HTTP, what a member sees and does in the app. They don't check how frames are chosen step by step or how places are stored, so that this can be changed freely.
- **No new seams.** The existing ones cover everything:

1. **The worker: a media file in, the result out.** Prior art: the recording tests, which make short videos from tracked screenshots and can give each frame a scripted result, and the tests of images against their ground truth.
   - A good that is readable with the same values in two kept frames has two matching places.
   - Of frames that show the same, only the first is kept. A frame whose goods are all matched by other kept frames isn't a place of any reading.
   - Two overlapping views of a scrolled list keep two frames, and the goods in both have two places.
   - A stock that changes: the reading has the latest stock, the frame with it is kept, and the good's place on a frame with the old stock doesn't match. The same for a price that changes.
   - A covered stock, a cut-off card and a misread card on a kept frame are places that don't match.
   - A good whose price and stock come from different frames has both frames kept.
   - A rejected reading is dropped when the good was read correctly in the same city, and kept when it was read correctly only in another city, or when its city or good wasn't recognised. The frame of one that is kept is kept as well.
   - Every reading has at least one matching place, and there is a picture for exactly the kept frames.
   - A screenshot's readings have one matching place each.
   - The real recording still has the values of its ground truth for all 83 readings, each with a matching place, and no kept frame is unnecessary.
   - A frame of the recording from the problem statement, with Porcelain at `812 (101%)`, becomes a tracked test image with its ground truth, and all its goods are accepted.
2. **The price check.** Prior art: the worker's validation tests, and the server's test of values that fail the rules.
   - In the worker: 812 of 800 is accepted with 101 and 102, and refused with 100 and 103. Prices just beside a half are accepted with one percentage only. The existing test that only accepts halves rounded up changes.
   - In the server, by correcting a reading over HTTP: the same cases, so that the two can't drift apart.
   - All labelled readings still pass.
3. **The server over HTTP** (in-process, real Postgres). Prior art: the tests of the queue, the observations and the edits, where a worker is played by completing the job directly.
   - A completed document's places come back in the observation, in order.
   - A document without places, or without a matching one, is refused.
   - A reading added by hand has no places. A corrected reading keeps its places.
   - A document in the old form is still stored, with one matching place.
   - Readings from before the migration have one matching place.
   - `preview_url` is the earliest kept frame.
4. **The whole web app against the fake backend.** Prior art: the upload detail, upload editor and price source tests. The tests of the groups by frame, and of a frame selecting its first reading, are replaced.
   - Each reading has one card, in the group of its city. The order of the groups, with "City not recognised" and "Added by hand" at the end.
   - A frame outlines all its goods, and its number is that of the outlines.
   - Selecting a card leaves the picture where it is, or goes to the first matching place.
   - A dashed outline shows the reading's values and "Read at …", which opens that frame.
   - The times on a card open their frames. Dashed ones are named as such.
   - Choosing a frame leaves the selection and the list as they are.
   - The price source opens the first matching place.
   - A new price of 812 for Porcelain brings 101 along, and 876 brings 110.
   - The page of a screenshot is as before.
5. **The Compose smoke test in CI** reads the new form. It still loads the picture of one of a recording's readings.

## Out of Scope

- **Reading old uploads again.** They keep their one place per reading, and their rejected readings. Who wants the new result deletes the upload and uploads it again. Uploading alone isn't enough, because the same file is recognised as a duplicate.
- **Changing which values are read or chosen,** and making the OCR more reliable. For example, the real recording has many readings without a city, from moments when the city's name couldn't be read, and readings of a Sell tab without goods.
- **Taking the city of a card from a neighbouring frame.**
- **Keeping the misread values** of a good that was read correctly elsewhere, or a hint that there were any. The worker's log doesn't have them either.
- **Outlines for cards that weren't recognised at all.**
- **Choosing frames differently before the OCR,** or reading fewer of them.
- **Grouping the readings of a screenshot by city.**

## Further Notes

- **Measured with the recording from the problem statement** (28 frames read, 30 readings): 12 frames are used today. A simulation of the new rules keeps 5: three in Rio de Janeiro and two in Luanda. Rio needs three, because Leather's stock falls from 850 to 713 when some is bought, and on the frame with 713 a notice covers Alcohol's stock. Without comparing the stock there would be 4, but then the picture would contradict the reading.
- **Measured with the tracked real recording:** 15 frames for its 83 accepted readings, and up to 12 more for rejected readings that stay. Of 58 rejected readings, 9 are dropped. These numbers are estimates and not meant as test expectations.
- **Why the base price of Porcelain isn't wrong:** `812 (101%)` needs a base price above 800, and the labelled `876 (110%)` one of at most 800. No whole number fits both.
- **How sure the floating-point theory is:** it explains every correctly read price at an exact half that is known, but only Porcelain at 812 tells it apart from rounding halves up. If it is right, 20 prices are affected, all between 100.5 % and 103.5 %: four each of Agate, Carpets, Diamonds, Leather and Porcelain. The wider check doesn't depend on the theory, only the suggested percentage does.
- **The recording itself** has 116 MB and can't be tracked in the repository.
- **Until this is installed,** the Porcelain reading can't be corrected by hand with 101 %, because the server's check refuses it.
- **The decisions were made in a grilling session.**
