import { describe, expect, it } from 'vitest';
import { egressNotice } from '../../src/runtime/egress-notice';

describe('telling that egress is the internet only now', () => {
  const users = {
    found: [
      { name: 'tester', network: 'egress' as const },
      { name: 'scanner', network: 'own_network' as const },
    ],
  };

  it('says nothing to an office that had no open network', () => {
    expect(egressNotice(false, { found: [] }, undefined)).toBeUndefined();
    expect(
      egressNotice(false, { found: [users.found[1]!] }, undefined)
    ).toBeUndefined();
  });

  it('names who had it, how to get it back, and what does not run', () => {
    const notice = egressNotice(true, users, 'Nothing ran: no nft.')!;
    expect(notice.markdown).toContain('the whole office');
    expect(notice.markdown).toContain('`tester`');
    expect(notice.markdown).not.toContain('scanner');
    expect(notice.markdown).toContain('`own_network`');
    expect(notice.markdown).toContain('no nft');
  });
});
