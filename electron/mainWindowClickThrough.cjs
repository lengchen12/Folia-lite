// Calculates the native unlock hotspot and coordinates renderer requests with cursor polling.
function isCursorInsideUnlockHotspot({ bounds, cursor, hotspot, viewportWidth, viewportOrigin, scale = 1, side = 'right' }) {
  const width = viewportWidth == null ? bounds.width : Math.min(bounds.width, viewportWidth * scale);
  const origin = Number.isFinite(viewportOrigin) && viewportOrigin >= bounds.x && viewportOrigin + width <= bounds.x + bounds.width + 2
    ? viewportOrigin : bounds.x;
  // Left-side window buttons mirror the row: the hotspot starts rightInset in from the left edge.
  const right = side === 'left'
    ? origin + (hotspot.rightInset + hotspot.width) * scale
    : origin + width - hotspot.rightInset * scale;
  const top = bounds.y + hotspot.topInset * scale;
  return cursor.x >= right - hotspot.width * scale && cursor.x <= right
    && cursor.y >= top && cursor.y <= top + hotspot.height * scale;
}

function createUnlockHoverRequests({ setHover }) {
  let side = 'right';
  return {
    getSide: () => side,
    handle(active, ...args) {
      const nextSide = args[4];
      if (nextSide === 'left' || nextSide === 'right') side = nextSide;
      return setHover(active);
    },
  };
}

module.exports = { isCursorInsideUnlockHotspot, createUnlockHoverRequests };
