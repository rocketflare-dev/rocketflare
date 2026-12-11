// A plugin's public page that renders on the server, imported statically: what the
// never-at-startup list exists to catch (`worker-startup-ban.test.ts`).
import { renderToString } from 'react-dom/server'

;(globalThis as Record<string, unknown>).__startupBanRender = renderToString
