// Same-origin hints only. Never broadcast a subject, a cookie or a private DTO.
// Browsers without channels still recheck on focus and history restoration.
function openChannel() {
  try {
    return new BroadcastChannel("shopthie-session");
  } catch {
    return null;
  }
}

export function notifySessionChange() {
  const channel = openChannel();
  channel?.postMessage("recheck");
  channel?.close();
}

export function watchSession(recheck: () => void) {
  const channel = openChannel();
  if (channel) channel.onmessage = recheck;
  return () => channel?.close();
}
