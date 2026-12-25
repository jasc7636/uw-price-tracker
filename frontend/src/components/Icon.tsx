import type { SVGProps } from 'react'
import styles from './Icon.module.scss'

const PATHS = {
  upload: 'M12 16V4m0 0L7 9m5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  search: 'm20 20-4.2-4.2M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Z',
  chevronDown: 'm6 9 6 6 6-6',
  chevronUp: 'm6 15 6-6 6 6',
  sortable: 'm8 9 4-4 4 4M8 15l4 4 4-4',
  chevronLeft: 'm15 6-6 6 6 6',
  chevronRight: 'm9 6 6 6-6 6',
  close: 'M6 6l12 12M18 6 6 18',
  image: 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9.5a1 1 0 1 0 0-.01',
  film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4',
  source: 'M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6Zm9 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  alert: 'M12 4 2.5 20h19L12 4Zm0 6v4.5m0 2.5v.01',
  pencil: 'M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5.5M14 11v5.5',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  share: 'M15.5 7 8.5 11m0 2 7 4M18 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM6 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM18 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  clock: 'M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  crate: 'M8 3.5h8V12h4.5v8.5h-17V12H8V3.5ZM8 12h8M12 12v8.5',
  coin: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM14.5 9.6C14.1 8.7 13.2 8.2 12 8.2c-1.5 0-2.5.7-2.5 1.85 0 2.7 5 1.2 5 3.9 0 1.15-1 1.85-2.5 1.85-1.2 0-2.1-.5-2.5-1.4M12 6.5v1.7m0 7.6v1.7',
  download: 'M12 4v12m0 0-5-5m5 5 5-5M4 20h16',
  info: 'M12 11v5m0-8v.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  focus: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  expand: 'M9 4H4v5M20 9V4h-5M4 15v5h5M15 20h5v-5M4 4l6 6M20 4l-6 6M4 20l6-6M20 20l-6-6',
  compass: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm3.5-12.5-2 5-5 2 2-5 5-2Z',
  spinner: 'M12 3a9 9 0 1 0 9 9',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  reset: 'M4.5 5v5h5M5 10a7.5 7.5 0 1 1-.4 4.5',
  arrowRight: 'M5 12h14m0 0-5-5m5 5-5 5',
} as const

export type IconName = keyof typeof PATHS

/** The icons in colour: the area behind the lines, and the class with its colour. The others are lines only. */
const FILLS: Partial<Record<IconName, { area: string; colour: string | undefined }>> = {
  crate: { area: 'M8 3.5h8V12h4.5v8.5h-17V12H8V3.5Z', colour: styles.wood },
  coin: { area: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', colour: styles.gold },
}

export function Icon({ name, ...props }: { name: IconName } & SVGProps<SVGSVGElement>) {
  const fill = FILLS[name]
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      width="1em"
      height="1em"
      aria-hidden
      focusable={false}
      data-icon={name}
      {...props}
    >
      {fill && <path d={fill.area} className={fill.colour} stroke="none" />}
      <path d={PATHS[name]} />
    </svg>
  )
}
