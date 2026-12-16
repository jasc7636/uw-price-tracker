import { useId } from 'react'
import { MAX_GOODS, weightOnBoard, type AnalyzerProblems } from '../lib/analyzerView'
import { formatNumber } from '../lib/format'
import { ITEMS } from '../lib/rules'
import type { GoodOnBoard } from '../lib/ship'
import { Button } from './Button'
import { ErrorText } from './ErrorText'
import { ChoiceField, TextField } from './Field'
import styles from './GoodsOnBoard.module.scss'

interface GoodsOnBoardProps {
  goods: GoodOnBoard[]
  /** The ship's capacity; null while it isn't known. */
  capacity: number | null
  problem?: string | null
  rows?: AnalyzerProblems['rows']
  onChange: (goods: GoodOnBoard[]) => void
}

/** The goods on board with their quantities, and what they weigh together. */
export function GoodsOnBoard({ goods, capacity, problem, rows, onChange }: GoodsOnBoardProps) {
  const titleId = useId()
  const change = (i: number, changed: Partial<GoodOnBoard>) => onChange(goods.map((good, at) => (at === i ? { ...good, ...changed } : good)))
  const taken = goods.map((good) => good.item)
  return (
    <div className={styles.goods} role="group" aria-labelledby={titleId}>
      <span id={titleId} className={styles.title}>
        Goods on board
      </span>
      {goods.map(({ item, quantity }, i) => (
        <div key={i} className={styles.row} role="group" aria-label={`Good ${i + 1}`}>
          <ChoiceField
            label="Good"
            value={item}
            options={ITEMS.filter((name) => name === item || !taken.includes(name))}
            onChange={(name) => change(i, { item: name as GoodOnBoard['item'] })}
            error={rows?.[i]?.item}
          />
          <TextField label="Quantity" digits value={quantity} onChange={(digits) => change(i, { quantity: digits })} error={rows?.[i]?.quantity} />
          <Button
            variant="ghost"
            icon="close"
            className={styles.remove}
            aria-label={`Remove ${item || `good ${i + 1}`}`}
            onClick={() => onChange(goods.filter((_, at) => at !== i))}
          />
        </div>
      ))}
      <div className={styles.foot}>
        <Button size="sm" disabled={goods.length >= MAX_GOODS} onClick={() => onChange([...goods, { item: '', quantity: '' }])}>
          Add a good
        </Button>
        {goods.length > 0 && (
          <span className={styles.weight}>
            Weight: {formatNumber(weightOnBoard(goods))}
            {capacity !== null && ` of ${formatNumber(capacity)}`}
          </span>
        )}
      </div>
      <ErrorText>{problem}</ErrorText>
    </div>
  )
}
