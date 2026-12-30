import { describe, expect, it } from 'vitest';
import { GitConfigSchema } from '../src/config/schemas';
import { DEFAULT_SIGN_OFF, signOff, unknownVariables } from '../src/sign-off';

describe('the sign-off of a commit', () => {
  it('fills the lines in, and leaves out those with nothing to say', () => {
    expect(
      signOff(DEFAULT_SIGN_OFF, {
        'office.version': '0.7.0',
        models: 'luna',
        'project.name': 'Order form',
        workers: '',
      })
    ).toBe('Assisted-by: AI.Office 0.7.0 (luna)\nOffice-Project: Order form');
    expect(signOff('Made with care', {})).toBe('Made with care');
  });

  it('keeps a value on its line, and does not fill in what a value says', () => {
    expect(
      signOff('Project: {{ project.name }} / {{workers}}', {
        'project.name': 'A\nSigned-off-by: You\u001b[2J',
        workers: '{{cost}}',
        cost: '$1',
      })
    ).toBe('Project: A Signed-off-by: You [2J / {{cost}}');
  });

  it('refuses a variable there is none of', () => {
    expect(unknownVariables('{{models}} {{computer}}')).toEqual(['computer']);
    const refused = GitConfigSchema.safeParse({
      sign_off_template: 'By {{computer}}',
    });
    expect(refused.error?.issues[0]?.message).toContain('has no computer');
    expect(GitConfigSchema.parse({})).toEqual({
      sign_off: true,
      sign_off_template: DEFAULT_SIGN_OFF,
      signed_off_by: false,
    });
  });
});
