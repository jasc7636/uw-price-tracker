# 02 — Crate and coin on trade lines

**What to build:** On every route card, a trade line shows the quantity with a crate and the price with a coin, so that the two numbers can't be mixed up: `Tobacco [crate]120 [coin]412 = [coin]49,440` in place of `Tobacco 120 × 412 = 49,440`. See the spec, `.scratch/route-preview/spec.md`, section "Frontend: route cards".

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] A coin icon is added to the icon set, in the same style as the existing crate.
- [ ] Sell and buy lines on the route cards show crate and quantity, coin and price, `=`, coin and total.
- [ ] The price is still the button that opens its source, and is plain text when the price is gone.
- [ ] Screen readers hear each line as "<item> 120 units at 412 each, 49,440". The icons themselves are hidden from them.
- [ ] The crate and coin notation can be reused, so that the route preview's labels (ticket 05) show quantity and price the same way.
- [ ] The analyzer tests that checked the old `×` text check the new text and accessible names.
- [ ] The frontend README mentions the crate and coin symbols.
