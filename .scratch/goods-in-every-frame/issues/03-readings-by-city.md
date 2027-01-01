# 03 — A recording's readings are grouped by city

**What to build:** On the page of a recording, a member goes through the readings one city at a time. Each card says at which time its good can be seen and leads there. Frames can be looked through without losing the place in the list. See the spec, `.scratch/goods-in-every-frame/spec.md`, section "Upload page, recordings".

Readings have only one place until ticket 04. But the groups by frame have to go before that: a good on two frames would get two cards.

**Blocked by:** 02 — A reading has a list of places

**Status:** done

**The list**

- [x] There is one card per reading, in a group per city. The cities are in the order of their first reading, and the readings in the order of the recording.
- [x] Readings without a recognised city are in "City not recognised" after the cities, and those added by hand in "Added by hand" at the end.
- [x] The groups go by the saved city: a card doesn't move while its city is being edited.
- [x] Each card has the times of its reading's frames as buttons, also while it is being edited. A button selects the reading and opens that frame. It works with the keyboard, and its name says what it does.
- [x] A reading added by hand has no times.

**The frame shown**

- [x] It is the page's own state and isn't in the address. At first it is the first matching place of the reading in `?reading=`, or else the first frame with readings.
- [x] Choosing a frame below the picture only opens it. It neither selects a reading nor scrolls the list. If the selected reading is on it, it is marked there.
- [x] Selecting a card leaves the picture where it is if the reading has a matching place on it, and goes to the first matching place otherwise. On a phone the page scrolls to the picture, as today.
- [x] Tapping an outline selects its reading and scrolls to its card, as today.

**Otherwise**

- [x] The page of a screenshot is as before, with one list without groups.
- [x] The tests of the groups by frame, and of a frame that selects its first reading, are replaced.
- [x] The frontend README describes the list and the frame shown.

## Comments

- The number on a frame below the picture already counts every place on it, as the outlines do, and not only the readings whose first matching place it is. With one place per reading this makes no difference yet.
