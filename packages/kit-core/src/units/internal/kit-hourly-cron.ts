/**
 * The kit's hourly trigger as both tomls ship it, at :16 so a deployed database compute can
 * suspend. A kit unit keys its hourly tasks here; an app that moves the agents' sweep
 * (`kitHourlyCron`) moves them with it. Alone in a leaf so the unit list (`../units.ts`) and the
 * dispatcher (`../../jobs/internal/scheduled.ts`) both read it without importing each other.
 */
export const KIT_HOURLY_CRON = '16 * * * *'
