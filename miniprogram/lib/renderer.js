// Original color preview, adapted to the native 2D canvas.
// A small z-buffer keeps the preview interactive even without WebGL.
// Uses the same camera, flat normals and lighting as the shader.
function software(ctx, points) {
  if (!ctx) throw new Error('当前设备不支持模型预览');
  const projected = new Float32Array(points.length);
  let pixels, depth;
  return {
    draw({ width, height, axes: a, zoom, center, color }) {
      if (pixels?.width !== width || pixels?.height !== height) {
        pixels = ctx.createImageData(width, height);
        depth = new Float32Array(width * height);
      }
      pixels.data.fill(0);
      depth.fill(-Infinity);
      const dx = width / 2 - center[0] * zoom,
        dy = height / 2 + center[1] * zoom;
      const p = projected;
      for (let i = 0; i < points.length; i += 3) {
        const x = points[i] * zoom,
          y = points[i + 1] * zoom,
          z = points[i + 2] * zoom;
        p[i] = dx + a[0] * x + a[3] * y + a[6] * z;
        p[i + 1] = dy - a[1] * x - a[4] * y - a[7] * z;
        p[i + 2] = a[2] * x + a[5] * y + a[8] * z;
      }
      const rgba = pixels.data, bands = color.length / 3;
      const shades = new Float32Array(color.length);
      for (let i = 0; i < p.length; i += 9) {
        const x = p[i],
          y = p[i + 1],
          z = p[i + 2];
        const ux = p[i + 3] - x,
          uy = p[i + 4] - y,
          uz = p[i + 5] - z;
        const vx = p[i + 6] - x,
          vy = p[i + 7] - y,
          vz = p[i + 8] - z;
        const det = ux * vy - uy * vx;
        if (Math.abs(det) < 1e-7) continue;
        const left = Math.max(0, Math.ceil(Math.min(x, p[i + 3], p[i + 6])));
        const right = Math.min(width - 1, Math.max(x, p[i + 3], p[i + 6]));
        const top = Math.max(0, Math.ceil(Math.min(y, p[i + 4], p[i + 7])));
        const bottom = Math.min(height - 1, Math.max(y, p[i + 4], p[i + 7]));
        if (right < left || bottom < top) continue;
        const gx = (uy * vz - uz * vy) / det,
          gy = (ux * vz - uz * vx) / det;
        const nz = 1 / Math.sqrt(gx * gx + gy * gy + 1),
          nx = gx * nz,
          ny = gy * nz;
        const key = Math.max(0, -0.56 * nx + 0.69 * ny + 0.46 * nz);
        const side = Math.max(0, 0.8 * nx + 0.56 * ny + 0.19 * nz);
        const light = 0.29 + 0.14 * ny + 0.67 * key + 0.21 * side;
        const glint = 0.26 * key ** 2.4 + 0.19 * side ** 4 + 0.09 * (1 - nz) ** 4;
        for (let j=0; j<color.length; j+=3) {
          shades[j]   = 255 * (color[j]   * (0.24 + 0.76 * light) * (1 - glint) + glint);
          shades[j+1] = 255 * (color[j+1] * (0.34 + 0.66 * light) * (1 - glint) + glint);
          shades[j+2] = 255 * (color[j+2] * (0.4 + 0.6 * light) * (1 - glint) + glint);
        }
        // Classify in model space, so the sample stays painted while orbiting.
        const z0 = points[i+2], zu = points[i+5]-z0, zv = points[i+8]-z0;
        for (let py = top; py <= bottom; ++py) {
          for (let px = left; px <= right; ++px) {
            const u = ((px - x) * vy - (py - y) * vx) / det;
            const v = ((py - y) * ux - (px - x) * uy) / det;
            if (u < -0.00001 || v < -0.00001 || u + v > 1.00001) continue;
            const value = z + u * uz + v * vz,
              index = py * width + px;
            if (value <= depth[index]) continue;
            depth[index] = value;
            const layer = bands===1 ? 0 : Math.max(0, Math.min(bands-1,Math.floor((z0+u*zu+v*zv+0.5)*bands))) * 3;
            rgba[index * 4] = shades[layer];
            rgba[index * 4 + 1] = shades[layer+1];
            rgba[index * 4 + 2] = shades[layer+2];
            rgba[index * 4 + 3] = 255;
          }
        }
      }
      ctx.putImageData(pixels, 0, 0);
    },
    dispose() {},
  };
}

const yaw0 = Math.atan2(3, 5),
  pitch0 = Math.atan2(2, Math.hypot(3, 5));
function axesAt(yaw, pitch) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    cp = Math.cos(pitch),
    sp = Math.sin(pitch);
  return [c, -s * sp, s * cp, s, c * sp, -c * cp, 0, cp, sp];
}
function fit(points) {
  const a = axesAt(yaw0, pitch0);
  let left = Infinity,
    right = -Infinity,
    low = Infinity,
    high = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i],
      y = points[i + 1],
      z = points[i + 2];
    const u = a[0] * x + a[3] * y,
      v = a[1] * x + a[4] * y + a[7] * z;
    left = Math.min(u, left);
    right = Math.max(u, right);
    low = Math.min(v, low);
    high = Math.max(v, high);
  }
  return { width: right - left, height: high - low, center: [(left + right) / 2, (low + high) / 2] };
}

function tint(value) {
  let hex = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value) ? value.slice(1) : 'ffffff';
  if (hex.length === 3) hex = [...hex].map(c => c + c).join('');
  return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
}


module.exports = { software, axesAt, fit, tint, yaw0, pitch0 }
