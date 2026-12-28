/** `/search`: everything the reader may open, from one box (`SearchView`, which holds its rules). */
import { SearchView } from '@rocketflare/kit-ui/components/search/SearchView'
import { PageHeader } from '@rocketflare/kit-ui/components/shared'

export default function SearchPage() {
  return (
    <div>
      <PageHeader title="Search" />
      <SearchView />
    </div>
  )
}
