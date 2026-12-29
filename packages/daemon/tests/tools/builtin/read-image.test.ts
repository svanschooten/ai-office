import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  createReadFileTool,
  type ImageViewer,
} from '../../../src/tools/builtin/fileTools';
import { MAX_IMAGES, TurnLedger } from '../../../src/agents/worker/turn-ledger';

const lobby = path.join(__dirname, '../../../../../design/building/lobby.png');

describe('read_file on an image', () => {
  let root: string;
  let images: ImageViewer & { show: ReturnType<typeof vi.fn> };
  const read = (file: string, viewer: ImageViewer | undefined = images) =>
    createReadFileTool(root, undefined, viewer).execute({ path: file });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'image-'));
    fs.copyFileSync(lobby, path.join(root, 'lobby.txt'));
    images = { model: () => undefined, show: vi.fn() };
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('goes by the bytes, not the name', async () => {
    const result = await read('lobby.txt');
    expect(result.content).toMatch(
      /^Image lobby\.txt: image\/png, 1400 x 820 pixels, \d+ kB$/
    );
    expect(Buffer.compare(result.image, fs.readFileSync(lobby))).toBe(0);
    fs.writeFileSync(path.join(root, 'notes.png'), 'just text');
    expect(await read('notes.png')).toEqual({ content: '1| just text' });
    fs.writeFileSync(path.join(root, 'a.svg'), '<svg/>');
    expect(await read('a.svg')).toEqual({ content: '1| <svg/>' });
    expect(images.show).toHaveBeenCalledTimes(1);
  });

  it('says which model cannot see it', async () => {
    const blind = { ...images, model: () => 'qwen on lmstudio' };
    await expect(read('lobby.txt', blind)).rejects.toThrow(
      "qwen on lmstudio can't see images"
    );
    await expect(
      createReadFileTool(root).execute({ path: 'lobby.txt' })
    ).rejects.toThrow("can't see images");
  });

  it('refuses one that is too large or damaged', async () => {
    const png = fs.readFileSync(lobby);
    const tall = Buffer.from(png);
    tall.writeUInt32BE(8001, 20);
    fs.writeFileSync(path.join(root, 'tall.png'), tall);
    await expect(read('tall.png')).rejects.toThrow('too large to look at');
    const heavy = Buffer.concat([png, Buffer.alloc(3_750_000)]);
    fs.writeFileSync(path.join(root, 'heavy.png'), heavy);
    await expect(read('heavy.png')).rejects.toThrow('too large to look at');
    fs.writeFileSync(path.join(root, 'cut.png'), png.subarray(0, 900));
    await expect(read('cut.png')).rejects.toThrow('damaged or incomplete');
    expect(images.show).not.toHaveBeenCalled();
  });

  it('keeps to the path rules', async () => {
    fs.mkdirSync(path.join(root, '.git'));
    fs.copyFileSync(lobby, path.join(root, '.git/lobby.png'));
    await expect(read('.git/lobby.png')).rejects.toThrow();
    fs.symlinkSync(lobby, path.join(root, 'link.png'));
    await expect(read('link.png')).rejects.toThrow();
  });

  it('stops at the most images of a turn', () => {
    const ledger = new TurnLedger('t1');
    for (let i = 0; i < MAX_IMAGES; i++) ledger.showImage();
    expect(() => ledger.showImage()).toThrow('20 images in this turn');
  });
});
