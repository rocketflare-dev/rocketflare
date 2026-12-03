/** The URL of a `/settings?tab=` tab: what a link to one, a nav entry and a palette open. */
export const settingsTabPath = (id: string) => `/settings?tab=${encodeURIComponent(id)}`
