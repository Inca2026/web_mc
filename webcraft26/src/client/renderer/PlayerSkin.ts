// Local-only choice. Texture layout/legacy conversion: 26.2 SkinTextureDownloader.java:106-167.
import type { TextureManager } from './TextureManager.js';
import type { HandRenderer } from './hand/HandRenderer.js';
import type { EntityRenderDispatcher } from './entity/EntityRenderDispatcher.js';
import { ALL_LAYERS } from './entity/model/AvatarMesh.js';
import { createPlayerModel } from './entity/model/EntityModels.js';

// public/mc/textures/entity/player/{wide,slim}.
export const PRESETS = ['steve', 'alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'sunny', 'zuri'];
const KEY = 'webcraft26.playerSkin.v1';
interface Choice { name: string; slim: boolean; layers: number; custom?: string; }
const defaults = (): Choice => ({ name: 'steve', slim: false, layers: ALL_LAYERS });

function normalized(image: HTMLImageElement): HTMLCanvasElement {
  const old = image.naturalHeight === 32;
  if (image.naturalWidth !== 64 || (!old && image.naturalHeight !== 64)) throw new Error('64×64 / 64×32 PNG');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, 64, 64);
  const rgba = data.data;
  const at = (x: number, y: number) => (64 * y + x) * 4;
  if (old) {
    // Mirror the right limbs face by face. Transfer offsets come from copyRect.
    for (const [x, y, dx, h] of [[4,16,16,4],[8,16,16,4],[0,20,24,12],[4,20,16,12],
      [8,20,8,12],[12,20,16,12],[44,16,-8,4],[48,16,-8,4],[40,20,0,12],
      [44,20,-8,12],[48,20,-16,12],[52,20,-8,12]]) {
      for (let j = 0; j < h; j++) for (let i = 0; i < 4; i++) {
        const src = at(x + 3 - i, y + j);
        rgba.copyWithin(at(x + dx + i, y + j + 32), src, src + 4);
      }
    }
    let opaque = true;
    for (let y = 0; y < 32; y++) for (let x = 32; x < 64; x++) if (rgba[at(x,y)+3] < 128) opaque = false;
    if (opaque) for (let y = 0; y < 16; y++) for (let x = 32; x < 64; x++) rgba[at(x,y)+3] = 0;
  }
  for (const [x0, y0, x1, y1] of [[0,0,32,16],[0,16,64,32],[16,48,48,64]]) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgba[at(x,y)+3] = 255;
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

async function loadPng(blob: Blob): Promise<HTMLCanvasElement> {
  // Check IHDR before decoding; never decode an arbitrary large image as a skin.
  const bytes = new DataView(await blob.slice(0, 24).arrayBuffer());
  if (bytes.byteLength < 24 || bytes.getUint32(0) !== 0x89504e47 || bytes.getUint32(4) !== 0x0d0a1a0a
    || bytes.getUint32(12) !== 0x49484452 || bytes.getUint32(16) !== 64 || ![32, 64].includes(bytes.getUint32(20))) {
    throw new Error('64×64 / 64×32 PNG');
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image(); image.src = url;
    await image.decode();
    return normalized(image);
  } finally { URL.revokeObjectURL(url); }
}

export class PlayerSkin {
  private choice = defaults();
  private image!: HTMLCanvasElement;
  private request = 0;
  saved = true;
  get current(): Readonly<Choice> { return this.choice; }
  constructor(private textures: TextureManager, private entities: EntityRenderDispatcher, private hands: HandRenderer) {}

  async init(): Promise<void> {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const c: Choice = JSON.parse(raw);
        if (typeof c.slim === 'boolean' && Number.isInteger(c.layers) && c.layers >= 0 && c.layers <= ALL_LAYERS) {
          if (c.name === 'custom' && c.custom?.startsWith('data:image/png;base64,')) {
            const bytes = Uint8Array.from(atob(c.custom.split(',')[1]), ch => ch.charCodeAt(0));
            this.apply(c, await loadPng(new Blob([bytes])), false); return;
          }
          if (PRESETS.includes(c.name)) { await this.preset(c.name, c.slim, c.layers, false); return; }
        }
      }
    } catch (err) { this.saved = false; console.warn('Cannot restore local skin; using default', err); }
    await this.preset('steve', false, ALL_LAYERS, false);
  }

  async preset(name: string, slim: boolean, layers = this.choice.layers, save = true): Promise<void> {
    if (!PRESETS.includes(name)) throw new Error('Unknown skin');
    const version = ++this.request;
    const img = await this.textures.image(`entity/player/${slim ? 'slim' : 'wide'}/${name}`);
    if (version === this.request) this.apply({ name, slim, layers }, normalized(img), save);
  }
  async upload(file: File): Promise<void> {
    const version = ++this.request;
    const image = await loadPng(file);
    if (version === this.request) this.apply({ ...this.choice, name: 'custom', custom: image.toDataURL() }, image, true);
  }
  async toggleArms(): Promise<void> {
    if (!this.choice.custom) return this.preset(this.choice.name, !this.choice.slim);
    ++this.request;
    this.apply({ ...this.choice, slim: !this.choice.slim }, this.image, true);
  }
  toggleLayer(index: number): void {
    ++this.request;
    this.apply({ ...this.choice, layers: this.choice.layers ^ (1 << index) }, this.image, true);
  }
  private apply(choice: Choice, image: HTMLCanvasElement, save: boolean): void {
    const pixels = image.getContext('2d')!.getImageData(0, 0, 64, 64).data;
    const model = createPlayerModel(choice.slim, choice.layers, pixels);
    const texture = this.entities.setAvatar(image, model);
    this.hands.setAvatar(texture, model);
    this.choice = choice; this.image = image;
    if (save) {
      try { localStorage.setItem(KEY, JSON.stringify(choice)); this.saved = true; }
      catch { this.saved = false; }
    }
  }
}
