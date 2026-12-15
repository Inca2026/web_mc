// Options -> skin customization. Layer order follows the PlayerModel child meshes.
import { Screen } from '../Screen.js';
import { Button } from '../../components/Button.js';
import type { GuiGraphics } from '../../GuiGraphics.js';
import { PRESETS } from '../../../renderer/PlayerSkin.js';
import { ALL_LAYERS, LAYERS } from '../../../renderer/entity/model/AvatarMesh.js';

export class SkinScreen extends Screen {
  private turn = 0;
  private status = '';
  private top = 0;
  private left = 0;
  private get zh(): boolean { return String(this.env.deps.options.language).startsWith('zh'); }

  constructor(env: ConstructorParameters<typeof Screen>[0]) { super(env, 'options.skinCustomisation'); }

  private async change(action: Promise<void>): Promise<void> {
    this.status = '';
    try { await action; }
    catch { this.status = this.zh ? '无法载入，请选择 64×64 或 64×32 PNG' : 'Choose a valid 64x64 or 64x32 PNG'; }
    this.init(this.width, this.height);
  }

  protected build(): void {
    const skin = this.env.deps.skin!;
    const { name, slim, layers } = skin.current;
    const zh = this.zh;
    const left = this.left = Math.floor(this.width / 2) - 150;
    const top = this.top = Math.max(22, Math.floor((this.height - 160) / 2));
    const x = left + 116;
    const button = (px: number, y: number, w: number, label: string, fn: () => void) =>
      this.addRenderableWidget(new Button(px, top + y, w, 20, label, fn));
    const pick = (dir: number) => {
      const current = PRESETS.indexOf(name);
      const next = PRESETS[(Math.max(0, current) + dir + PRESETS.length) % PRESETS.length];
      void this.change(skin.preset(next, next === 'alex'));
    };
    button(x, 0, 22, '<', () => pick(-1));
    const title = name === 'custom' ? (zh ? '自定义' : 'Custom') : name[0].toUpperCase() + name.slice(1);
    button(x + 25, 0, 134, title, () => pick(1));
    button(x + 162, 0, 22, '>', () => pick(1));
    button(x, 23, 90, zh ? '导入 PNG' : 'Import PNG', () => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = 'image/png,.png';
      input.onchange = () => { if (input.files?.[0]) void this.change(skin.upload(input.files[0])); };
      input.click();
    });
    button(x + 94, 23, 90, zh ? (slim ? '手臂：细' : '手臂：标准') : (slim ? 'Slim' : 'Classic'),
      () => void this.change(skin.toggleArms()));
    const labels = zh ? ['帽子', '外套', '右袖', '左袖', '右裤腿', '左裤腿']
      : ['Hat', 'Jacket', 'R. sleeve', 'L. sleeve', 'R. pants', 'L. pants'];
    LAYERS.forEach((_, i) => {
      const on = !!(layers & (1 << i));
      const value = zh ? (on ? '开' : '关') : (on ? 'On' : 'Off');
      button(x + (i % 2) * 94, 61 + Math.floor(i / 2) * 23, 90, `${labels[i]}: ${value}`, () => {
        skin.toggleLayer(i); this.init(this.width, this.height);
      });
    });
    button(left, 131, 52, '<', () => { this.turn -= 45; });
    button(left + 56, 131, 52, '>', () => { this.turn += 45; });
    button(x, 131, 90, zh ? '恢复默认' : 'Reset', () => void this.change(skin.preset('steve', false, ALL_LAYERS)));
    button(x + 94, 131, 90, this.t('gui.done'), () => this.back());
  }

  protected renderForeground(g: GuiGraphics, mx: number, my: number): void {
    const { top, left, zh } = this;
    g.drawCenteredString(zh ? '皮肤自定义' : 'Skin Customization', left + 150, top - 17, 0xffffffff, true);
    g.drawCenteredString(zh ? '3D 皮肤层' : '3D skin layers', left + 208, top + 48, 0xffebebeb, true);
    g.fill(left, top, left + 108, top + 128, 0xff000000);
    const hover = mx >= left && mx < left + 108 && my >= top && my < top + 128;
    const yaw = this.turn + (hover ? Math.round((mx - left - 54) / 2) : 0);
    const pitch = hover ? Math.atan((top + 64 - my) / 80) : 0;
    const image = this.env.deps.renderSkinPreview?.(192, yaw, pitch);
    if (image) g.drawCanvas(image, left + 7, top, 94, 128);
    const saved = this.env.deps.skin?.saved;
    const tip = saved ? (zh ? '64×64 / 64×32 PNG · 仅保存在本机' : '64x64 / 64x32 PNG · Saved locally')
      : (zh ? '浏览器无法保存，本次有效' : 'Storage unavailable: session only');
    g.drawCenteredString(this.status || tip, left + 150, top + 158, this.status || !saved ? 0xffff9999 : 0xffcccccc, true);
  }

  protected onKeyPressed(code: string): boolean {
    if (code !== 'ArrowLeft' && code !== 'ArrowRight') return false;
    this.turn += code === 'ArrowLeft' ? -45 : 45;
    return true;
  }
  keyPressed(code: string, char: string, mods: number): boolean {
    if (code === 'Escape') { this.back(); return true; }
    return super.keyPressed(code, char, mods);
  }
}
