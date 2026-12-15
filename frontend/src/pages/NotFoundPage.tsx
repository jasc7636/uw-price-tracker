import { ButtonLink } from '../components/Button'
import { Page } from '../components/Page'

export function NotFoundPage() {
  return (
    <Page title="Page not found" subtitle="There is no page at this address.">
      <div>
        <ButtonLink href="/" iconAfter="arrowRight" onPage>
          Go to the start page
        </ButtonLink>
      </div>
    </Page>
  )
}
