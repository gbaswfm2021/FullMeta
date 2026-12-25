import { fieldColor } from '@fullmeta/module/shared/plots/field-color.js';

/** Draw a numeric color scale supplied by the caller. */
export function drawColorbar({ context: ctx, width, height, range, label = '', units = '', color = fieldColor }) {
  if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite))
    throw new TypeError('Colorbar range must contain two finite numbers.');
  if (range[0] > range[1])
    throw new RangeError('Colorbar minimum must not exceed maximum.');
  ctx.font = '10px system-ui';
  ctx.textAlign = 'left';
  const minimum = Number(range[0].toPrecision(3));
  const maximum = Number(range[1].toPrecision(3));
  const measureLabel = value => {
    const text = String(value);
    return ctx.measureText?.(text)?.width ?? text.length * 6;
  };
  const barWidth = 12, labelOffset = barWidth + 5, rightPadding = 4;
  const labelWidth = Math.max(measureLabel(minimum), measureLabel(maximum));
  const x = Math.max(18, width - Math.max(48, labelOffset + labelWidth + rightPadding));
  const labelSpace = Math.max(0, width - x - labelOffset - rightPadding);
  const y = 42, h = Math.max(80, Math.min(height - 125, 270));
  const gradient = ctx.createLinearGradient(0, y + h, 0, y);
  for (let index = 0; index <= 20; index++) gradient.addColorStop(index / 20, color(range[0] + (range[1] - range[0]) * index / 20, range));
  ctx.fillStyle = gradient;
  ctx.fillRect(x, y, barWidth, h);
  ctx.strokeStyle = '#a9b7c8';
  ctx.strokeRect(x, y, barWidth, h);
  ctx.fillStyle = '#d6e0eb';
  if (range[0] === range[1]) ctx.fillText(minimum, x + labelOffset, y + h / 2, labelSpace);
  else {
    ctx.fillText(maximum, x + labelOffset, y + 4, labelSpace);
    ctx.fillText(minimum, x + labelOffset, y + h, labelSpace);
  }
  ctx.save();
  ctx.translate(x - 7, y + h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillText(units ? `${label} (${units})` : label, 0, 0);
  ctx.restore();
}
