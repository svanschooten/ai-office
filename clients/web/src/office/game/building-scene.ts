/**
 * The whole building from outside: its floors stacked, a window lit for
 * each person, and who takes the air on the roof. Labels are the
 * page's own HTML; this says where they go.
 */
import Phaser from 'phaser';
import { fitZoom } from '../iso';
import { goesTo } from '../model';
import { PALETTES } from '../palette';
import { FRONT, SIDE, STOREY, stack, type Stack, type Storey } from '../stack';
import { controls, onResize, type Controls } from './controls';
import type { GameState } from './state';

/** What has to fit beside the stack: its labels. */
const LABELS = 130;
/** The skyline's width in the art, and how many stand side by side. */
const SKYLINE = 252;
/** Where people stand on the roof, in its tiles. */
const ON_ROOF = [[4.4, 1.6], [2.4, 1.8], [5.2, 3], [3.6, 1.1], [6.3, 1.4], [2.8, 3.4]] as const;

export class BuildingScene extends Phaser.Scene {
  private parts: Phaser.GameObjects.Image[] = [];
  private outline: Phaser.GameObjects.Image | undefined;
  private stack: Stack = stack(0, 0);
  private storeys: readonly Storey[] = [];
  private controls!: Controls;
  private looked = false;

  constructor(private readonly state: GameState) {
    super('building');
  }

  create() {
    this.parts = [];
    this.looked = false;
    const camera = this.cameras.main;
    camera.setBackgroundColor(PALETTES[this.state.theme].background);
    this.controls = controls(this, this.state.wheel, {
      wheel: (up, zoom) => {
        this.looked = true;
        if (zoom) camera.setZoom(Phaser.Math.Clamp(camera.zoom + (up ? 1 : -1), 1, 4));
        // A building taller than the stage scrolls
        else if (this.stack.height * camera.zoom > this.scale.height) {
          const middle = camera.scrollY + camera.height / 2 + (up ? -2 : 2) * STOREY;
          const { top, height } = this.stack;
          camera.centerOn(camera.scrollX + camera.width / 2, Phaser.Math.Clamp(middle, top, top + height));
        }
        this.labels();
      },
      moved: () => {
        this.looked = true;
        this.labels();
      },
    });
    onResize(this, () => {
      if (!this.looked) this.fit();
      this.labels();
    });
    this.refresh();
  }

  /** Show all of it again, after looking around. */
  overview() {
    this.looked = false;
    this.fit();
    this.labels();
  }

  /** Draw what the state says now. */
  refresh() {
    const { view } = this.state;
    if (view.kind !== 'building') return;
    const grown = view.storeys.length !== this.storeys.length || this.parts.length === 0;
    // Another project in the place of one: as many floors, other labels
    const changed = grown || view.storeys.some((s, i) => s.id !== this.storeys[i]?.id);
    if (view.storeys !== this.storeys || this.parts.length === 0) {
      this.storeys = view.storeys;
      this.draw();
    }
    if (grown && !this.looked) this.fit();
    if (changed) this.labels();
    this.mark(view.marked);
  }

  private draw() {
    for (const part of this.parts) part.destroy();
    const basement = this.storeys.filter(s => s.look === 'basement').length;
    this.stack = stack(this.storeys.length, basement);
    this.parts = [];
    for (const i of [-2, -1, 0, 1, 2]) this.part(i * SKYLINE, 40, 'skyline');
    this.part(0, 0, 'ground');
    // From the bottom up: each floor hides the top of the one below
    for (let i = this.storeys.length - 1; i >= 0; i--) this.storey(this.storeys[i]!, this.stack.bases[i]!);
    this.outline = this.part(0, 0, 'outline').setVisible(false);
  }

  private storey(storey: Storey, y: number) {
    const body = this.part(0, y, storey.look);
    body.setInteractive({ pixelPerfect: true, useHandCursor: goesTo(storey) });
    body.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (this.controls.clicked(p) && goesTo(storey)) this.state.report.onFloor(storey.id);
    });
    body.on('pointerover', () => this.state.report.onHover(storey.id));
    body.on('pointerout', () => this.state.report.onHover(undefined));
    if (storey.look === 'roof') {
      ON_ROOF.slice(0, storey.lights.length).forEach(([x, d]) => this.part((x - d) * 16, y + (x + d) * 8, 'roof-person'));
    }
    // The lobby's windows are its front
    if (storey.look === 'storey') {
      storey.lights.forEach((light, k) => {
        // The front from the left, then the side
        if (k < FRONT) this.part(k * 16, y + k * 8, `window-front-${light}`);
        else this.part((k - FRONT) * -16, y + (k - FRONT) * 8, `window-side-${light}`);
      });
    }
  }

  private part(x: number, y: number, frame: string) {
    const image = this.add.image(x, y, 'building', frame);
    this.parts.push(image);
    return image;
  }

  private mark(id: string | undefined) {
    const at = this.storeys.findIndex(s => s.id === id);
    const y = this.stack.bases[at];
    this.outline?.setVisible(y !== undefined).setPosition(0, y ?? 0);
  }

  private fit() {
    const camera = this.cameras.main;
    const { width, height, top } = this.stack;
    camera.setZoom(fitZoom(this.scale.width, this.scale.height, width + LABELS, height, { max: 3, crop: 0.1 }));
    camera.centerOn((FRONT - SIDE) * 8 + LABELS / 2, top + height / 2);
  }

  /** Beside the building's right edge, at the middle of each floor. */
  private labels() {
    const camera = this.cameras.main;
    const x = FRONT * 16 + 6;
    const y = FRONT * 8 - STOREY / 2;
    const { width, height, zoom, scrollX, scrollY } = camera;
    this.state.report.onLabels(
      this.storeys.map((s, i) => ({
        id: s.id,
        x: Math.round((x - scrollX - width / 2) * zoom + width / 2),
        y: Math.round((y + this.stack.bases[i]! - scrollY - height / 2) * zoom + height / 2),
      }))
    );
  }
}
