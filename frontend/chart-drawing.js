export function prepareCanvas(element) {
  const context = element.getContext('2d');
  const { width, height } = element.getBoundingClientRect();
  if (!context || !width || !height) return null;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  element.width = Math.round(width * ratio);
  element.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.font = '12px -apple-system, BlinkMacSystemFont, sans-serif';
  context.textBaseline = 'middle';
  return { context, width, height };
}

export function drawSeries(context, values, x, y, color, lineWidth = 1.5) {
  context.strokeStyle = color;
  context.lineWidth = lineWidth;
  context.beginPath();
  let connected = false;
  values.forEach((value, index) => {
    if (!Number.isFinite(value)) {
      connected = false;
      return;
    }
    const px = x(index);
    const py = y(value);
    if (connected) context.lineTo(px, py);
    else {
      context.moveTo(px, py);
      context.lineTo(px + 0.2, py);
      context.moveTo(px, py);
    }
    connected = true;
  });
  context.stroke();
  context.lineWidth = 1;
}
