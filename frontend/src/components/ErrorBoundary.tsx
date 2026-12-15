import { Component, type ReactNode } from 'react'
import { Button } from './Button'
import { Page } from './Page'

type Props = { children: ReactNode; resetKey: string }

/** Shows an error page instead of a page that failed to render, until `resetKey` (the location) changes. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidUpdate(previous: Props) {
    if (previous.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null })
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <Page title="Something went wrong" subtitle="This page could not be shown. Reloading it may help.">
        <div>
          <Button icon="arrowRight" onClick={() => location.reload()} onPage>
            Reload
          </Button>
        </div>
      </Page>
    )
  }
}
