# Spec: Pictures of a recording's frames

Status: ready-for-agent

## Problem Statement

A member who opens an uploaded screen recording wants to see the frame a reading was taken from, to check the reading and correct it. Today the browser cuts that frame out of the original video:

- **It takes long, above all on a phone.** In a measurement with a real recording (51 seconds, 116 MB), the browser had to load about 6 MB before the first frame showed: 2.5 seconds on a fast connection, over 5 seconds at 10 Mbit/s. Every further frame took another 2 to 5 MB.
- **It uses a lot of mobile data.** Looking at 5 of the 12 frames took about 20 MB. Left open on the first frame, the page went on loading up to 35 MB.
- **It depends on the phone.** A browser that can't play the video's format, such as HEVC from an iPhone, shows no frame at all.
- **The upload lists do it too.** Every recording in a list loads a part of its video for the small picture.

Loading less of the video in advance (`preload="metadata"`) was measured as well and made hardly any difference.

## Solution

While the worker processes a recording, it saves a small JPEG of every frame that a reading points to. The web app shows these pictures and never loads the original video.

- **A frame takes about 100 KB** instead of several MB, and shows on every phone that can show a JPEG.
- **The numbers stay readable.** The pictures are made smaller and compressed, but not so far that a 3 could be taken for an 8.
- **The upload lists show the first of these pictures** for a recording.
- **Everything else stays as it is:** selecting a reading boxes it on its frame, and the frames can be chosen below the picture.

The original recordings stay on the server.

## User Stories

1. As an alliance member on a phone, I want the frame of a reading to show quickly, so that I can check a price without waiting for a video.
2. As an alliance member on mobile data, I want a recording's page to load only small pictures, so that checking readings doesn't use up my data.
3. As an alliance member, I want to read every name, price, percentage and stock on the picture, so that I can tell whether the OCR read it right.
4. As an alliance member, I want the picture of a recording to show whatever format my phone or the uploader's phone uses, so that I never see an empty frame because of a video format.
5. As an alliance member, I want the selected reading boxed on the picture at the right place, so that I see where it was read.
6. As an alliance member, I want to tap a box on the picture to select its reading, so that I get from the picture to the values, as today.
7. As an alliance member, I want to choose another frame below the picture, so that I can go through a recording quickly.
8. As an alliance member, I want a frame that I have seen already to show again without being downloaded again, so that going back and forth is quick.
9. As an alliance member, I want only the frame I'm looking at to be loaded, so that opening a long recording doesn't load all of its pictures.
10. As an alliance member, I want to open the picture at full size, so that I can look closely at small numbers.
11. As an alliance member, I want the frame of a rejected reading to be there too, so that I can see why it was rejected and correct it.
12. As an alliance member, I want "Where this price comes from" to show the same quick picture, so that I can check a price from the market page too.
13. As an alliance member, I want a recording in the upload lists to have a small picture of its first frame with readings, so that I recognise it.
14. As an alliance member, I want a recording without pictures to have the film icon in the lists, so that the list still looks complete.
15. As an alliance member, I want the page of a recording that is still waiting or being read to say that its pictures come later, so that I don't take it for an error.
16. As an alliance member, I want the page of a recording in which nothing was found to say that it has no pictures, so that I don't wait for one.
17. As an alliance member, I want the pictures to appear together with the readings once a recording was read, so that I don't have to reload the page.
18. As an alliance member, I want the readings of a recording even when a picture couldn't be saved, so that a full disk doesn't cost us the prices.
19. As an alliance member, I want a missing picture to be named as such, with the readings still there to view and correct, so that I can go on working.
20. As an uploader, I want to correct a recording's readings as before, so that nothing changes for me but the speed.
21. As an uploader, I want recordings held sideways to have readable pictures too, so that the way I hold my phone doesn't matter.
22. As an uploader with a low-resolution recording, I want its pictures not to be enlarged, so that they don't get larger without getting better.
23. As an uploader or admin, I want deleting an upload to delete its pictures too, so that nothing of it stays on the server.
24. As an admin, I want deleting the alliance to delete all pictures with it, so that nothing stays on the server.
25. As an alliance member, I want only members and admins of my alliance to be able to load the pictures, so that they are as private as the recordings.
26. As an alliance member, I want a deleted upload's pictures to stop showing in every browser, so that deleted really means deleted.
27. As the operator, I want the pictures made while a recording is read anyway, so that showing them costs the VPS no decoding.
28. As the operator, I want the OCR to go on reading the full-size frames, so that smaller pictures don't make the readings worse.
29. As the operator, I want the pictures to be small next to the recordings, so that the disk doesn't fill up because of them.
30. As the operator, I want the original recordings to stay, so that I can reproduce OCR errors and read the recordings again after a fix.
31. As the operator, I want pictures whose upload is gone to be cleaned up by themselves, so that a crash or a deletion at the wrong moment leaves nothing behind.
32. As the operator, I want a picture's file to be named after its recording and its time in it, so that I can find the files that belong together.
33. As the operator, I want a log line with the upload's ID when a picture couldn't be saved, so that I notice a full disk or wrong permissions.
34. As the operator, I want to install this with the usual deploy command and without any setup on the VPS, so that the update is as simple as the others.
35. As a developer of an API client, I want an address for the picture of a frame, described in the API contract, so that I can show it without decoding video.
36. As a developer of an API client, I want the boxes of a recording's readings in the pixels of that picture, so that I can draw them without knowing the recording's size.
37. As a developer of an API client, I want to download an original recording as before, so that existing uses of the API go on working.
38. As a developer, I want the fake backend to serve pictures of frames too, so that recordings can be tried out in the browser without the server.

## Implementation Decisions

### The pictures
- **Which frames:** those that at least one reading of the final result document has as its location, rejected readings included. Frames that were read but that no reading points to after merging get no picture.
- **Format:** JPEG at quality 60. The shorter side is at most 720 pixels, the longer one follows in proportion. A smaller frame is never enlarged. Downscaling averages the pixels (area interpolation), because text stays readable that way.
- **Constants, not settings.** Size and quality are constants of the worker. There are no new environment variables.
- **OCR reads the full-size frame,** as today. Only the saved picture is smaller.

### Files
- **Name:** `<observation id>_<frame_ms>ms.jpg`, in the alliance's folder next to the recording, which is `<observation id>.<ext>`. `frame_ms` is the value that the readings have. The uploaded file name isn't used: it isn't unique, it can contain any characters, and the media folder never builds paths from it.
- **No database record.** The name follows from the observation and `frame_ms`. There is no migration for the files.
- **Written whole or not at all:** a picture is written to a temporary file in the media folder's existing folder for these, under a name that the existing cleanup recognises, and then renamed into place. The server can read it: it runs as the same user, and the file permissions are those of the uploads.
- **Written before the job is completed,** so that an observation is never `done` while its pictures are still being written.
- **A repeated attempt,** or one by another worker that took the job over, writes the same names again and replaces what is there.
- **The worker never creates an alliance's folder.** If it is missing, the alliance was deleted meanwhile, and saving fails like any other failed save.

### Worker
- **The observation processor hands over the pictures together with the result document.** It holds the encoded pictures of the frames it has read in memory until merging has decided which are needed. With the limit of 150 frames this is about 20 MB at most. The video isn't decoded a third time.
- **The job loop writes them,** because it knows the media folder and the observation.
- **The boxes are converted to the picture's pixels** before the result document is stored, by the same factor as the picture, rounded, and kept inside the picture. For a frame that isn't made smaller they stay as they are. Boxes of screenshots don't change.
- **A picture that can't be made or saved doesn't fail the job.** The worker logs a warning with the job's usual IDs, goes on with the other pictures and completes the job. The observation itself gets no warning.
- **A job that fails saves no pictures.**

### Compose
- **The worker's media folder becomes writable.** It was read-only. This gives up a protection: a security hole in the video decoder could now change or delete uploads. It was accepted for its simplicity, because the data is game screenshots and the worker is only on internal networks. Server and worker already run as the same user, so nothing has to be set up on the host.

### API contract
- **New: `GET /observations/{oid}/frames/{frame_ms}`** returns the picture as `image/jpeg`.
  - Roles and the `?token=` parameter are as for the media operation, so that it works in `<img>`.
  - `404` when the alliance has no such observation, when the observation has no picture at that time, or when it is a screenshot. Whether a reading still points to the frame doesn't matter.
  - Caching is as for the media operation: private, checked with the server each time, with conditional requests answered by `304`. So an unchanged picture isn't downloaded again, and a deleted one stops showing.
- **New field `preview_url`** in the observation summary, and so in the observation too: the address of the picture of the earliest frame that a reading points to. It is null for screenshots, and for recordings that aren't read yet or have no reading with a frame. It comes from the readings, without looking at the disk, so the picture behind it can be missing.
- **The description of `bbox`** says for recordings that the pixels are those of the frame's saved picture. The same goes for the description in the shared result-document schema. Its structure doesn't change.
- **The media operation and `media_url` don't change.** Recordings can still be downloaded, with `Range`.
- The generated server code and the frontend's API types are regenerated.

### Server
- **The media store** learns the names of pictures: opening one, deleting those of an observation, and recognising leftover ones.
- **Deleting an observation** deletes its pictures after the commit, like its media file. What can't be deleted is left to the cleanup. Deleting an alliance removes its whole folder already.
- **The cleanup** treats pictures like uploaded files: it removes those over an hour old whose observation doesn't exist. This also covers an observation that was deleted while a worker was saving its pictures.
- **The metric of the stored uploads' size** goes on counting only the uploaded files.

### Web app
- **The media frame loads a picture, for recordings as for screenshots.** The code that loads a video, seeks in it and draws it on a canvas is removed, with its test helper. There is no fallback to the video.
- **The address** is built from the observation and the reading's `frame_ms`, with the token, where the media address is built today.
- **Only the frame shown is loaded.** Others aren't loaded in advance.
- **Whether a recording has pictures doesn't depend on `media_url`,** so that they can outlive the original if old recordings are ever deleted.
- **What the page says when there is no picture of a recording:**
  - waiting or being read: that the pictures come once the recording was read
  - read, but without a reading that has a frame, or failed: that there are no pictures of this recording
  - a picture that can't be loaded: "The picture is not available."

  Before, the page showed the start of the video in the first two cases. That goes away.
- **Upload lists:** a recording's small picture is its `preview_url`, loaded lazily like those of screenshots. Without one, or when it can't be loaded, it is the film icon. Screenshots keep loading their original image.

### Fake backend
- It serves the new operation and `preview_url`. Its recordings get pictures whose size matches the boxes of their readings. With that, recordings show the right frames in the mocked development mode too, where so far they always showed their first one.

### Documentation
- The READMEs of the worker, the server and the frontend, the main README where it describes the media folder or the addresses with a token, and the comments in the Compose file.

## Testing Decisions

- **Good tests check behaviour through the public seam only:** a file in and a result out of the worker, answers over HTTP, what a member sees in the app. They don't check how pictures are encoded or how boxes are converted internally.
- **No new seams.** The four existing ones cover everything:

1. **The worker: a media file in, the result out.** Prior art: the recording tests, which generate short videos from tracked screenshots, and the job loop tests against a real Postgres with a temporary media folder.
   - After a job, there is exactly one picture for each frame that a reading points to, with the expected name, and none for other frames that were read. A rejected reading's frame has one.
   - A picture is a JPEG with a shorter side of 720 pixels for a larger recording, upright and sideways. For a smaller recording it has the recording's size.
   - A picture shows the right frame: it resembles the still moment its reading comes from. Prior art: the existing comparison of frames with the stills they were made of.
   - A reading's box lies on its card in the picture, and inside the picture.
   - With a media folder that can't be written to, the job is still done, all readings are stored, and the log has a warning with the job's IDs.
   - A job that is done twice ends with the same pictures, and no temporary files are left.
   - A screenshot and an unreadable recording leave no pictures.
   - The existing check against a real recording's ground truth still passes, so the OCR didn't get worse.
2. **The server over HTTP** (in-process, real Postgres, temporary media folder). Prior art: the tests of serving media, deleting observations, the cleanup and the observation list. A worker is played by completing the job directly and putting a picture in the folder.
   - The picture is served with its content type, with the token in the header and in the address, and with `304` for an unchanged one.
   - `404` for another alliance's observation, an unknown time, a screenshot and a picture missing on the disk. `401` without a valid token. `400` for a time that isn't a number.
   - `preview_url` is the earliest frame with a reading, and null for screenshots, waiting recordings and recordings without readings.
   - Deleting the observation removes its pictures and no others. Deleting the alliance removes them as well.
   - The cleanup removes old pictures without an observation. It spares recent ones and those of existing observations.
   - Recordings are still served by the media operation. The existing tests stay.
3. **The whole web app against the fake backend.** Prior art: the upload detail, upload list and price source tests. The tests that used the stand-in for videos change to pictures.
   - A recording shows the picture of its first frame with readings, follows the selected reading and the chosen frame, and boxes the reading.
   - Only the pictures of the frames shown are asked for, and the original recording never is, on the detail page, in the price source and in the lists.
   - Each of the three messages without a picture, with the readings still there where there are any.
   - Once a waiting recording was read, its picture shows without a reload.
   - The lists show `preview_url`, or else the film icon.
4. **The Compose smoke test in CI.** Prior art: its run with a recording.
   - After the recording was read, the picture of one of its readings and its `preview_url` can be loaded and are JPEGs. This also shows that the worker may write to the real folder, and that the server can read what it wrote.

- **Checked by hand** after the update: the page of a recording on a real phone, and its traffic compared with the measurement above.

## Out of Scope

- **Making the OCR of recordings more reliable.** This is a topic of its own. The originals are kept for it.
- **Pictures for recordings that were read before.** There is no conversion and no command for it. See Further Notes.
- **Deleting original recordings** to free disk space, by age or after they were read.
- **Pictures of frames without readings,** for example to add a reading that the OCR missed.
- **Smaller pictures for screenshots,** in the lists or on their page.
- **Loading pictures in advance,** and other formats such as WebP. It gave smaller files in a test, but took about 25 times as long to encode.
- **Playing recordings** in the web app.
- **A separate writable folder for the pictures,** which would keep the uploads read-only for the worker.

## Further Notes

- **Recordings that were read before the update** have no pictures, so their page says "The picture is not available." They have to be deleted and uploaded again. Uploading alone isn't enough: the server recognises the same file as a duplicate and doesn't read it again. Deleting also removes corrections made to them. At the time of writing, there is only one such recording in production, and the operator does this by hand.
- **Going back to an earlier version** is possible. But recordings that were read by this version then have their boxes in the wrong place, because the earlier web app draws them on the full-size video. They would have to be uploaded again.
- **Installing:** the deploy command brings the changed Compose file along.
- **Why these values:** the tracked test screenshots were compared at several sizes and qualities. At 720 pixels and quality 60 they took 104 KB on average and 137 KB at most, and were hardly different from about 1000 pixels. At 540 pixels they were softer but readable (74 KB), and at 400 pixels small numbers became risky (39 KB at quality 45). Real recordings may differ, because video compression adds noise of its own.
- **What it costs the worker:** encoding a JPEG took about 4 ms per frame at full size on the development machine, next to a few hundred ms of OCR per frame. Making the picture smaller comes on top and wasn't measured.
- **Why not on demand:** cutting a single frame out of the measured recording took about 0.2 seconds of a CPU core on the development machine, and the VPS is expected to be 2 to 2.5 times slower. The server's image has no video decoder either.
- **The decisions were made in a grilling session.**
