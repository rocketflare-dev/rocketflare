/**
 * The most an exact plugin upload path (`ServerPlugin.uploadLimits`) may ask for: the Worker holds
 * the whole body in memory. The body limit clamps a larger value, and the plugin fixtures refuse
 * one. Kit-internal: it goes with `uploadLimits`, which is deprecated in favour of `uploadTargets`.
 */
export const MAX_PLUGIN_UPLOAD_LIMIT_BYTES = 50 * 1024 * 1024
