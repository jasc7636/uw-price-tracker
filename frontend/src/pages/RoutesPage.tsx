import * as Tabs from '@radix-ui/react-tabs'
import { Page } from '../components/Page'
import { RouteForm } from '../components/RouteForm'
import { RouteResults } from '../components/RouteResults'
import { TabList } from '../components/TabList'
import { useAnalyzer, type AnalyzerTab } from '../lib/analyzerView'
import styles from './RoutesPage.module.scss'

const TABS: { value: AnalyzerTab; label: string }[] = [
  { value: 'best', label: 'Best routes' },
  { value: 'next', label: 'Next move' },
]

export function RoutesPage() {
  const { inputs, problems, question, address, refusal, onRefused, change, openTab, submit } = useAnalyzer()
  return (
    <Page title="Analyzer" subtitle="The best trade routes for your ship, from current prices.">
      {/* Manual: a tab adds a history entry, and a click would open it twice, once by the focus it brings. */}
      <Tabs.Root className={styles.panel} activationMode="manual" value={inputs.tab} onValueChange={(tab) => openTab(tab as AnalyzerTab)}>
        <TabList label="Kinds of routes" tabs={TABS} />
        <Tabs.Content className={styles.content} value={inputs.tab}>
          <RouteForm inputs={inputs} problems={problems} refusal={refusal} onChange={change} onSubmit={submit} />
        </Tabs.Content>
      </Tabs.Root>
      {question && <RouteResults key={address} question={question} onRefused={onRefused} />}
    </Page>
  )
}
