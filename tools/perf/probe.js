// Put into the page before its own code by scripts/check-perf.ts: counts what the page holds on the graphics chip
// (buffers, textures, renderbuffers), the shaders it builds, when he is first drawn, and times WebGPU's render passes.
// Plain JavaScript, so nothing rewrites it on the way in.
(() => {
  window.__name = (f) => f; // tsx names the functions handed to the page with a helper the page lacks
  const perf = (window.__perf = { buffers: 0, textures: 0, pipelines: 0, syncPipelines: 0, syncMs: 0, programs: 0, programMs: 0, shown: 0, longest: 0, over50: 0, passes: null, sampled: 0 });
  let last = performance.now();
  const tick = () => {
    const now = performance.now(), gap = now - last;
    last = now;
    if (gap > 50) (perf.over50 += gap), (perf.longest = Math.max(perf.longest, gap));
    if (!perf.shown && window.__owynStats && window.__owynStats().drawCalls > 8) perf.shown = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  const wrap = (proto, name, make) => {
    if (proto && proto[name]) proto[name] = make(proto[name]);
  };
  /** what each object holds now, so that it can be taken off again */
  const held = new WeakMap();
  const live = new Map();
  const hold = (kind, o, bytes, name) => {
    if (!o) return;
    perf[kind] += bytes - (held.get(o) || 0);
    held.set(o, bytes);
    if (bytes) live.set(o, { kind, bytes, name: name || (live.get(o) || {}).name || '' });
    else live.delete(o);
  };
  /** the biggest things held, the same kind and size counted together */
  perf.biggest = (n = 12) => {
    const by = {};
    for (const x of live.values()) {
      const k = `${x.kind} ${x.name || (x.bytes / 1e6).toFixed(1) + ' MB'}`;
      (by[k] ||= { bytes: 0, count: 0 }).bytes += x.bytes;
      by[k].count++;
    }
    return Object.entries(by).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, n).map(([name, v]) => ({ name, MB: Math.round(v.bytes / 1e5) / 10, count: v.count }));
  };

  // WebGPU
  const bytesPerPixel = (f) => {
    if (/^(bc1|bc4|etc2-rgb8|eac-r11)/.test(f)) return 0.5;
    if (/^(bc|etc2|eac|astc-4x4)/.test(f)) return 1;
    if (/32float|32uint|32sint/.test(f)) return /^rgba/.test(f) ? 16 : /^rg/.test(f) ? 8 : 4;
    if (/16/.test(f) && !/^depth16/.test(f)) return /^rgba/.test(f) ? 8 : /^rg/.test(f) ? 4 : 2;
    if (/^depth32float-stencil8/.test(f)) return 5;
    if (/^depth16/.test(f)) return 2;
    if (/^(rgba8|bgra8|rgb10|rg11|rgb9|depth)/.test(f)) return 4;
    return /^rg8/.test(f) ? 2 : 1;
  };
  const D = window.GPUDevice && GPUDevice.prototype;
  wrap(D, 'createBuffer', (real) => function (d) {
    const b = real.call(this, d);
    hold('buffers', b, d.size);
    return b;
  });
  wrap(window.GPUBuffer && GPUBuffer.prototype, 'destroy', (real) => function () {
    hold('buffers', this, 0);
    return real.call(this);
  });
  const about = new WeakMap();
  wrap(D, 'createTexture', (real) => function (d) {
    const t = real.call(this, d);
    const s = d.size, w = s.width ?? s[0], h = s.height ?? s[1] ?? 1, layers = s.depthOrArrayLayers ?? s[2] ?? 1;
    let bytes = 0;
    for (let i = 0; i < (d.mipLevelCount || 1); i++) bytes += Math.max(1, w >> i) * Math.max(1, h >> i) * layers * bytesPerPixel(d.format) * (d.sampleCount || 1);
    hold('textures', t, bytes, `${w}x${h}${layers > 1 ? `x${layers}` : ''} ${d.format}${(d.mipLevelCount || 1) > 1 ? ' mips' : ''}${(d.sampleCount || 1) > 1 ? ` x${d.sampleCount}` : ''}`);
    about.set(t, { w, h, format: d.format, samples: d.sampleCount || 1 });
    return t;
  });
  const T = window.GPUTexture && GPUTexture.prototype;
  wrap(T, 'destroy', (real) => function () {
    hold('textures', this, 0);
    return real.call(this);
  });
  wrap(T, 'createView', (real) => function (d) {
    const v = real.call(this, d);
    about.set(v, about.get(this) || { w: this.width, h: this.height, format: this.format, samples: this.sampleCount });
    return v;
  });
  for (const name of ['createRenderPipeline', 'createRenderPipelineAsync'])
    wrap(D, name, (real) => function (d) {
      const t = performance.now();
      const p = real.call(this, d);
      perf.pipelines++;
      if (name === 'createRenderPipeline') perf.syncPipelines++, (perf.syncMs += performance.now() - t);
      return p;
    });

  // pass times: while perf.passes is an object, every render pass is timed
  wrap(window.GPUAdapter && GPUAdapter.prototype, 'requestDevice', (real) => function (d = {}) {
    if (!this.features.has('timestamp-query')) return real.call(this, d);
    return real.call(this, { ...d, requiredFeatures: [...(d.requiredFeatures || []), 'timestamp-query'] });
  });
  const deviceOf = new WeakMap(), timed = new WeakMap(), waiting = new WeakMap();
  wrap(D, 'createCommandEncoder', (real) => function (d) {
    const e = real.call(this, d);
    deviceOf.set(e, this);
    return e;
  });
  const E = window.GPUCommandEncoder && GPUCommandEncoder.prototype;
  wrap(E, 'beginRenderPass', (real) => function (d) {
    const device = deviceOf.get(this);
    if (!perf.passes || !device || d.timestampWrites || !device.features.has('timestamp-query')) return real.call(this, d);
    let list = timed.get(this);
    if (!list) timed.set(this, (list = { device, set: device.createQuerySet({ type: 'timestamp', count: 128 }), names: [] }));
    if (list.names.length >= 64) return real.call(this, d);
    const colour = [...(d.colorAttachments || [])].find(Boolean), a = about.get((colour || d.depthStencilAttachment || {}).view) || {};
    const i = list.names.length;
    list.names.push(`${colour ? '' : 'depth only '}${a.w}x${a.h} ${a.format}${a.samples > 1 ? ` x${a.samples}` : ''}`);
    return real.call(this, { ...d, timestampWrites: { querySet: list.set, beginningOfPassWriteIndex: 2 * i, endOfPassWriteIndex: 2 * i + 1 } });
  });
  wrap(E, 'finish', (real) => function (d) {
    const list = timed.get(this);
    if (!list) return real.call(this, d);
    const size = list.names.length * 16;
    const from = list.device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    const to = list.device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    this.resolveQuerySet(list.set, 0, list.names.length * 2, from, 0);
    this.copyBufferToBuffer(from, 0, to, 0, size);
    const commands = real.call(this, d);
    waiting.set(commands, { list, from, to });
    return commands;
  });
  wrap(window.GPUQueue && GPUQueue.prototype, 'submit', (real) => function (all) {
    const out = real.call(this, all);
    for (const c of all) {
      const w = waiting.get(c);
      if (!w) continue;
      w.to.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigUint64Array(w.to.getMappedRange());
        w.list.names.forEach((name, i) => {
          const ms = Number(t[2 * i + 1] - t[2 * i]) / 1e6;
          if (perf.passes && ms >= 0 && ms < 1000) {
            const p = (perf.passes[name] ||= { ms: 0, n: 0 });
            p.ms += ms;
            p.n++;
          }
        });
        for (const x of [w.to, w.from, w.list.set]) x.destroy();
      });
    }
    return out;
  });

  // WebGL
  const G = window.WebGL2RenderingContext && WebGL2RenderingContext.prototype;
  if (!G) return;
  const glBytes = (f) => {
    const c = WebGL2RenderingContext;
    if (f === c.RGBA16F) return 8;
    if (f === c.RGBA32F) return 16;
    if (f === c.R8 || f === c.RED) return 1;
    if (f === c.RG8 || f === c.R16F || f === c.DEPTH_COMPONENT16) return 2;
    return 4;
  };
  const bufferBinding = (gl, target) =>
    gl.getParameter(target === gl.ELEMENT_ARRAY_BUFFER ? gl.ELEMENT_ARRAY_BUFFER_BINDING : target === gl.UNIFORM_BUFFER ? gl.UNIFORM_BUFFER_BINDING : gl.ARRAY_BUFFER_BINDING);
  wrap(G, 'bufferData', (real) => function (target, data, ...rest) {
    hold('buffers', bufferBinding(this, target), typeof data === 'number' ? data : data ? data.byteLength : 0);
    return real.call(this, target, data, ...rest);
  });
  wrap(G, 'deleteBuffer', (real) => function (b) {
    hold('buffers', b, 0);
    return real.call(this, b);
  });
  /** per texture: bytes of each face and level */
  const levels = new WeakMap();
  const boundTexture = (gl, target) =>
    gl.getParameter(target === gl.TEXTURE_2D ? gl.TEXTURE_BINDING_2D : target === gl.TEXTURE_3D ? gl.TEXTURE_BINDING_3D : target === gl.TEXTURE_2D_ARRAY ? gl.TEXTURE_BINDING_2D_ARRAY : gl.TEXTURE_BINDING_CUBE_MAP);
  const level = (gl, target, key, bytes, name) => {
    const t = boundTexture(gl, target);
    if (!t) return;
    const m = levels.get(t) || new Map();
    levels.set(t, m.set(key, bytes));
    hold('textures', t, [...m.values()].reduce((a, b) => a + b, 0), name);
  };
  wrap(G, 'texImage2D', (real) => function (...a) {
    const [target, mip, format] = a, source = a.length === 6 ? a[5] : null;
    const w = source ? source.videoWidth || source.naturalWidth || source.width : a[3], h = source ? source.videoHeight || source.naturalHeight || source.height : a[4];
    level(this, target, `${target}:${mip}`, w * h * glBytes(format), mip ? undefined : `${w}x${h} gl${format}`);
    return real.apply(this, a);
  });
  wrap(G, 'texImage3D', (real) => function (...a) {
    level(this, a[0], `${a[0]}:${a[1]}`, a[3] * a[4] * a[5] * glBytes(a[2]));
    return real.apply(this, a);
  });
  for (const name of ['texStorage2D', 'texStorage3D'])
    wrap(G, name, (real) => function (...a) {
      const [target, n, format, w, h, depth = 1] = a;
      let bytes = 0;
      for (let i = 0; i < n; i++) bytes += Math.max(1, w >> i) * Math.max(1, h >> i) * depth * glBytes(format);
      level(this, target, 'all', bytes * (target === this.TEXTURE_CUBE_MAP ? 6 : 1), `${w}x${h}${depth > 1 ? `x${depth}` : ''} gl${format}${n > 1 ? ' mips' : ''}`);
      return real.apply(this, a);
    });
  wrap(G, 'generateMipmap', (real) => function (target) {
    const t = boundTexture(this, target), m = t && levels.get(t);
    // three's textures made by texStorage have their levels counted already
    if (m && !m.has('all')) level(this, target, 'mips', [...m].reduce((s, [k, v]) => (k === 'mips' ? s : s + v), 0) / 3);
    return real.call(this, target);
  });
  wrap(G, 'deleteTexture', (real) => function (t) {
    hold('textures', t, 0);
    return real.call(this, t);
  });
  for (const name of ['renderbufferStorage', 'renderbufferStorageMultisample'])
    wrap(G, name, (real) => function (...a) {
      const [samples, format, w, h] = name.endsWith('Multisample') ? a.slice(1) : [1, ...a.slice(1)];
      hold('textures', this.getParameter(this.RENDERBUFFER_BINDING), w * h * glBytes(format) * Math.max(1, samples), `renderbuffer ${w}x${h} x${samples}`);
      return real.apply(this, a);
    });
  wrap(G, 'deleteRenderbuffer', (real) => function (r) {
    hold('textures', r, 0);
    return real.call(this, r);
  });
  wrap(G, 'linkProgram', (real) => function (p) {
    perf.programs++;
    return real.call(this, p);
  });
  // where the page waits for a program that isn't ready
  for (const name of ['getProgramParameter', 'getUniformLocation', 'getActiveUniform'])
    wrap(G, name, (real) => function (...a) {
      const t = performance.now(), out = real.apply(this, a);
      perf.programMs += performance.now() - t;
      return out;
    });
})();
