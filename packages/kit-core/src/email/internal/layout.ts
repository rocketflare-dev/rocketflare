/**
 * The layout every email the kit sends is drawn in: one plain, table-based shell with the app's
 * name above and "Sent by …" below, and the call-to-action button. Inline styles, because email
 * clients ignore stylesheets. The kit's templates (`../outbound.ts`) and a unit's own emails
 * (`@rocketflare/kit-sdk/email`) use the same one, so every message an app sends looks alike.
 */
import type { CoreConfig } from '../../config'

/** Escape a value for an email body or attribute: `&`, `<`, `>` and `"`. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** The shell's colours: neutral, so the app's name carries the brand. */
export const emailPalette = Object.freeze({
  canvas: '#f4f4f5',
  panel: '#ffffff',
  border: '#d4d4d8',
  text: '#18181b',
  muted: '#52525b',
  primary: '#1f2937',
})

const palette = emailPalette

/**
 * A whole HTML document: `title` (escaped) as its `<title>`, `bodyHtml` (trusted: escape what
 * you put in it) between the app's name and the footer.
 */
export function emailShell(
  cfg: Pick<CoreConfig, 'APP_NAME'>,
  title: string,
  bodyHtml: string
): string {
  const app = escapeHtml(cfg.APP_NAME)
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:${palette.canvas};font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:${palette.text};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${palette.canvas};"><tr><td style="padding:32px 16px;">
<table role="presentation" width="600" align="center" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:${palette.panel};border:1px solid ${palette.border};border-radius:8px;">
<tr><td style="padding:20px 24px;border-bottom:1px solid ${palette.border};font-size:20px;font-weight:600;color:${palette.primary};">${app}</td></tr>
<tr><td style="padding:32px 24px;font-size:16px;line-height:1.5;">${bodyHtml}</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid ${palette.border};font-size:12px;color:${palette.muted};">Sent by ${app}</td></tr>
</table></td></tr></table></body></html>`
}

/** The call-to-action: a button to `url`, and the link written out for a client that drops it. */
export function emailButton(url: string, label: string): string {
  return `<p style="margin:24px 0;"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 24px;background:${palette.primary};color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">${escapeHtml(label)}</a></p>
<p style="font-size:13px;color:${palette.muted};word-break:break-all;">Or paste this link into your browser:<br>${escapeHtml(url)}</p>`
}
