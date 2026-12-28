/** A person's own chats, by title, for the search box. Nobody else's, whatever their role. */
import { SEARCH_KIND } from '@rocketflare/kit-contracts/search'
import { nameRank, namesMatch } from '@rocketflare/kit-core/search/match'
import type { SearchList } from '@rocketflare/kit-core/search/search'
import { and, asc, desc, eq } from 'drizzle-orm'
import { conversations } from './tables/conversations'

export const chatSearchList: SearchList = {
  kind: SEARCH_KIND.chat,
  label: 'Your chats',
  order: 60,
  guard: { action: 'read', subject: 'Conversation' },
  async find({ db, tenantId, userId }, { q, limit }) {
    const rows = await db
      .select({
        id: conversations.id,
        title: conversations.title,
        at: conversations.lastMessageAt,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.tenantId, tenantId),
          eq(conversations.userId, userId),
          namesMatch(conversations.title, q)
        )
      )
      .orderBy(asc(nameRank(conversations.title, q)), desc(conversations.lastMessageAt))
      .limit(limit)
    return rows.map(r => ({
      id: r.id,
      title: r.title,
      detail: null,
      ...(r.at && { date: r.at }),
      href: `/chat/${encodeURIComponent(r.id)}`,
    }))
  },
}
