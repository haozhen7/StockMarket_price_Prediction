const viewportMargin = 12;
const arrowGap = 9;
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

export function animatePopup(element) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || typeof element.animate !== 'function') return null;
  return element.animate([
    { transform: 'scale(.04)', opacity: 0 },
    { transform: 'scale(1)', opacity: 1 },
  ], { duration: 260, easing: 'cubic-bezier(.19, .72, .28, 1)', fill: 'both' });
}

function positionHelp(button, bubble) {
  const anchor = button.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = (viewport?.offsetLeft ?? 0) + viewportMargin;
  const top = (viewport?.offsetTop ?? 0) + viewportMargin;
  const right = left + (viewport?.width ?? document.documentElement.clientWidth) - 2 * viewportMargin;
  const bottom = top + (viewport?.height ?? window.innerHeight) - 2 * viewportMargin;
  if (!anchor.width || !anchor.height || anchor.right < left || anchor.left > right || anchor.bottom < top || anchor.top > bottom) return false;

  bubble.style.maxWidth = `${right - left}px`;
  const width = bubble.offsetWidth;
  const height = bubble.offsetHeight;
  const centerX = anchor.left + anchor.width / 2;
  const centerY = anchor.top + anchor.height / 2;
  const spaceBelow = bottom - anchor.bottom;
  const spaceAbove = anchor.top - top;
  let placement, x, y;

  if (right - anchor.right >= width + arrowGap) {
    placement = 'right';
    x = anchor.right + arrowGap;
    y = centerY - height / 2;
  } else if (anchor.left - left >= width + arrowGap) {
    placement = 'left';
    x = anchor.left - width - arrowGap;
    y = centerY - height / 2;
  } else {
    placement = spaceBelow >= height + arrowGap || spaceBelow >= spaceAbove ? 'below' : 'above';
    x = centerX - width / 2;
    y = placement === 'below' ? anchor.bottom + arrowGap : anchor.top - height - arrowGap;
  }

  x = clamp(x, left, right - width);
  y = clamp(y, top, bottom - height);
  bubble.style.left = `${x}px`;
  bubble.style.top = `${y}px`;
  bubble.style.transformOrigin = `${centerX - x}px ${centerY - y}px`;
  bubble.style.setProperty('--help-tail-x', `${clamp(centerX - x, 15, width - 15)}px`);
  bubble.style.setProperty('--help-tail-y', `${clamp(centerY - y, 15, height - 15)}px`);
  bubble.dataset.placement = placement;
  return true;
}

export function startSectionHelp() {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let active;

  function hide() {
    const { button, bubble, animation } = active;
    active = null;
    animation?.cancel();
    bubble.hidePopover?.();
    bubble.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    button.removeAttribute('aria-describedby');
  }

  function updatePosition() {
    if (active && !positionHelp(active.button, active.bubble)) hide();
  }

  function setExpanded(expanded) {
    if (active.expanded === expanded) return;
    active.expanded = expanded;
    active.button.setAttribute('aria-expanded', String(expanded));
    if (active.animation && !reducedMotion.matches) active.animation.reverse();
    else if (!expanded) hide();
  }

  function show(button) {
    const bubble = document.getElementById(button.getAttribute('aria-controls'));
    if (!bubble) return;
    if (active) hide();

    const nativePopover = typeof bubble.showPopover === 'function';
    if (nativePopover) bubble.setAttribute('popover', 'manual');
    else document.body.append(bubble);
    bubble.setAttribute('role', 'tooltip');
    bubble.hidden = false;
    bubble.showPopover?.();
    active = { button, bubble, expanded: true, animation: null };
    updatePosition();
    if (!active) return;

    button.setAttribute('aria-expanded', 'true');
    button.setAttribute('aria-describedby', bubble.id);
    const animation = animatePopup(bubble);
    active.animation = animation;
    if (!animation) return;
    animation.onfinish = () => {
      if (active?.animation === animation && !active.expanded) hide();
    };
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('.section-help-button');
    if (button) {
      if (active?.button === button) setExpanded(!active.expanded);
      else show(button);
    } else if (active?.expanded && !active.bubble.contains(event.target)) setExpanded(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !active?.expanded) return;
    event.preventDefault();
    setExpanded(false);
  });
  window.addEventListener('scroll', updatePosition, { passive: true, capture: true });
  window.addEventListener('resize', updatePosition);
  window.visualViewport?.addEventListener('resize', updatePosition);
  window.visualViewport?.addEventListener('scroll', updatePosition);
}
