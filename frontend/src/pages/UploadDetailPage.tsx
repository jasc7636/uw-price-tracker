import { Page } from '../components/Page'

export function UploadDetailPage({ params }: { params: { id: string } }) {
  return <Page title="Upload" subtitle={`The media of upload ${params.id} next to the readings taken from it.`} />
}
