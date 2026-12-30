import { WGSL } from './shaders';

/** The numbers of the WebGPU standard, which TypeScript's own types leave out. */
export const USE = {
  written: 0x08,
  vertex: 0x20,
  uniform: 0x40,
  storage: 0x80,
};
export const DRAWN_ON = 0x10;
export const TEXTURE_USE = 0x04 | 0x02 | DRAWN_ON;
/** Strips a frame may have: the ways, and the pulses on them. */
export const STRIPS = 12_000;
/** Numbers of one. */
export const STRIP = 16;

export const MIPS = 4;

export type Gear = ReturnType<typeof gearOf>;

/** What does not depend on a project: the programs, the letters, and what every frame writes. */
export function gearOf(
  device: GPUDevice,
  format: GPUTextureFormat,
  codeFont: string,
) {
  const module = device.createShaderModule({ code: WGSL });
  const [V, F] = [1, 2]; // where a binding is seen: vertex, fragment
  const stored = { type: 'read-only-storage' } as const;
  const main = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: V | F, buffer: {} },
      { binding: 1, visibility: V, buffer: stored },
      { binding: 2, visibility: V, buffer: stored },
      { binding: 3, visibility: F, buffer: stored },
      { binding: 4, visibility: F, texture: {} },
      { binding: 5, visibility: F, sampler: {} },
    ],
  });
  const lid = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: V | F, buffer: {} },
      { binding: 1, visibility: F, texture: {} },
    ],
  });
  const over: GPUBlendComponent = {
    srcFactor: 'one',
    dstFactor: 'one-minus-src-alpha',
  };
  const program = (
    vertex: string,
    fragment: string,
    o: {
      isSolid?: boolean;
      groups?: GPUBindGroupLayout[];
      buffers?: GPUVertexBufferLayout[];
    } = {},
  ) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({
        bindGroupLayouts: o.groups ?? [main],
      }),
      vertex: { module, entryPoint: vertex, buffers: o.buffers ?? [] },
      fragment: {
        module,
        entryPoint: fragment,
        targets: [
          {
            format,
            ...(o.isSolid ? {} : { blend: { color: over, alpha: over } }),
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
      depthStencil: {
        format: 'depth32float',
        depthWriteEnabled: o.isSolid === true,
        depthCompare: 'greater-equal',
      },
      multisample: { count: 4 },
    });

  // The letters, 16 in a row, from the space on.
  const [w, h] = [52, 130];
  const atlas = device.createTexture({
    size: [w * 16, h * 6],
    format: 'rgba8unorm',
    mipLevelCount: MIPS,
    usage: TEXTURE_USE,
  });
  for (let m = 0; m < MIPS; m++) {
    const c = document.createElement('canvas');
    c.width = (w * 16) >> m;
    c.height = (h * 6) >> m;
    const g = c.getContext('2d')!;
    g.scale(1 / (1 << m), 1 / (1 << m));
    g.fillStyle = 'black';
    g.fillRect(0, 0, w * 16, h * 6);
    g.fillStyle = 'white';
    g.font = `500 84px ${codeFont}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let i = 1; i < 95; i++)
      g.fillText(
        String.fromCharCode(32 + i),
        ((i % 16) + 0.5) * w,
        (Math.floor(i / 16) + 0.52) * h,
        w,
      );
    device.queue.copyExternalImageToTexture(
      { source: c },
      { texture: atlas, mipLevel: m },
      [c.width, c.height],
    );
  }
  const attribute = (shaderLocation: number): GPUVertexAttribute => ({
    shaderLocation,
    offset: shaderLocation * 16,
    format: 'float32x4',
  });
  return {
    main,
    lid,
    boxes: program('boxV', 'boxF', { isSolid: true }),
    lines: program('lineV', 'lineF'),
    lids: program('panV', 'panF', { groups: [main, lid] }),
    ways: program('stripV', 'stripF', {
      buffers: [
        {
          arrayStride: STRIP * 4,
          stepMode: 'instance',
          attributes: [0, 1, 2, 3].map(attribute),
        },
      ],
    }),
    atlas: atlas.createView(),
    sampler: device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      maxAnisotropy: 8,
    }),
    uniform: device.createBuffer({
      size: 128,
      usage: USE.uniform | USE.written,
    }),
    strips: device.createBuffer({
      size: STRIPS * STRIP * 4,
      usage: USE.vertex | USE.written,
    }),
    small: [1, 2, 3].map(() => document.createElement('canvas')),
  };
}
