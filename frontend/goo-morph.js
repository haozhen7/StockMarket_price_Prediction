const HOLD_MS = 1600;
const MELT_MS = 1050;
const MAX_FRAME_MS = 1000 / 30;

function paint(layer, strength) {
  const blur = Math.min(8 / strength - 8, 100);
  layer.style.filter = `blur(${blur.toFixed(2)}px)`;
  layer.style.opacity = (strength ** .4).toFixed(3);
}

export function morphText(container, outgoing, incoming) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');

  return new Promise((resolve) => {
    let elapsed = 0;
    let previousTime;
    let frameId;

    function finish() {
      cancelAnimationFrame(frameId);
      motion.removeEventListener('change', finish);
      container.dataset.phase = 'end';
      for (const layer of [outgoing, incoming]) {
        layer.style.removeProperty('filter');
        layer.style.removeProperty('opacity');
      }
      resolve();
    }

    function animate(now) {
      elapsed += Math.min(now - (previousTime ?? now), MAX_FRAME_MS);
      previousTime = now;
      const progress = (elapsed - HOLD_MS) / MELT_MS;

      if (progress >= 1) {
        finish();
        return;
      }
      if (progress >= 0) {
        const eased = progress ** 2 * (3 - 2 * progress);
        paint(outgoing, 1 - eased);
        paint(incoming, eased);
        if (container.dataset.phase === 'start') container.dataset.phase = 'melt';
      }
      frameId = requestAnimationFrame(animate);
    }

    if (motion.matches) {
      finish();
      return;
    }
    motion.addEventListener('change', finish);
    frameId = requestAnimationFrame(animate);
  });
}
