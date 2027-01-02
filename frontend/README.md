# Frontend

The web app for alliance members: React 19, Vite, TypeScript, SCSS modules,
Radix UI primitives and wouter for routing. 
The Go server serves the built files from `/`, on the same origin as
the API (`/api/v1`): the server image runs `npm run build` and serves `dist/`,
and every route of the app can be loaded directly. How, and how it is
cached: "Web app" in [`../server/README.md`](../server/README.md).

## Access

There are no accounts: an alliance's link carries its token in the fragment
(`/#uwm_…` for members, `/#uwa_…` for admins).

- **Opening a link:** the app removes the token from the address bar at once,
  asks `GET /alliances` which alliance and role it has, and stores it. A
  member link replaces a stored admin link only after the user confirms.
  Pasting a link on the landing page does the same.
- **Local storage** holds the alliances (`uw.alliances`: ID, name, role, token,
  invalid), the active one's ID (`uw.activeAlliance`), and the uploads made from
  this device with their edit tokens (`uw.editTokens`). Only
  `src/access/tokenStore.ts` touches them. Other tabs follow through the
  `storage` event.
- **A 401** of the server marks the alliance invalid; one of something in front of it
  doesn't. The alliance stays stored, and the landing page
  tells the user to ask for the new link. A 401 to an edit token doesn't: it
  means that every upload the token covered was deleted.
- **Without an alliance whose link works**, every page except `/new` leads to
  the landing page (`/`). With one, `/` leads to `/prices`.
- **The API client** (`src/api/client.ts`) sends the token as
  `Authorization: Bearer …`. Only the addresses of pictures for `<img>`
  carry it as `?token=`, through `api.mediaUrl()` and `api.frameUrl()`. Error answers become an
  `ApiError`.

## Starting an alliance and the alliance page

- **`/new`** sends `POST /alliances` with `createAlliance()`, the only call without
  a token. The new admin link is stored and its alliance made active before the
  links are shown. Every other page starts afresh when the active alliance
  changes. `/new` doesn't (`PageOutlet` in `src/App.tsx`), or the links would
  be gone at once.
- **The links exist nowhere else**, so they are shown also when the device can't
  store them. An alliance that is ready only after the user left `/new` is
  stored, but the app stays with the alliance it shows.
- **A name** has 1 to 64 characters, counted as the server does: an emoji is one.
- **A `429`** tells the time of day to try again. The button stays usable, because
  the limit is per network, and a phone can change that.
- **`AllianceLink`** shows a link with Copy, and for the member link Share,
  where the browser has a share sheet. Copy needs https or localhost; elsewhere the
  link is selected, to be copied by hand.
- **`/alliance`** loads `GET /alliances` and `GET /coverage` through
  `useCycleData()`. "This device" comes from the token store alone, so an
  alliance can also be forgotten while the server can't be reached.
- **Uploads that can still be corrected** are those with an edit token here. An
  admin can correct the others too.

### For admins

The alliance page has more for an alliance whose stored role is admin.

- **The admin link** is made from the stored token, and hidden until Show.
- **Rotating the links** belongs to no page: `useRotation()` in `src/access/` does it,
  and `RotationPage` takes the place of every page until the user is done with
  the new links. The old links stop working before the answer is here, so a `401`
  to another request may mark the alliance invalid meanwhile. On a page of the
  alliance, that would take the new links away with it.
- **The new admin token** replaces the stored one as soon as it arrives, whatever page or
  alliance the user went on to. When it can't be stored, the links stay
  until the user says that they are saved.
- **Without a usable answer** nobody knows whether the links changed. Trying again
  is safe: if they did, it is a `401`. Then only another admin has the new
  admin link, or the server's operator makes one (`new-admin-link` in
  [`../server/README.md`](../server/README.md)).
- **Deleting the alliance** needs its name, typed as it reads: more or fewer spaces
  don't matter. Then it is forgotten on this device like with Forget, also when
  the answer got lost and trying again is a `401`.

## Market page

- **Filters and sort** live in the query string (`q`, `city`, `item`,
  `pct=95-105`, `sort=city-asc`), read and written only by
  `src/lib/marketView.ts`. The address follows a moment after the last change,
  because Safari limits how often a page may change it. Defaults are left out, and values that mean nothing
  are ignored.
- **Fresh data:** `useCycleData()` loads data of the current price cycle, and
  again when the cycle ends, when an upload of the alliance finished, and when
  the tab becomes visible with data older than a minute. A reload that fails is
  tried again every 30 seconds. Use it for every page
  that shows current prices.
- **"Upload finished"** is a message on the `uw.uploads` BroadcastChannel
  (`src/uploads/uploadEvents.ts`), sent by the tab that saw it first.
- **The CSV file** is fetched with the bearer header and then saved, so no link
  holds a token.
- **The source sheet** follows its price when the prices are reloaded, and
  closes when the price is gone after a reset. `useFollowed()` does this for
  whatever is open from a list that is loaded again.
- **Local storage:** `uw.welcomeDismissed` is set once the Welcome panel was
  dismissed.

## Uploads

`UploadsProvider` (`src/uploads/`) sits above the pages, so uploads go on while
the user navigates. Pages use it through `useUploads()`.

- **Sending** (`uploadQueue.ts`, one per alliance): one request after another,
  over `XMLHttpRequest` for the progress, each with at most 20 files. Files
  added together that are over 80 MB in total are sent in batches of at most
  50 MB, in their order; a file over 50 MB gets a request of its own. This keeps
  requests well under the server's limit of 100 MB. The sizes are in `sizes.ts`.
- **A file over 80 MB is sent in chunks,** whatever its type: a request to start,
  one for each chunk of the size that the server says, and one to complete it. It
  is one entry with one progress bar over all chunks. "Discard" gives
  up the unfinished upload on the server too, because their number is limited. If
  that call fails, nothing is shown: the upload expires.
- **When a large file is interrupted:** a chunk, or completing, is tried again by itself
  after 2, 5 and 15 seconds when the connection broke or the server answered with a
  `5xx`. The same goes for any answer that isn't from the server but from something in
  front of it, whatever its status. After the last try the sending
  stops, and "Retry" goes on with the first chunk that the server hasn't confirmed, or
  only completes the upload. When the upload has expired (`404`), the file is sent
  from the beginning without asking, but only once until the next "Retry". The upload
  is kept in memory only, so after a reload a file starts from the beginning.
- **When the answer to completing got lost,** completing again gives the same upload with
  a new edit token, so the uploader can still edit it. "Discard" deletes
  that upload. If this call fails too, the upload stays in the alliance's uploads, and only
  an admin can delete it.
- **When a request fails:** files that are too large together (`413`) are sent
  again in halves. A full queue (`429`) or a failed request stops the sending and keeps the files until
  the user retries or discards them. Only chunks and completing are retried by themselves.
- **Edit tokens:** each answer adds an entry to `uw.editTokens`: the alliance,
  the token, and the request's uploads with `editable`. Duplicates are not
  editable; a file this device uploaded before keeps its first entry. Uploads
  the server no longer has (a `404`, or missing from the list) are removed, and
  tokens without uploads with them.
- **Following them** (`myUploads.ts`): every tab loads this device's uploads
  once. While some are waiting or processing, one tab asks about those, every
  3 seconds, or every 15 when it is hidden, and sends what it learns to the
  others over the `uw.uploads` channel.
- **Which tab asks** (`leader.ts`): the one holding a Web Lock. When it closes,
  the browser gives the lock to another. A tab that becomes visible takes the
  lock, because phones suspend tabs in the background. Web Locks exist only on
  https and localhost; elsewhere every tab asks for itself.
- **Changing or deleting** an upload, also to cancel it, is done with the edit
  token that covers it, or else the admin token.
- **The language** an upload was read in is a badge after its status, here and on
  its page (`LanguageBadge`), with the name from `rules/rules.json`. A finished
  upload that shows only unknown screens has "No known screen" instead, and its
  page says that the game's language may not be supported. Uploads that aren't done
  have neither, nor does a recording without a frame to read.
- **Why an upload failed** isn't in the list's answer, so a failed row loads its
  upload.
- **The order** is the server's for every list: newest capture first, so a
  corrected capture time moves an upload. "My uploads" sorts the same way. In a
  row, the disputed readings and "from an earlier cycle" are bold.
- **The lists** are tabs: `?tab=all` and `?tab=review`; without
  `tab` it is "My uploads". `src/lib/uploadsView.ts` reads and writes the query
  string, with the filters of "All uploads" (`city`, `status`,
  `cycle=current`). Changing the tab adds a history entry, changing a filter
  doesn't.
- **The small picture** of a row is the original of a screenshot (`media_url`),
  and for a recording its first frame with readings (`preview_url`), a small JPEG.
  It is loaded when the row comes near the screen. Without one, or when it can't
  be loaded, the row has an icon. No page loads an original recording.
- **"Needs review"** has the uploads of the current price cycle with at least one
  reading that disagrees with the price or was rejected, and that nobody has edited.
  Warnings don't matter, and at a reset the list is empty. The server decides it
  (`needs_review=true`). Admins get those of the whole alliance, and members those
  that this device has an edit token for, in the open alliance.
- **The tab "Needs review"** is the last one, and only there when an upload needs a
  review, with their number in a red circle ("99+" above 99). A screen reader gets
  it in words, such as "3 uploads need review". A link to the tab opens it also
  with nothing to review. When the last upload is settled while it is open, it stays
  until another tab is opened.
- **The number and the list** of "Needs review" are the same data
  (`useUploadsToReview()`), so they always match. It is loaded when the page or the
  tab is opened, when an upload of this device finished, when one was corrected or
  deleted on this device (`upload-changed` on the `uw.uploads` channel, also from
  another browser tab), and when the price cycle ends, by `src/lib/cycles.ts`. Then it
  is loaded twice, because this device's clock may be ahead of the server's. If loading
  fails, what was there stays, and only the open list says so when it has never
  been loaded. For admins a page has 100 uploads, one more than the number shows.
  Members get all of theirs at once, asked for with at most 200 IDs per request.
- **"All uploads"** (`AllianceUploads`) loads a page of 50 at a time. It is loaded
  again, with as many rows as before (at most 200), when files were uploaded here or
  an upload of this device finished. Only this device's uploads are followed in it.
  What other members do shows when a list is opened again.
- **Cancel** asks for the upload's status first: a list may be out of date, and
  deleting a finished upload would delete its readings. If it is finished right
  after that, the server refuses to delete it, and Cancel asks again.
- **`mayEditAs(id)`** tells whether this device may change an upload: as its
  uploader ("Yours"), or else as an admin ("Editable").

## Upload detail

`/uploads/:id` shows an upload's media next to its readings. `useUpload()`
loads it.

- **The selected reading** is `?reading=` in the address. Opening such a link
  scrolls to the reading. Selecting another one replaces the address, so Back
  leaves the page.
- **Selecting** a reading in the list boxes it on the media, and tapping a box
  selects its reading and scrolls to it. On a phone the media is above the list,
  so selecting in the list scrolls back up to it. From `lg` it stays in view.
- **A reading's places** (`locations`) are the frames and the boxes in them where
  its good can be seen. Those with `matches` are where its values were read. The
  worker keeps only few frames of a recording, and a good has a place on each of
  them where it was recognised. It is outlined and counted on all of these.
- **A dashed outline** is a place that doesn't match: the values are from another
  frame, because they changed, or because the card is covered, cut off or misread
  here. All others are solid, also in the source sheet. When a dashed one is
  selected, its label has the reading's values and "Read at …", a button that
  opens the first matching place. The names of dashed outlines and of their times
  say "values from another frame" to assistive technology.
- **The list** of a recording has one card per reading, in a group per city. The
  cities are in the order of their first reading, and the readings in the order
  of the API, which is that of the recording. After the cities come "City not
  recognised" and "Added by hand". The groups go by the saved city, so a card
  doesn't move while its city is being edited. A screenshot has one list without
  groups.
- **The times on a card** are those of its reading's frames, also while it is being
  edited. Each is a button that selects the reading and opens that frame. Those of
  dashed places look weaker.
- **The frame shown** of a recording is the page's own state (`useShownFrame()` in
  `src/lib/useShownFrame.ts`) and isn't in the address. At first it is the first
  matching place of the reading in `?reading=`, or else the first frame with
  readings. Selecting a card leaves it as it is if the reading has a matching
  place on it, and goes to the first matching place otherwise. Tapping a box
  never changes it. Choosing a frame below the picture only opens it: it neither
  selects a reading nor scrolls the list.
- **The picture of a frame** is a small JPEG that the worker saved
  (`GET /observations/{oid}/frames/{frame_ms}`), and the boxes are in its pixels.
  Only the picture of the frame shown is loaded, and never the recording itself,
  so it doesn't matter whether the browser could play it, or whether there is a
  `media_url`.
- **Without a picture** the page says why: the recording wasn't read yet, no
  reading has a frame, or the picture can't be loaded. The readings stay.
- **A reading without places** was added by hand. It has no box and no times.
- **An upload that isn't finished** is loaded again when this device's uploads
  tell that its status changed. Others have "Check again".
- `MediaFrame` draws the picture with its boxes, here and in the source sheet.
  `src/lib/readings.ts` has what both need to know about a reading.

### Correcting an upload

Its uploader and admins have "Delete upload" next to the file name (only its
trash icon on a phone), and Edit and Delete in the top right corner of each
reading's card, where they stay in view while the list scrolls.

- **Editing starts** with the first Edit or Delete of a card, the pencil next to
  the capture time, or "Add a missing reading", and lasts until the changes are
  saved or discarded with the bar at the bottom. Edit opens only the inputs of
  its own card. Delete strikes the card through, and Restore brings it back as
  it was: open or not. A button that goes away leaves the focus on what took
  its place. "Delete upload" waits while there are unsaved changes.
- **A new price brings its percentage along** (`withValue()` in
  `src/lib/draft.ts`): the percentage the game would show for it, as far as known
  (`percentOf()` in `src/lib/rules.ts`, from the base prices of the shared rules
  file). It can still be changed by hand: at an exact half of a percent, the
  server accepts both percentages beside it. A percentage fits several prices,
  so nothing follows a new percentage.

- **The draft** (`src/lib/draft.ts`) holds what isn't saved: changed inputs,
  confirmed, deleted and added readings, and a new capture time. An input with its saved
  value again is no change. `useUploadEditor()` keeps the draft and saves it
  with one `PATCH`; the answer replaces the page.
- **"Confirm values"** says that a reading which disagrees with the price is right
  as it is. It is in the corner with Delete while the upload is edited, also on cards
  that aren't open, for readings in conflict that nobody has edited. Rejected ones are
  corrected or deleted. It is a change of the draft like the others, and Undo takes it
  back. It is saved as an update with all the values that the reading already has. Its
  price then wins by the server's rules for edited readings, and the upload with the
  other price needs a review instead. If it is refused, its card opens to show why.
  While a value of the reading is changed as well, there is no button, and only that
  value is sent: an ordinary correction.
- **"Checked by uploader"** or "Checked by admin" is the badge of an edited reading on
  its card, because the API doesn't tell whether it was corrected or confirmed. One
  added by hand has "Last changed by …".
- **Errors** of a `400` or `422` go to their field by their pointer, through the
  order of the entries that were sent. Only missing values are checked before
  sending: the rules are the server's.
- **Saving sends the `version`** of the upload that the changes were made on, also
  when the page has loaded a newer one since. Deleting sends the one that the question
  was about. When someone else changed it meanwhile, the server refuses with a `409`
  (`isOutdated()` in `src/api/client.ts`). The page then loads the upload again, and
  `merge()` in `src/lib/merge.ts` brings the draft to the new state. A toast says what
  is different, with "Save again" if changes are left. Nothing is sent by itself.
- **"Changed meanwhile"** marks what someone else changed, until the page is left or
  loaded again. Where both changed the same reading, whichever of its fields, the
  saved state is shown. A note says what one had wanted, and "Use mine" puts that
  into the draft again. Where both did the same, it counts as saved.
- **Without an answer** to the `PATCH`, the changes may have been saved. Saving again
  is safe: if they arrived, the version is outdated, and the merge finds them saved.
- **Any other `409`** means that the upload is being processed again. It drops the
  draft, because the readings will be other ones.
- **The warning about another price cycle** needs the reset times, which the API
  doesn't have. `src/lib/cycles.ts` repeats the server's default of
  `PRICE_RESET_TIMES_UTC`, so change both. "Needs review" uses them too, to load
  its list again when the cycle ends.
- **Leaving with unsaved changes** asks first. A page says that it has some with
  `useUnsavedChanges()`. `LeaveGuard` then holds back links, `navigate()`, Back
  and Forward, and closing the tab. What leaves a page in another way, such as
  switching the alliance, goes through `useLeave()`. Two ways aren't held back:
  another tab that switches the alliance, and opening an alliance's link in the
  same tab.
- **Many inputs:** a recording can have over a hundred readings, so city and good
  are the browser's own selects, and a `ReadingCard` or `ReadingEditor` renders
  only when its own props change. Keep the functions they get stable.

## Routes

`/routes` asks `GET /routes` for the best trade routes. "Best routes" start
anywhere; "Next move" starts in the city the user is in, with the goods on board.

- **Sailings, at most:** 1 to 10, 2 on "Best routes" and 1 on "Next move" by
  default. A number box between "Fewer sailings" (−) and "More sailings" (+),
  which stop at the limits; the arrow keys step it too. Any digits may be typed:
  on leaving the box or asking for routes they are brought into 1–10, and an
  empty box goes back to the tab's default. It never shows an error. A link's
  `legs` outside 1–10 is the tab's default.
- **Calculation mode:** both tabs ask how a city's stock limits purchases, sent
  as `stock`. "No stock limit" (`ignore`) checks no stock, only the capacity, and
  its line under the control warns in the warning colour that the cities may not
  have that much for sale. "Current stock" (`current`, the default) buys at most
  the stock last seen, less what the route already bought of that good in that
  city on earlier visits. "Restocked" (`restock`) buys up to the highest stock seen
  this cycle at every visit, as if a restock ticket were used each time. In every
  mode a good is bought only where its stock is known. When no trade gains
  anything, the page names what limits buying in the mode. When the server's
  search ran out of time (`searched_legs` below the sailings asked for), a line
  in the warning colour above the routes says so, and how many sailings they
  have at most.
- **The address holds the question** the routes answer, so a link to it gives
  the same ones: `capacity`, `legs`, `stock=ignore` or `stock=restock` (an unknown
  value, or none, is Current stock; `use_stock` isn't read), and for "Next move"
  `tab=next`, `from` and one `items=<good>:<quantity>` per good. Defaults are left
  out. A link with `from` is a "Next move" also without `tab`. Inputs get into
  the address with "Find routes", each question as a history entry.
  `src/lib/analyzerView.ts` reads, checks and writes it.
- **Nothing is kept on the device:** what the form shows comes from the address
  alone, and from what was typed since. `/routes` without a question is an empty
  form with the tab's default sailings and Current stock. On load, the app
  removes `uw.ship`, where an older version kept the user's ship.
- **Switching tabs** carries over the capacity and calculation mode, asked with
  or only typed, and resets sailings to the new tab's default. The start city and
  goods on board stay behind. Nothing is asked until "Find routes".
- **Too heavy, or more than 8 goods:** shown at once, and not sent. If the server
  still refuses the goods (a `422`), its reason shows at the same place.
- **The routes** stay fresh like prices do, through `useCycleData()`. They are
  loaded together with the prices, because a trade has no source of its own: its
  price opens the source of the current price of that city and good.
- **Crate and coin:** a trade line marks the number of units with a pile of crates,
  and the price and the total with a gold coin. Screen readers hear "120 units at 412 each,
  49,440" instead. `QuantityAndPrice` has this notation; use it wherever a quantity
  stands next to a price.
- **Route preview:** "Show on map" on a route card opens a dialog with the route on the map
  (`RoutePreview`, with `RouteLayer` on the `WorldMap`). It isn't in the address. `src/lib/routeMap.ts`
  has the arcs and the view it opens with:
  - Every arc is bent to the left of the way it goes, so there and back are two arcs. The same
    sailing made again is bent further. Near the edge of the map, arcs are flatter, so that
    their numbers stay on it.
  - It opens as near as the whole route fits, with room for the names. Where the route is too long for
    that, as on a phone, the margin gets smaller first, and then the map shows the start and as many of the first
    stops as fit.
  - The route's cities have names at every detail level, the others never.
  - Each arc's label has what the hold carries on that sailing: the goods to buy, in the server's order (never sort
    them: bought in that order, each as many as fit, they give the route's quantities), and on "Next move" the goods
    already on board that are still carried, muted and without a price. `sailingsOf()` in `src/lib/analyzerView.ts` works it out.
    A stop's sales of a good add up what was bought for it and what was on board before, so it subtracts the first. With an
    empty hold, the arc is dashed and says "Sailing empty".
  - The labels are on the arcs at the detail levels `full` and `small`. With less room, the arcs have only their
    numbers, and the labels are in a list under the map. The list is always in the page, visually hidden while the labels are on the
    arcs: screen readers hear the sailings from it alone. On a phone the map leaves room for the list also while that is
    hidden. If the map grew then, its size would change the detail level, and that the size again.
  - It follows its route when the routes are loaded again, by the route's cities (`routeKey()`). When the route is
    gone, it closes, and the focus goes to the route list, or to the message in its place.

## Map

`/map` shows the 40 cities on a drawing of our own in the shape of the in-game map, loaded
with `GET /coverage` and `GET /prices` through `useCycleData()`. `?item=` in the address is the chosen good.

- **Frame and layer:** `WorldMap` is the frame: the coastline, pan, zoom, the zoom buttons and the
  detail level. What is on the map is the layer its caller puts inside, here `PriceMarkers`. `onDetail` tells the caller the detail level. A layer
  places HTML elements with `useMapFrame()` (`src/lib/mapFrame.ts`), and draws SVG shapes in map units
  inside a `MapDrawing`. `start` sets another start view, which "Reset view" returns to. With `fill`, the
  map fills the element around it instead of having the map's proportions.
- **How a city is marked** (`markCity()` in `src/lib/mapView.ts`): by the %
  of its cheapest good with `current_stock > 0`, or of the chosen good, in stock or
  not. A city without such a price has a light badge with a `?`. One that has prices, but
  nothing known to be in stock, has a `–`. Disputed prices give the badge a striped edge.
- **`src/lib/cityFacts.ts`** has each city's place on the in-game map, the side its name is
  on, and its specialty good (the table in [`../README.md`](../README.md)).
- **The drawing**, `src/assets/coastline.svg`, has only shapes. The page draws
  them with `<use>` and colours them from the theme (`color-map-…`).
  `scripts/trace-coastline.py` traces them from a picture of the in-game map, which is
  the game's art and stays out of the repository. Where ships, towns and names cover the coast,
  the script has it drawn by hand.
- **Names on `/map` show all at once or not at all** (`detailAt()` in `src/lib/mapViewport.ts`). With
  less room, first badges and names get smaller, then the badge becomes a diamond without the %, then all
  names are hidden. `src/lib/mapNames.test.ts` checks that no name covers another one or a
  marker at any zoom, and no marker the % of another one. It knows the sizes from the style sheet and the widths of the names, so change
  it with them.
- **Size:** the frame is at least 380px high, but never higher than the space below the header,
  and the map always fills it. On a phone it starts with all but the Americas in view.
- **Pan and zoom** (`src/lib/usePanZoom.ts`, `src/lib/mapViewport.ts`): while the map can't
  move up or down, swiping that way scrolls the page. jsdom has no layout, so try
  changes here in a browser, with touch too.
- **The city panel** isn't modal: the map stays usable next to it, or above it on a phone.

## Commands

```sh
npm install
npm run dev           # the app, with /api proxied to a running stack
npm run dev:mock      # the app against the fake backend, no stack needed
npm test              # Vitest, once (npm run test:watch to keep watching)
npm run typecheck
npm run check:styles  # fails on raw values in component styles
npm run build         # into dist/
npm run gen:api       # regenerate src/api/schema.d.ts from ../api/openapi.yaml
```

- **`npm run dev`** proxies `/api` to `https://localhost`, the Compose stack
  started with `DOMAIN=localhost`. Its certificate comes from Caddy's own CA,
  so the proxy doesn't check it. To use another stack, set
  `API_PROXY_TARGET`, in the environment or in `frontend/.env.local` (not
  checked in):

  ```sh
  API_PROXY_TARGET=http://localhost:8080 npm run dev
  ```

- **`npm run dev:mock`** runs the fake backend in the browser (a Mock Service
  Worker). The browser console prints a member link and an admin link of the
  seeded alliance, and a member link of a second one without uploads.

CI runs the typecheck, the style check, the tests and the build. It fails
when `src/api/schema.d.ts` differs from a fresh `npm run gen:api`, so run it
and commit the result after changing the contract.

A pre-commit hook checks the same for the staged files, before CI does, and also
the server's code generated from the contract. It only runs when the contract or
generated code is staged. A change to the contract needs both `npm install` and
Go. Switch it on once per clone:

```sh
git config core.hooksPath .githooks
```

## Layout

- `src/App.tsx`: the shell. The AppBar, and the routes inside one error
  boundary. On load it removes what older versions left in local storage. The router itself is in `src/components/LeaveGuard.tsx`.
- `src/pages/`: one component per page.
- `src/components/`: the shared components.
- `src/lib/`: formatting, sorting, game-rule, price-cycle and reading helpers, the
  draft of an upload's changes and its merge with those of others, the URL state of the market, uploads, routes and map pages,
  the map's cities and viewport, a route's cargo, arcs and view on it, and hooks for loading data.
- `src/uploads/`: sending files, following this device's uploads, loading lists and
  those that need a review, loading one and editing it, what the tabs tell each other about them, and how each status is shown.
- `src/access/`: alliance links and their rotation, the token store, and `useAccess()`.
- `src/api/`: the API client and the types generated from the contract.
- `src/fake/`: the fake backend (see below).
- `src/test/`: the test setup and `renderApp()`.

## Tests

Tests drive the whole app the way a user does. Each renders the app at a URL
in jsdom with `renderApp(url)`, and checks only what a user or the server
could see: the page, local storage, and the HTTP requests that went out. They
never reach into component state, hooks or module internals, so they survive
refactoring. There are two exceptions. `src/chunkedUploads.test.tsx` replaces the sizes in
`src/uploads/sizes.ts`, so that no test needs a large file. And because jsdom has no layout,
`src/lib/mapNames.test.ts` works out where the names on the map are. For the same reason,
the map's tests give its frame a size (`src/test/mapFrame.ts`) and read which detail it chose from `data-detail`.
The drawing is hidden from screen readers, so the route preview's tests read from the SVG which part of the map is in
view and where arrows end, and find arcs and the dots off the route by `data-arc`, `data-arrowhead` and `data-off-route`. `data-leg` is the number or
label of an arc, `data-empty` marks a dashed arc, and `data-hidden` the list of the sailings while it is visually hidden.
On the picture of an upload, `data-dashed` marks a dashed outline.

`spoken()` in `src/test/spoken.ts` gives what a screen reader says for an element, and
`withIcons()` its text with the names of its icons, from `data-icon`.

The fake backend (`src/fake/`) answers every API call. Mock Service Worker
intercepts `fetch` and `XMLHttpRequest`, and the handlers answer from
in-memory state that follows `api/openapi.yaml`: tokens and roles, problem+json
errors, cycles and consensus. A request no handler answers fails the test.

- It is seeded with two alliances (`SEED` in `src/fake/seed.ts` has their
  tokens). The first has the worker's real OCR results for tracked test media in
  `worker/tests/imgs`, one of them in German, one in Spanish and the others in English, and for `src/fake/fixtures/sell_goods.jpg`,
  a frame of the recording without a known screen.
  `src/fake/fixtures/generate_fixtures.py` writes them,
  and the worker's pictures of the recording's frames (`src/fake/fixtures/frames/`).
  Many goods of the recording are on two or more frames. Some of these places
  don't match, e.g. that of Carpets in Basrah at 0:02.7.
  All these uploads are captured in the current cycle. Among them are one with a disagreement
  (Pearls in Boston, at 795 instead of 813) and rejected readings, one with rejected readings but no disagreement, and one with only warnings.
  One more (`SEED_EARLIER`) is from the cycle before, with rejected readings.
  Every recording that is uploaded to the fake gets the readings and pictures of this one.
- It has a controllable clock: `backend.clock.set(…)` and
  `backend.clock.advance(ms)`. It also follows the system time, so
  `vi.setSystemTime` moves it too.
- To set up a situation the API can't create, a test may change
  `backend.state` directly before it acts (e.g. remove a token, as a rotation
  would). Tests never read it to check results: they check the page, local
  storage and the requests.
- For what the state can't express, such as a network failure, a delayed answer, or
  routes whose prices are gone, a test puts its own handler in front of `backend.handlers`.
- It has the endpoints the pages use so far: alliance (reading, creating with
  the limit per hour in `backend.state.limits`, rotating the links, and deleting), prices (also as CSV),
  uploads (also in chunks), the observations list (filters `id`, `city`, `item`, `status`,
  `cycle` and `needs_review`, and paging), one observation, changing and deleting
  one, media, the pictures of a recording's frames, routes, and coverage (only as JSON). Each new page extends it.
- Its routes (`src/fake/routes.ts`) follow the rules of the contract, but come from
  a simpler search than the server's. They are the same for the same prices, not
  always the best ones.
- `setMarket()` in `src/test/market.ts` replaces the seeded prices with a few
  that a test can work out by hand, each with its stock and, when it was higher
  earlier in the cycle, its highest stock.
- Uploaded files are checked by their bytes, as on the server, and read one
  after another as the clock moves on. A file with "fail" in its name fails.
  `backend.state.limits` holds the size limits, the queue caps, and how many unfinished
  uploads there may be and when they expire. `src/test/files.ts`
  makes files that pass the checks.
- jsdom loads no images. `loadImages()` in `src/test/images.ts` lets them load, so that
  a test can see the screenshot or the picture of a frame.
- No test needs a large file. `src/chunkedUploads.test.tsx` replaces `src/uploads/sizes.ts`
  with sizes a million times smaller, and lowers `backend.state.limits.chunkBytes`.
- `src/fake/backend.test.ts` checks the fake itself against the contract, over
  `fetch` and XHR only, so that app tests can trust its answers. Extend it
  with each new endpoint.

## Styling rules

- Only the ledger theme exists. `src/styles/themes/_ledger.scss` is a map that
  must define every key in `themes/_contract.scss`, checked at compile time. It
  becomes CSS custom properties under `[data-theme='ledger']`, which
  `index.html` always sets.
- Raw values (colours, font names, radii, shadows, lengths) live only in the
  theme file and in `src/styles/tokens/`.
- `src/styles/tokens/`: the semantic SCSS variables components use
  (`$color-text`, `$space-4`, `$font-size-md`, …) and the text mixins
  (`text-display`, `text-body`, `text-label`, `text-data`).
- `src/styles/_mixins.scss`: breakpoints (`bp-up('sm' | 'md' | 'lg')`), the
  focus ring, and surfaces.
- Icons are lines in the colour of the text around them. `crate` and `coin` are filled as well,
  with a colour of the theme (`FILLS` in `src/components/Icon.tsx`).
- Component styles (`*.module.scss`) start with `@use '@/styles' as *;` and
  use only tokens and mixins. `npm run check:styles` fails on raw colours and
  lengths in them.
- A new visual need, such as a new colour, is added as a theme contract key
  first, then given a value in `_ledger.scss` and a token.
- Styles are written for phones first, then extended upwards with `bp-up`.
- The app must work under a strict Content-Security-Policy: no inline
  scripts and no `data:` URLs. The build never inlines assets.
