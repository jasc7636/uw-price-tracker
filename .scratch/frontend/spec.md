# Spec: Web app (frontend)

Status: ready-for-agent

## Problem Statement

My alliance's prices are collected by the server and the OCR worker. There is no web app, though: members can only reach them through raw API calls. Nobody can upload a screenshot from their phone, see whether it was read correctly, or fix it when the OCR got it wrong. Nobody can look up what a good costs across cities, plan a route, or see which cities still need a screenshot this cycle. Founding an alliance means typing a `curl` command. Managing it (sharing the member link, rotating leaked links) also has no UI.

A visual design prototype exists. It has the "ledger" direction (parchment, iron-gall ink, brass), a token-based style system, and a working prices page with a source sheet that shows the screenshot a price was read from. It runs against a mock API and covers only one page.

Data lineage is the core of trust here. OCR makes mistakes, so every value a member sees must lead back to the reading it came from and to the image or video frame that reading was taken from. Members play on phones, so the app must work well on a phone first.

## Solution

A web app in the ledger style, built on the prototype's stack and components. The Go server serves it on the same origin as the API. It has:

- **A landing page** for people without a link. They can paste a link, or start a new alliance.
- **A market page:** the prototype's price list, made real. It has filters in the URL, a CSV download, and a source sheet that also shows disagreeing readings for disputed prices.
- **Uploads:**
  - upload screenshots and screen recordings, with progress, duplicate and rejection messages, and handling for a full queue
  - follow each upload through waiting, processing and done or failed
  - cancel uploads that are still waiting or processing
  - an admin review queue
- **An upload detail page:**
  - the media next to its readings; selecting one highlights the other
  - an editor for the uploader and for admins: correct, add and delete readings, correct the capture time, delete the upload
- **An analyzer:**
  - "Best routes" from anywhere
  - "Next move" from a start city with goods on board
  - every trade price links to its source
- **A map:** our own coastline map in the ledger style. Each city marker shows whether there is data this cycle, and the cheapest good that is in stock, or a selected good's price %. Tapping a city opens its prices.
- **Alliance pages:** a creation form that shows both links once, and an alliance page with the cycle stats, the member link and this device's stored alliances. Admins also get the admin link, link rotation and alliance deletion.

Alliance tokens and edit tokens are kept in local storage, survive restarts and are shared between tabs. Several alliances can be stored on one device, with one active at a time.

The server gets three small changes:

- it serves the web app
- a fix to the route engine, so it only buys goods known to be sold in a city
- an operator command that issues a new admin link

The database schema doesn't change.

## User Stories

### Access and tokens

1. As a member, I want to open my alliance's member link and be inside the app right away, so that joining takes no effort.
2. As a member, I want the token removed from the address bar once the app has read it, so that it doesn't leak through screenshots or shared browser history.
3. As a member, I want the app to remember my alliance after I close the browser, so that I don't need the link again on every visit.
4. As a member with several tabs open, I want all tabs to use the same alliance and token, so that switching or receiving a new token in one tab applies everywhere.
5. As a member of two alliances, I want both stored on my device and a switcher to change the active one, so that opening a second alliance's link doesn't sign me out of the first.
6. As an admin, I want opening my admin link to upgrade the stored member token of that alliance, so that I get admin rights on this device.
7. As an admin, I want opening a member link not to silently downgrade my stored admin token, so that I don't lose admin rights by clicking the wrong link.
8. As a member whose link was rotated, I want the app to tell me the link no longer works and to ask my admin for the new one, so that I understand what happened instead of seeing broken pages.
9. As a member using a borrowed device, I want to forget an alliance on this device, so that the next person can't use my link.
10. As a member who forgets an alliance, I want to be warned that my corrections to my uploads won't be possible afterwards, so that I don't lose that ability by accident.
11. As a visitor without a link, I want a short explanation of what the site does and how to get in, so that I know what to do.
12. As a member whose chat app opened the link in an in-app browser, I want to paste the link or token into the landing page, so that I can get in from my normal browser.
13. As a visitor, I want to start a new alliance from the landing page, so that I can set one up without help.

### Market prices

14. As a member, I want to see this cycle's price of every good in every city, so that I know where to buy and sell.
15. As a member, I want each price shown as a percentage of the base price with a colour (green ≤ 95 %, brown in between, rust ≥ 105 %), so that cheap and dear goods stand out at a glance.
16. As a member, I want to search, filter by city, filter by good and narrow the % range, so that I find the prices I need quickly.
17. As a member, I want to sort by good, city or %, so that I can rank the prices.
18. As a member, I want my filters and sort kept in the URL, so that reloading keeps them and I can share the exact view.
19. As a member, I want to see the stock and what it weighs, and a clear "sold out", so that I know how much I can buy.
20. As a member, I want prices with unknown stock marked as "stock unknown", so that I don't take them for goods I can buy.
21. As a member, I want disputed and corrected prices flagged, so that I know which prices to double-check.
22. As a member, I want to open any price and see the screenshot or video frame it was read from, with the reading boxed, so that I can check it myself.
23. As a member, I want to see which reading set the price, the current stock and the highest stock, when they come from different uploads, so that each value's origin is clear.
24. As a member, I want to open the source at full size, so that I can read the original on a phone.
25. As a member, I want to see the OCR text, confidence, status and warnings of the source reading, so that I can judge how reliable it is.
26. As a member looking at a disputed price, I want to see every reading of that price this cycle, including the ones that disagree, each with its value and its boxed frame, so that I can see what the dispute is about.
27. As a member, I want to jump from a source to the upload it belongs to, with that reading selected, so that I can correct it there if I'm allowed to.
28. As a member, I want to know until when the prices are valid and how long until the next reset, so that I don't plan with prices that are about to go away.
29. As a member, I want the page to reload by itself when the cycle resets, when one of my uploads finishes, and when I come back to the tab after a while, so that I never look at stale prices.
30. As a member, I want to download the current prices as CSV, so that I can use them in a spreadsheet.
31. As a new member, I want a short welcome explaining where prices come from, which stays dismissed once I close it, so that it helps once and then gets out of the way.

### Uploading

32. As a member on a phone, I want to pick screenshots and screen recordings from my gallery, several at once, so that uploading is quick.
33. As a member on a desktop, I want to drag files onto the page or paste a screenshot, so that I don't have to save it first.
34. As a member, I want to upload more than 20 files in one go, with the app splitting them into requests by itself, so that I don't have to count.
35. As a member, I want to see upload progress per batch, so that I know a large video is still sending.
36. As a member, I want to keep using the app while my files upload, so that I don't have to wait on the upload page.
37. As a member, I want to be asked before closing the tab during an upload, so that I don't cancel it by accident.
38. As a member, I want to be told when a file was already uploaded, with a link to the existing upload, so that I don't wonder why nothing new appeared.
39. As a member, I want to be told in plain words why a file was rejected (wrong type, too large, video too long, unreadable), so that I can fix it.
40. As a member, I want to be told when the queue is full and how long to wait, with a retry button counting down, so that I can try again at the right time without retyping anything.
41. As a member, I want my uploads to move from waiting to processing to done or failed without reloading, so that I know when my prices are in.
42. As a member with several tabs open, I want status updates without each tab polling the server, so that the app doesn't put needless load on it.
43. As a member, I want to cancel an upload that is still waiting or processing, so that a wrong file doesn't get read.
44. As a member, I want to see why an upload failed, so that I know whether to try again.

### Upload lists

45. As a member, I want a list of my own uploads on this device, so that I can find and check them.
46. As a member, I want a list of all the alliance's uploads, newest first, so that I can see what others uploaded.
47. As a member, I want to filter all uploads by city, status and cycle, so that I can find a specific one.
48. As an admin, I want a "Needs review" list of uploads with rejected, disputed or warned readings, so that I can fix the OCR's mistakes where they are.
49. As a member, I want each upload row to show a thumbnail, file name, status, upload and capture time, cities and reading counts (current, disputed, rejected, warnings), so that I can judge it without opening it.
50. As a member, I want the uploads I can edit marked as mine, so that I know where I can make corrections.

### Upload detail and correcting

51. As a member, I want to open an upload and see its media next to all the readings taken from it, so that I can check the OCR's work.
52. As a member, I want selecting a reading to box it on the media, and tapping a box to select its reading, so that I can move between values and pixels both ways.
53. As a member looking at a video upload, I want the media to jump to the frame of the selected reading, so that I see exactly where it was read.
54. As a member, I want rejected readings shown with their reason, and expired readings shown as from an earlier cycle, so that I understand why they don't count.
55. As a member, I want a collapsed details section with processing time and OCR engines, so that the full origin is there when I want it.
56. As an uploader, I want to correct a reading's city, good, price, % and stock, so that a misread doesn't spoil the alliance's prices.
57. As an admin, I want to correct any upload, so that I can fix mistakes without the uploader.
58. As an editor, I want to see what the OCR read (text and confidence) next to each field I edit, so that I know what I'm correcting.
59. As an editor, I want to delete a reading that shouldn't exist, so that wrong values don't count.
60. As an editor, I want to add a reading the OCR missed, so that the price for it counts too.
61. As an editor, I want to correct the upload's capture time, and be warned when that moves its readings into another cycle, so that old screenshots don't pass as current.
62. As an editor, I want to make several changes and save them all at once, with changed fields highlighted and a count of changes, so that I can review before saving and prices are recalculated once.
63. As an editor, I want server validation errors shown on the field they belong to, so that I know what to fix.
64. As an editor, I want to be asked before leaving with unsaved changes, so that I don't lose my corrections.
65. As an editor, I want editing to be unavailable, with an explanation, while the upload is still being processed, so that I don't fight with the worker.
66. As an editor, I want corrected readings marked as corrected by the uploader or an admin, with the OCR's original text still visible, so that corrections stay traceable.
67. As an editor, I want to delete the whole upload after a confirm, so that a wrong screenshot disappears with all its readings.
68. As a member without edit rights, I want to see the upload read-only, so that I can still check where values come from.

### Analyzer

69. As a member, I want the best routes from anywhere for my ship's capacity, so that I can pick a profitable plan.
70. As a member, I want to choose how many sailings a route may have (1–5), so that I can plan short or long trips.
71. As a member, I want to choose whether purchases are limited by the stock that was read, so that I can plan for refills.
72. As a member, I want the best next moves from the city I'm in, with the goods already on board, so that I know what to do now.
73. As a member, I want a live total of my cargo weight against my capacity, flagged when it's over, so that I enter my hold correctly.
74. As a member, I want each route to show the net gain, gain per capacity, and what to sell and then buy at each stop with quantity, price and amount, so that I can follow it in the game.
75. As a member, I want route warnings (unknown stock, disputed prices) shown on the route, so that I know its weak points.
76. As a member, I want to see more routes than the first ten, so that I have alternatives.
77. As a member, I want every trade price in a route to open its source, so that I can check the values the route is built on.
78. As a member, I want my capacity, start city and goods on board remembered, so that I don't retype them each visit.
79. As a member, I want my analyzer inputs in the URL, so that I can share a route with my alliance.
80. As a member, I want routes to buy only goods the city is known to sell, so that I'm never told to buy something the market doesn't offer.

### Map

81. As a member, I want a map of all 40 cities, so that I can see the price situation geographically.
82. As a member, I want cities without data this cycle shown differently, so that I know where screenshots are missing.
83. As a member, I want each city with data coloured and labelled by its cheapest good that is in stock (by %), ignoring sold-out goods and goods with unknown stock, so that I see where buying is good.
84. As a member, I want to pick a good and have every city coloured by that good's %, so that I can plan where to buy and sell it.
85. As a member, I want cities with disputed prices marked, so that I know where to double-check.
86. As a member on a phone, I want to pinch to zoom, pan, and see all city names at once, so that crowded Europe is readable.
87. As a member, I want to tap a city and see its specialty good, how many prices are known, how many goods it is known to sell, disputes, when it was last read, and its prices, so that I get the city's picture in one place.
88. As a member, I want a city's prices on the map to open their sources too, so that lineage works from the map.
89. As a member, I want to jump from a city to the market list filtered to it, or to upload when there's no data, so that I can act on what I see.
90. As a member, I want a list of cities without data this cycle, so that I know where to take screenshots next.

### Alliance

91. As a founder, I want to create an alliance with just a name, so that we can start right away.
92. As a founder, I want both links shown once with copy and share buttons, and a clear warning that the admin link won't be shown again, so that I save it.
93. As a founder, I want the new alliance to become my active alliance with admin rights, so that I can continue straight into the app.
94. As a founder whose network created too many alliances, I want to be told when I can try again, so that I'm not left guessing.
95. As a member, I want to see this cycle's stats (cities with prices, prices, disputed, uploads this cycle, being read now, last upload) and coverage, so that I know how complete our data is.
96. As a member, I want to copy or share the member link, so that I can invite others.
97. As a member, I want to see the alliances stored on this device with my role in each, switch between them and forget them, so that I control this device.
98. As an admin, I want to reveal and copy my admin link, so that I can move it to another device.
99. As an admin, I want to rotate both links after a clear warning about what it does, so that a leaked link stops working.
100. As an admin who rotated the links, I want the new admin link to replace the old one on this device and in all tabs immediately, and both new links shown with a save-it-now warning, so that I don't lock myself out.
101. As an admin, I want to delete the alliance by typing its name to confirm, so that it can't happen by accident.

### Operating and developing

102. As the server operator, I want a command that issues a new admin link for an alliance, so that an alliance whose admin link was lost can be recovered without editing the database.
103. As the server operator, I want the server image to build and serve the web app, so that deployment stays one `docker compose up`.
104. As a developer, I want the app to run against a local stack, and against a mock backend without Docker, so that I can work on the UI either way.
105. As a developer, I want CI to fail on type errors, raw style values in component styles, failing tests, a broken build, or a generated API schema that doesn't match the contract, so that these mistakes don't reach `main`.

## Implementation Decisions

### Vocabulary

The terms are the same as in the price-server spec:

- **Alliance:** a group sharing one price pool, identified by its capability tokens.
- **Member, admin and edit tokens** (`uwm_`, `uwa_`, `uwe_`): the capability tokens. An edit token is returned once per upload request.
- **Observation:** one uploaded file and the result of processing it. The UI calls it an **upload**.
- **Reading:** one (city, good) entry extracted from an observation, or added by hand.
- **Price cycle:** the time between two price resets.
- **Consensus:** the rule that turns a cycle's readings into one price.
- **Disputed:** the UI word for a price with `conflict: true`.
- **Sold in a city:** a good counts as sold in a city when its price has a known `current_stock`, including 0 (sold out). Prices read only from the Sell tab or the Products Info popup have no stock, so they don't count.

### Starting point and stack

- The app starts from the frontend on the `prototype/frontend-visual-design` branch, on a new branch from `main`.
- **Kept from the prototype:**
  - the stack: React 19, Vite, TypeScript, SCSS modules and Radix UI primitives
  - the theme contract mechanism (theme map → CSS custom properties, checked against the contract at compile time)
  - the semantic tokens and the text mixins
  - the mixins (breakpoints, focus ring, surfaces)
  - the style-token check script
  - every component, the `lib` helpers and the `Api` interface
- **Removed:**
  - the tavern, market and chart themes, their textures, and the fonts only they use
  - the prototype switcher, the token specimen and the variants list
  - the prototype-only tokens
- **Only the ledger theme remains**, and its file keeps the name `_ledger.scss`. Raw values (colours, font names, radii, shadows, lengths) exist only in that theme file and in the token files. Component styles use only tokens and mixins, and the style check fails on raw values in them. New visual needs, such as the map colours, are added as theme contract keys first.
- **Price colours stay as in the ledger theme:** buy green, neutral brown, sell rust. The levels stay ≤ 95 % (buy), ≥ 105 % (sell), neutral in between.
- **New runtime dependency:** `wouter` for routing.
- **New dev dependencies:** Vitest, Testing Library and MSW.
- **Phone first:** styles are written for small screens and extended upwards with the breakpoint mixin (sm / md / lg).
- **Language and time:** English only. Times are shown in the browser's local time zone. The reset time is shown in UTC in a tooltip.

### Routing and URLs

- Path-based routes. Hash routing is ruled out because the link's token lives in the URL fragment.
- **Pages:**
  - landing: `/`
  - create an alliance: `/new`
  - market: `/prices`
  - upload list: `/uploads`
  - upload detail: `/uploads/:id`, where `?reading=` selects a reading
  - analyzer: `/routes`
  - map: `/map`
  - alliance: `/alliance`
- `/` shows the landing page when no valid token is active, otherwise it redirects to `/prices`. Every other page except `/new` redirects to `/` without an active token.
- Filter, sort and form state lives in the query string, e.g. `?city=…&item=…&sort=pct-desc` on the market page and `?from=…&capacity=…&legs=…&items=…` on the analyzer.
- One error boundary around the page outlet.

### Token store module

- It owns everything kept in local storage about access, and keeps tabs in sync through the `storage` event.
- **Alliance entries:** `{ allianceId, name, role, token, invalid }`, with each alliance ID stored at most once. A separate key holds the active alliance ID.
- **Reading a token from the URL:**
  1. On load, a token found in the fragment is removed from the address bar.
  2. The app asks `GET /alliances` with that token to learn the alliance ID, name and role.
  3. The token is merged into the store:
     - **New alliance:** added and made active.
     - **Same alliance, admin token:** replaces a stored member token.
     - **Same alliance, member token:** never replaces a stored admin token without the user confirming.
- **A 401** on the active alliance marks its entry `invalid` instead of deleting it.
- **Forgetting an alliance** removes its entry and its edit tokens, after a confirm.
- **Edit token entries:** `{ allianceId, token, observations: [{ id, editable }] }`, filled from the upload response. Duplicates are stored with `editable: false`.
  - An observation that answers 404, or is missing from an `id` query, is removed from its entry.
  - An entry with no observations left is dropped.
- **Exposed operations:**
  - the active alliance and its token
  - the list of stored alliances
  - switching the active alliance
  - forgetting an alliance
  - the edit token covering a given observation
  - recording an upload result
  - the IDs of "my uploads"
  - subscribing to changes

### API client module

- A hand-written `fetch` wrapper typed with the types generated from the API contract. It implements the prototype's `Api` interface, extended to every endpoint the app uses.
- **Every API call sends the token as `Authorization: Bearer`.** `?token=` is used only for media URLs in `<img>` and `<video>`, for images and videos alike.
- **Errors:** `problem+json` responses become typed errors carrying `status`, `type`, `detail`, `errors[]` (pointer and detail) and `Retry-After` where present.
- **Which token is sent:**
  - Reads use the active alliance token.
  - `PATCH` and `DELETE` of an observation use the covering edit token when one is stored, otherwise the admin token.
- **CSV download:** `fetch` with the Bearer header, then the response is saved as a file. No token ever appears in a link.
- **Uploads use `XMLHttpRequest`** to report upload progress. More than 20 files are split into requests of 20, sent one after another. Each request's edit token and observations are recorded in the token store.

### Upload manager and status sync

- **Upload state lives above the routes**, so navigating doesn't cancel an upload. While a request is sending, closing the tab asks for confirmation.
- **One tab is the poller.** It polls `GET /observations?id=…` for "my uploads" that are waiting or processing:
  - every 3 s while visible, every 15 s while hidden
  - it stops when none are left
  - it broadcasts the results and "upload finished" events over a `BroadcastChannel`, and other tabs update from them
  - if the poller tab closes, another tab takes over
- **A 429 `queue-full`** stores nothing. The files stay selected, the message shows the wait time from `Retry-After`, and a Retry button counts down. There is no automatic retry.
- **Cancel:** for uploads that are waiting or processing, `DELETE /observations/{id}` with a confirm. It's available with a covering edit token or as an admin. The server already allows this; a worker in the middle of a file finishes it, and the result is dropped.

### Pages

- **Landing:**
  - a short explanation with the three steps (screenshot → upload → prices for everyone)
  - a field that accepts a pasted link or token
  - "Start a new alliance"
  - stored alliances whose link no longer works, each with Forget
- **Market:**
  - the prototype's prices page and its components (price table/list, cycle bar, filters, % range, sort), with state in the URL
  - a working CSV download
  - the dismissed state of the Welcome panel is stored in local storage
  - **Data refresh:** at `valid_until`; on an "upload finished" broadcast; and when the tab becomes visible with data older than about a minute
- **Source sheet** (the prototype's component, used by the market page, the analyzer and the map):
  - one tab per distinct source reading (price, current stock, max stock)
  - "Open upload" goes to `/uploads/:id?reading=…`
  - **For a disputed price, an extra "All readings (n)" tab:**
    - it lists the uploads from `GET /observations?city=…&item=…&cycle=current`
    - it loads each upload only when it is expanded
    - it shows that upload's readings of the (city, good) with value, status and boxed frame
- **Upload list:**
  - a pick-files area (gallery on phones), plus drag and drop and paste on desktop
  - per-batch progress
  - per-file results: new uploads appear as waiting; duplicates link to the existing upload; rejected files give their reason in plain words
  - **Tabs:**
    - **My uploads:** the IDs from the token store, fetched in chunks of 200
    - **All uploads:** paged, with filters for city, status and cycle
    - **Needs review:** admins only, `needs_review=true`
  - **Each row:** thumbnail, file name, status, upload and capture time, cities, reading counts, a "yours" mark when editable, the failure reason when failed, and Cancel while waiting or processing
- **Upload detail and editor:**
  - **On a phone:** the media on top at a capped height, with the full-size lightbox, and reading cards below.
  - **From the lg breakpoint:** the media on the left, kept in view, and the readings on the right.
  - Selecting a reading boxes it, and tapping a box selects its reading. For a video, the media follows the selected reading's frame, and a frame strip groups the readings by frame.
  - A collapsed details section shows the processing time and each value's OCR engine.
  - **Edit mode** is available with a covering edit token or as an admin, and disabled with an explanation while the upload is queued or processing (409).
    - Each field becomes an input: a city or good select limited to the canonical names, and number inputs. What the OCR read (raw text and confidence) is shown with each input.
    - **Changes are kept in a draft:** field changes, deletions (struck through), added readings, and a new `captured_at` (with a warning when it changes the cycle).
    - Changed cells are highlighted. A bar fixed to the bottom shows the change count with Discard and Save.
    - **Save sends one `PATCH`.** Errors are mapped from their `errors[].pointer` to the matching field.
    - Leaving with unsaved changes asks for confirmation.
  - **Delete upload** is a separate danger action with a confirm.
- **Analyzer:**
  - **Best routes tab:** capacity (required), legs 1–5 (default 2), and "limit purchases by stock" (default on, under "More options").
  - **Next move tab:** start city, capacity, goods on board as good + quantity rows (at most 8 different goods), and legs (default 1). A live weight total is shown against capacity and flagged when over.
  - Capacity, the last start city and the goods on board are remembered in local storage.
  - **Results:**
    - route cards with rank, net gain, gain per capacity, stops ("Sell …, then buy …" with quantity × price = amount) and warnings
    - the first 10 routes, then Show more up to 50
    - each trade price opens the source sheet for that (city, good), matched against `GET /prices`
  - There is no money input.
- **Map:**
  - **Base map:** our own drawing in the ledger style, in the shape of the in-game map. Its coastlines are traced from a picture of that map into a static SVG; the game's art itself is not used. Map colours are theme contract keys.
  - **City positions:** those of the in-game map, in a frontend data module. They aren't where the cities really are: the game spreads them out.
  - **Markers:**
    - a badge with pointed ends and the % of the city's **cheapest good with `current_stock > 0`**, coloured by its price level
    - a light badge with a thick dark edge and a `?` when the city has no price this cycle, or a `–` when nothing is known to be in stock
    - a diamond instead of the badge where there is no room for the %
    - an edge of gold and dark stripes, like warning tape, when any of its prices is disputed
  - **The good selector**, "Cheapest good" by default, recolours by the selected good's %. Cities without a price for that good get the `?`.
  - **Names** show all at once or not at all. With less room, first they get smaller, then the % goes, then all names.
  - **Size:** at least 380px high, but never higher than the space below the header. The map always fills its frame. A phone starts with all but the Americas in view.
  - Pinch to zoom, pan, and buttons on the map: zoom in, zoom out, reset view.
  - **City panel** (bottom sheet on a phone, side panel from lg):
    - name and specialty good
    - "N prices known · M sold here", where M counts prices with a known stock
    - disputed count and last read time
    - its prices as the price list, opening the source sheet
    - "See in market list", and "Upload a screenshot" when there's no data
  - **No missing-goods count:** cities sell only some goods, so `items_missing` from the coverage endpoint isn't shown.
  - A "No data yet" list of cities, in the coverage endpoint's order.
- **New alliance (`/new`):**
  - one name field (1–64 characters)
  - **On success:** the admin token is stored and made active, then a result screen shows both links with Copy (and Share for the member link), a warning that the admin link is shown only now, and Continue
  - **On 429:** the wait time from `Retry-After`
- **Alliance (`/alliance`):**
  - **Cycle:** valid until, with a countdown.
  - **Stats:** cities with prices, prices, disputed, uploads this cycle, being read now, last upload.
  - **Coverage:** "N of 40 cities have prices", linking to the map.
  - **Member link:** Copy and Share.
  - **This device:** the stored alliances with role (switch, forget) and the number of uploads still correctable here.
  - **Admin-only section:**
    - the admin link, rebuilt from the stored token, hidden until revealed, with Copy
    - **Rotate links:** after a confirm explaining that both links change for everyone, the new admin token replaces the stored one at once, so other tabs follow. Then both new links are shown with the save-it-now warning. While the request runs, the page shows "don't close this page".
    - **Delete alliance:** confirm by typing the alliance name, then the alliance is forgotten on this device.

### Server changes (approved)

- **Serving the web app:**
  - The server serves the built web app at `/`. Any path outside `/api/` without a matching file returns the app's `index.html`, so deep links reload.
  - Unknown paths under `/api/v1/` keep returning `problem+json` 404s.
  - The server image's build gets a Node stage that builds the web app.
  - The server sends no Content-Security-Policy today. The app is built so that a strict one could be added later: no inline scripts, no `data:` URLs, and the build doesn't inline assets. Adding the header isn't part of this spec.
- **Route engine fix** (contract wording of `GET /routes` updated to match):
  - A good is a buy offer in a city only if its price has a known `current_stock`.
  - With `use_stock=true`, the quantity is limited by the stock, so a sold-out good (0) is never bought.
  - With `use_stock=false`, sold-out goods are included, and the quantity is limited only by free capacity.
  - Goods with `current_stock: null` are never bought.
  - Selling is unchanged: any price can be sold into.
- **Operator command:**
  - A new subcommand of the server binary takes an alliance ID, issues a new admin token for it, stores its hash, and prints the new admin link.
  - The old admin token stops working. The member token and edit tokens are untouched.
  - It is for recovering an alliance whose admin link was lost, for example after a rotate response that never arrived.
- **No database schema changes. No new endpoints.**

### Development

- `npm run dev` proxies `/api` to a running stack, by default `https://localhost` (the Compose stack with `DOMAIN=localhost`), and can be changed with an environment variable.
- `npm run dev:mock` runs the app against the MSW fake backend in the browser.
- **CI gets a frontend job:** typecheck, style-token check, tests, build, and a check that the generated API types are up to date with the contract (regenerate, then fail on any difference). This mirrors the server job's generated-code check.

## Testing Decisions

- **What makes a good test:**
  - It drives the app the way a user does and checks only externally visible results: what is on the page, what was stored in local storage, and which HTTP requests went out.
  - It never reaches into component state, hooks or module internals.
  - Tests must survive refactoring of components, styles and internal modules.
- **Frontend Seam (the only frontend seam): the whole app over HTTP.**
  - Tests render the app at a URL in jsdom with Vitest and Testing Library.
  - **The fake backend:** MSW intercepts `fetch` and XHR, and answers from an in-memory fake that follows the API contract.
    - It keeps alliances, tokens and roles, observations with status, readings, edit-token coverage and a controllable clock.
    - It answers with 401, 403, 404, 409 while processing, 422 with `errors[]`, 429 with `Retry-After`, duplicates and rejected files.
    - It is seeded from the prototype's fixtures, which hold the worker's real OCR results for the tracked test media.
    - The same fake backs `npm run dev:mock`.
  - **Cross-tab behaviour:** tests fire `storage` and `BroadcastChannel` events into the app.
  - **Covers:**
    - reading a token from the fragment and removing it; merging alliances (admin over member, no silent downgrade); switching; forgetting; marking as invalid on 401
    - Bearer on every call, and `?token=` only on media URLs
    - CSV download
    - upload batching into 20s; recording edit tokens; duplicate and rejection messages; 429 with countdown and retry; status polling by one tab, shared with the others; cancel
    - the three upload lists, the filters, and the admin-only Needs review list
    - the editor: a draft of field changes, deletions, additions and a new capture time becoming exactly one `PATCH`; errors mapped to fields; 409 disabling edit; the rights of uploader, admin and member
    - the source sheet's sources and the disputed "All readings" collection
    - the cheapest-good rule (only `current_stock > 0`) and the good selector on the map; what the map shows at which size, its zoom buttons, and that no name covers another; the city panel counts
    - the analyzer forms building the right `/routes` query; the weight total; links from trade prices to sources
    - alliance creation, rotation replacing the stored admin token, and deletion
- **Server: the existing Seam 1**, with the whole server in-process, a real Postgres and HTTP requests. It gets three additions:
  - **Routes:** a price with null stock is never bought; a sold-out price is bought with `use_stock=false` and not with `use_stock=true`.
  - **Web app serving:** `/` and unknown non-API paths return the app's index; assets are served as they are; unknown API paths still return `problem+json` 404s.
  - **Operator command:** run in-process against the test database; then over HTTP, the new admin link works, the old admin link gets 401, and the member link still works.
- **Not tested directly:**
  - the map's coastline drawing, pinch-zoom and panning
  - visual styling (guarded by the style-token check)
  - behaviour in a real browser (no browser end-to-end tests); the existing Compose smoke test covers the backend from end to end
- **Prior art:**
  - the server's Seam 1 tests, including the existing route tests and their harness
  - the prototype's mock API and fixture generator, which become the fake backend's seed data
  - the CI check for generated server code, mirrored for the frontend's generated API types

## Out of Scope

- **A money limit in the analyzer.** The API has no `money` parameter, and adding one was deferred.
- **Treating a Products Info reading as proof that a city sells a good.** The worker doesn't read stock or sold-out status there, and that stays so.
- **CSV exports** of uploads and coverage.
- **A spreadsheet import link** using `?token=`.
- **An installable PWA**, and sharing from the phone's gallery into the app (Web Share Target).
- **The worker stopping early** when its job is cancelled.
- **A grace period for link rotation.** The risk of a lost rotate response is accepted, and the operator command is the recovery path.
- **Using the reference site's map image or the game's map art.** The map is our own drawing. Only its coastlines and city positions follow the in-game map.
- **Server push** (SSE or WebSocket). The app polls.
- **Other themes, a dark mode, and languages other than English.**
- **Browser end-to-end tests.**

## Further Notes

- **Products Info:** the popup lists only goods a city sells, at the price the city also pays for them. It has a sold-out marker but no stock number. Goods seen only there count as "not known to be sold" under this spec's rule, so they show "stock unknown" and are left out of the cheapest-good view and of route purchases.
- **Current stock selection:** `current_stock` comes from the newest reading that has a stock, so a sold-out reading from the Purchase tab is kept even when a newer Sell-tab reading with null stock arrives.
- **Media:** viewing a frame of a video relies on `Range` requests, which is why media uses `?token=`. The server strips `token` from access logs, and Caddy's log filter does the same.
- **Reference:** the requested map was inspired by the KC Lord's Tavern cities tool. Its image is under copyright and is not used.
- **Phone links opened in in-app browsers** may land in separate storage. Pasting the link on the landing page is the way into the normal browser.
