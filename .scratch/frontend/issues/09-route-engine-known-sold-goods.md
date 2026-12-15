# 09 — Route engine buys only goods known to be sold

**What to build:** Routes never tell a member to buy a good the city doesn't sell. Cities buy all 20 goods but sell only some. A price read only from the Sell tab or the Products Info popup has no stock, and today the route engine treats it as buyable in unlimited quantity. A good becomes a buy offer only when its price has a known current stock. See the spec, `.scratch/frontend/spec.md`, section "Server changes (approved) → Route engine fix".

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] **Buy offers:** a good is a buy offer in a city only if its current-cycle price has a known `current_stock` (not null).
- [ ] **With `use_stock=true`:** the quantity is limited by `current_stock`, so a sold-out good (0) is never bought.
- [ ] **With `use_stock=false`:** sold-out goods are buy offers too, and the quantity is limited only by free capacity.
- [ ] **Goods with `current_stock: null`** are never bought, whatever `use_stock` says.
- [ ] Selling, at any price, and goods on board are unchanged.
- [ ] The `GET /routes` description in the API contract states these rules. The generated server code stays in sync.
- [ ] The warning about unknown stock limiting a purchase is removed or reworded, since a purchase now always has a known stock.
- [ ] **Seam 1 tests cover:**
  - a Sell-tab-only price never bought
  - a sold-out price bought with `use_stock=false` and not with `use_stock=true`
  - a stocked price limited by its stock with `use_stock=true`
  - the existing route tests still pass, or are updated where they relied on stock-less buys
