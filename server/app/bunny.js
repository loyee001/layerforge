// Read only the bundled binary STL shared by all color previews.
async function readBunny() {
  const response = await fetch('/bunny.stl');
  if (!response.ok) throw new Error('无法读取小兔模型');
  const view = new DataView(await response.arrayBuffer());
  const count = view.byteLength >= 84 ? view.getUint32(80, true) : 0;
  if (!count || count > 10000 || view.byteLength !== 84 + count * 50) {
    throw new Error('小兔模型数据不完整');
  }
  const points = new Float32Array(count * 9);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let face = 0; face < count; face++) {
    const start = 84 + face * 50 + 12; // Skip the stored face normal.
    for (let j = 0; j < 9; j++) {
      const value = view.getFloat32(start + j * 4, true);
      points[face * 9 + j] = value;
      const axis = j % 3;
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
  }
  const center = min.map((v, i) => (v + max[i]) / 2);
  const span = Math.max(...max.map((v, i) => v - min[i]));
  if (!(span > 0 && Number.isFinite(span))) throw new Error('小兔模型尺寸无效');
  for (let i = 0; i < points.length; i++) points[i] = (points[i] - center[i % 3]) / span;
  return points;
}

let geometry;
const mounts = new WeakMap();

/**
 * @param {HTMLElement} container
 * @param {string|string[]} colorHex
 * @returns {Promise<{setColor: (hex: string|string[]) => void, reset: () => void, dispose: () => void}>}
 */
export async function mountBunny(container, colorHex) {
  // Only the latest effect owns a canvas. A stale Strict Mode cleanup must
  // never remove its successor's canvas or reset its material.
  mounts.get(container)?.viewer?.dispose();
  const slot = {};
  mounts.set(container, slot);
  try {
    geometry ??= readBunny().catch(error => {
      geometry = undefined;
      throw error;
    });
    const points = await geometry;
    if (mounts.get(container) !== slot || !container.isConnected) {
      return { setColor() {}, reset() {}, dispose() {} };
    }
    const viewer = render(container, points, colorHex);
    slot.viewer = viewer;
    return {
      setColor: viewer.setColor,
      reset: viewer.reset,
      dispose() {
        if (mounts.get(container) === slot) mounts.delete(container);
        viewer.dispose();
      },
    };
  } catch (error) {
    if (mounts.get(container) === slot) mounts.delete(container);
    throw error;
  }
}

// Positions are normalized to the object size. Work in camera space with
// an orthographic projection so dimensions remain legible while orbiting.
const vertex = `#version 300 es
in vec3 position;
uniform mat3 view;
uniform vec2 scale, shift;
out vec3 p;
out float layerZ;
void main() {
  layerZ = position.z + .5;
  p = view * position;
  gl_Position = vec4((p.xy - shift) * scale, -p.z * .5, 1.);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 p;
in float layerZ;
uniform vec3 bands[3];
uniform int count;
out vec4 result;
void main() {
  // Face normals from the geometry, independent of STL winding / stored normals.
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  float key = max(0., dot(n,vec3(-.56, .69, .46)));
  float side = max(0., dot(n,vec3(.80, .56, .19)));
  float light = .29 + .14*n.y + .67*key + .21*side;
  float glint = .26*pow(key, 2.4) + .19*pow(side, 4.) + .09*pow(1.-n.z, 4.);
  vec3 tint = bands[clamp(int(layerZ*float(count)),0,count-1)];
  vec3 base = mix(tint * vec3(.24,.34,.40), tint, light);
  result = vec4(base + (1.-base)*glint, 1.);
}`;

function hardware(gl, points) {
  const program = gl.createProgram();
  function attach(type, code) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, vertex);
  attach(gl.FRAGMENT_SHADER, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    throw new Error('此设备无法显示 3D 模型');
  }
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'position');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0);
  const uniform = (name) => gl.getUniformLocation(program, name);
  const view = uniform('view'),
    scale = uniform('scale'),
    shift = uniform('shift'),
    tint = uniform('bands[0]'), count = uniform('count');
  return {
    draw({ width, height, axes, zoom, center, color }) {
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix3fv(view, false, axes);
      gl.uniform2f(scale, (zoom * 2) / width, (zoom * 2) / height);
      gl.uniform2fv(shift, center);
      gl.uniform1i(count, color.length / 3);
      gl.uniform3fv(tint, color);
      gl.drawArrays(gl.TRIANGLES, 0, points.length / 3);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

// A small z-buffer keeps the preview interactive even without WebGL.
// Uses the same camera, flat normals and lighting as the shader.
function software(ctx, points) {
  if (!ctx) throw new Error('当前浏览器不支持模型预览');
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

function palette(value) {
  const hexes = Array.isArray(value) ? value : [value];
  return (hexes.length ? hexes.slice(0,3) : ['#ffffff']).flatMap(tint);
}

function tint(value) {
  let hex = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value) ? value.slice(1) : 'ffffff';
  if (hex.length === 3) hex = [...hex].map(c => c + c).join('');
  return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
}

function render(container, points, initialColor) {
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, {
    display: 'block',
    width: '100%',
    height: '100%',
    touchAction: 'none',
    cursor: 'grab',
  });
  canvas.setAttribute('aria-label', '几何小兔，拖动旋转，双指或滚轮缩放，双击复位');
  canvas.tabIndex = 0;
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true });
  let renderer = gl ? hardware(gl, points) : software(canvas.getContext('2d'), points);
  const bounds = fit(points);
  let yaw = yaw0,
    pitch = pitch0,
    factor = 1,
    color = palette(initialColor),
    frame = 0,
    disposed = false;
  function draw() {
    frame = 0;
    const cw = container.clientWidth,
      ch = container.clientHeight;
    if (!cw || !ch || disposed) return;
    const fitScale = Math.min((cw * 0.84) / bounds.width, (ch * 0.83) / bounds.height);
    const dpr = Math.min(
      Math.max(1.5, devicePixelRatio),
      2,
      (gl ? 2048 : 960) / Math.max(cw, ch),
    );
    const width = Math.max(1, Math.round(cw * dpr)),
      height = Math.max(1, Math.round(ch * dpr));
    if (width !== canvas.width || height !== canvas.height) {
      canvas.width = width;
      canvas.height = height;
    }
    const zoom = factor * fitScale * dpr;
    const center = [bounds.center[0], bounds.center[1] - (0.025 * height) / zoom];
    const sx = Math.max(1, (bounds.width * zoom * 0.7) / dpr);
    const sy = Math.min(ch * 0.088, sx * 0.25);
    const base = ch * 0.475 + (bounds.height * zoom * 0.444) / dpr;
    canvas.style.background =
      'radial-gradient(ellipse ' +
      sx +
      'px ' +
      sy +
      'px at 50% ' +
      base +
      'px, rgba(19,55,51,.28), rgba(36,66,65,.115) 50%, transparent 100%)';
    renderer.draw({ width, height, axes: axesAt(yaw, pitch), zoom, center, color });
  }
  function update() {
    if (!disposed && !frame) frame = requestAnimationFrame(draw);
  }
  function reset() {
    yaw = yaw0;
    pitch = pitch0;
    factor = 1;
    update();
  }
  function rotate(dx, dy) {
    yaw -= dx;
    pitch = Math.max(-1.55, Math.min(1.55, pitch + dy));
    update();
  }
  function scale(n) {
    factor = Math.max(0.3, Math.min(4, factor * n));
    update();
  }
  const abort = new AbortController();
  const pointers = new Map();
  const listen = (type, handler) =>
    canvas.addEventListener(type, handler, { signal: abort.signal, passive: false });
  if (gl) {
    listen('webglcontextlost', (e) => e.preventDefault());
    listen('webglcontextrestored', () => {
      renderer = hardware(gl, points);
      update();
    });
  }
  listen('pointerdown', (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = 'grabbing';
    pointers.set(e.pointerId, e);
  });
  listen('pointermove', (e) => {
    const old = pointers.get(e.pointerId);
    if (!old) return;
    if (pointers.size === 1) {
      rotate((e.clientX - old.clientX) * 0.012, (e.clientY - old.clientY) * 0.012);
    } else {
      const other = Array.from(pointers.values()).find((p) => p.pointerId !== e.pointerId);
      const distance = (p) => Math.hypot(other.clientX - p.clientX, other.clientY - p.clientY);
      scale(distance(e) / Math.max(1, distance(old)));
    }
    pointers.set(e.pointerId, e);
  });
  listen('lostpointercapture', (e) => {
    pointers.delete(e.pointerId);
    if (!pointers.size) canvas.style.cursor = 'grab';
  });
  listen('wheel', (e) => {
    e.preventDefault();
    scale(Math.exp(-e.deltaY * (e.deltaMode === 0 ? 0.002 : 0.04)));
  });
  listen('dblclick', reset);
  listen('keydown', (e) => {
    switch (e.key) {
      case 'ArrowUp':
        rotate(0, 0.16);
        break;
      case 'ArrowDown':
        rotate(0, -0.16);
        break;
      case 'ArrowRight':
        rotate(0.16, 0);
        break;
      case 'ArrowLeft':
        rotate(-0.16, 0);
        break;
      case '+':
      case '=':
        scale(1.12);
        break;
      case '-':
        scale(1 / 1.12);
        break;
      case 'Home':
      case '0':
        reset();
        break;
      default:
        return;
    }
    e.preventDefault();
  });
  const observer = new ResizeObserver(update);
  container.append(canvas);
  observer.observe(container);
  draw();
  return {
    reset,
    setColor(value) {
      color = palette(value);
      update();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      abort.abort();
      pointers.clear();
      renderer.dispose();
      canvas.remove();
    },
  };
}
