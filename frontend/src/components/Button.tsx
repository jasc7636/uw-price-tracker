import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { Link } from 'wouter'
import styles from './Button.module.scss'
import { Icon, type IconName } from './Icon'

type Look = {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'md' | 'sm'
  icon?: IconName
  iconAfter?: IconName
  onPage?: boolean
  className?: string
  children?: ReactNode
}

function classNames({ variant = 'secondary', size = 'md', onPage, className, children }: Look): string {
  const classes = [styles.button, styles[variant], size === 'sm' && styles.sm, !children && styles.iconOnly, onPage && styles.onPage, className]
  return classes.filter(Boolean).join(' ')
}

function Content({ icon, iconAfter, children }: Look) {
  return (
    <>
      {icon && <Icon name={icon} />}
      {children}
      {iconAfter && <Icon name={iconAfter} />}
    </>
  )
}

type ButtonProps = Look & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'> & { ref?: Ref<HTMLButtonElement> }

export function Button({ variant, size, icon, iconAfter, onPage, className, children, ...rest }: ButtonProps) {
  const look = { variant, size, icon, iconAfter, onPage, className, children }
  return (
    <button type="button" className={classNames(look)} {...rest}>
      <Content {...look} />
    </button>
  )
}

type ButtonLinkProps = Look & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'className' | 'children' | 'href'> & { href: string }

/** A link to a page of the app that looks like a button. */
export function ButtonLink({ variant, size, icon, iconAfter, onPage, className, children, href, ...rest }: ButtonLinkProps) {
  const look = { variant, size, icon, iconAfter, onPage, className, children }
  return (
    <Link href={href} className={classNames(look)} {...rest}>
      <Content {...look} />
    </Link>
  )
}
