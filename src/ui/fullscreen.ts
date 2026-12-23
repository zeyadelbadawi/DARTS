export async function enterFullscreen() {
  if (document.fullscreenElement) return
  try {
    await document.documentElement.requestFullscreen()
    // Let the window finish resizing before anyone measures it.
    await new Promise((r) => setTimeout(r, 400))
  } catch {
    // Not supported (iPhone) or refused: the game also works in a window.
  }
}

export function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void enterFullscreen()
}
