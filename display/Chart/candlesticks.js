/**
 * @param {CanvasRenderingContext2D} context
 * @param {Array<{open:number, high:number, low:number, close:number, volume?:number}>} bars
 * @param {{x:(index:number)=>number, y:(price:number)=>number, width:number,
 *   rising:string, falling:string, volume?:{top:number,height:number,max:number}}} options
 */
export function drawCandlesticks(context, bars, { x, y, width, rising, falling, volume }) {
  if (!(width > 0) || !Number.isFinite(width)) throw new RangeError('Expected a positive candle width');
  context.save();
  try {
    context.lineWidth = 1;
    let alpha = context.globalAlpha;
    bars.forEach((bar, index) => {
      let { open, high, low, close } = bar;
      if (![open, high, low, close].every(Number.isFinite)) return;
      if (low > Math.min(open, close) || high < Math.max(open, close)) return;
      let center = x(index);
      let start = y(open);
      let end = y(close);
      let color = close >= open ? rising : falling;
      context.fillStyle = color;
      context.strokeStyle = color;
      context.beginPath();
      context.moveTo(center, y(high));
      context.lineTo(center, y(low));
      context.stroke();
      let left = center - width / 2;
      context.fillRect(left, Math.min(start, end), width, Math.max(1, Math.abs(end - start)));
      if (volume?.max > 0 && Number.isFinite(bar.volume) && bar.volume > 0) {
        let height = Math.min(1, bar.volume / volume.max) * volume.height;
        context.globalAlpha = alpha * 0.35;
        context.fillRect(left, volume.top + volume.height - height, width, height);
        context.globalAlpha = alpha;
      }
    });
  } finally {
    context.restore();
  }
}
