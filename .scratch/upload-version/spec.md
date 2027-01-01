# Spec: A change needs the newest version of an upload

Status: done

## Problem Statement

Two people can change the same upload at the same time: its uploader, and any admin. Each change is stored as a whole, but the server never checks whether it was made on an outdated page. So the later one silently overwrites or deletes what the earlier one did, and a missing reading can be added twice. "Cancel" can delete an upload that was read in the meantime.

## Solution

Each upload has a version. Saving and deleting are only possible with the newest one. Otherwise nothing is changed, and the page shows what is different now.

## Decisions

### Server and database

- **One version per upload,** a whole number from 1. Readings have none. Nothing else needs one: links, alliances, jobs and chunked uploads were looked at.
- **It goes up** with every edit, and when the worker finishes an upload, read or failed. Not when it starts to read: "Cancel" is still fine then.
- **Saving and deleting need it,** as the required parameter `version` in the address. A missing one is a `400`.
- **An outdated one is refused** with `409` and the type `/problems/outdated-version`. Nothing is changed. The server compares it in the same transaction, while it holds the lock on the upload.
- **Reading an upload** returns its `version`. The list doesn't have it.
- **Giving up an upload in chunks** is the exception: if it was accepted already, it is deleted whatever its version is, because its client never learned of it.
- **A trigger** raises it when an upload is finished, so that the worker's functions don't have to be copied.
- Going back to an earlier server version still works. Edits made then don't raise the version.
- A page that was open during the installation has to be loaded again before it can save or delete.

### When saving is refused

- **The page loads the upload again and shows both:** the saved state, and the changes that aren't saved yet.
- **"Changed meanwhile"** marks each reading that was changed or added, and the capture time. The marks stay until the page is left or loaded again.
- **A toast** says how many readings were changed, added and deleted, but not by whom. It has "Save again", if there are changes left to save, and an X. With the X, one goes on editing.
- **Both changed the same reading:** the saved state wins at first. A note says what one had wanted, and "Use mine" makes it an unsaved change again. This counts per reading, not per field. What "Use mine" enters is what one had changed; a price and its percentage always together.

| You | Meanwhile | Shown | "Use mine" |
|---|---|---|---|
| Confirm a reading | corrected | The correction, and the confirmed values | Enters them as a correction |
| Delete a reading | corrected | The correction, and that you wanted to delete it | Marks it for deletion again |
| Correct or confirm a reading | deleted | It is gone; the toast names it | None |
| Change the capture time | changed | The saved time, and yours | Enters yours |
| Add a reading | the same good in the same city was added | The saved one, and your values | Enters them as a correction of it |

- **A change belongs to the version it was made on.** Saving sends that one, also when the page has loaded a newer one since.
- **Both did the same:** that counts as saved, and isn't marked. So a save whose answer got lost can just be sent again.

### When deleting is refused

- **"Delete upload":** the page shows the saved state with its marks, and a toast that only has the X. Deleting again goes through the usual question.
- **An upload that was finished meanwhile** isn't deleted either. All its readings are new then, so none is marked.
- **"Cancel":** the row says that the upload was finished before it could be cancelled, as before.
- An upload that is already gone counts as deleted, as before.

## Testing Decisions

No new seams: the server over HTTP with a real Postgres, and the whole web app against the fake backend, which follows the same rule.

## Out of Scope

- Showing other people's changes live. One learns of them when saving.
- Versions for other data.
- A transition for pages that are open during the installation.
