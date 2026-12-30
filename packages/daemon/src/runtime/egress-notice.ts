import type { UserNotice } from './user-notices';
import type { NetworkUsers } from './network-users';

/** Set once the office looked whether to tell of the change. */
export const EGRESS_TOLD = 'egress_internet_only_told';

/**
 * Tells an office that had `egress` from before that it now means the internet
 * only (ADR-038). Undefined when nothing has it.
 */
export function egressNotice(
  office: boolean,
  { found }: Pick<NetworkUsers, 'found'>,
  problem: string | undefined
): UserNotice | undefined {
  const names = found.filter(f => f.network === 'egress').map(f => f.name);
  if (!office && names.length === 0) return undefined;
  const who = [
    ...(office ? ['the whole office, in `config.yaml`'] : []),
    ...names.map(name => `\`${name}\``),
  ].join(', ');
  return {
    notify: {
      kind: 'problems',
      text: 'Programs of your workers no longer reach your own network',
    },
    subject: 'The open network is now the internet only',
    markdown: [
      `You had \`execution.network: egress\` set for: ${who}. Since this version that means **the internet only**. Programs that workers run no longer reach your router, other computers or this one. Names of devices in your house don't work there either, nor does IPv6.`,
      ...(problem === undefined
        ? []
        : [`**These programs don't run at all for now.** ${problem}`]),
      'Is that fine? Then there is nothing to do. To get the old behaviour back, choose *The internet and your own network* (`own_network`) in the settings of the office or of a position, and agree to what it does.',
    ].join('\n\n'),
    metadata: { egressInternetOnly: true },
  };
}
