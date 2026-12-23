/** A whole number as typed: brought into `min`–`max`, or `empty` when nothing is typed. */
export const settleWhole = (digits: string, min: number, max: number, empty: number) =>
  digits === '' ? empty : Math.min(max, Math.max(min, Number(digits)))
