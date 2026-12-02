import { HashEmbedder } from '../../src/runtime/hash-embedder';

describe('HashEmbedder', () => {
  const similarity = async (a: string, b: string) => {
    const embedder = new HashEmbedder();
    const [x, y] = [await embedder.embed(a), await embedder.embed(b)];
    return x.reduce((sum, v, i) => sum + v * y[i]!, 0);
  };

  it('puts texts with the same words close, others far', async () => {
    expect(
      await similarity('Deploy the blog', 'the BLOG, deploy!')
    ).toBeCloseTo(1);
    expect(await similarity('deploy blog', 'paint fence')).toBeLessThan(0.5);
    expect(await similarity('', 'anything')).toBe(0);
  });

  it('refuses to stand in for another model', async () => {
    const embedder = new HashEmbedder();
    await expect(embedder.embed('x', 'hash')).resolves.toHaveLength(384);
    await expect(
      embedder.embed('x', 'Xenova/all-MiniLM-L6-v2')
    ).rejects.toThrow("can't embed with Xenova/all-MiniLM-L6-v2");
  });
});
