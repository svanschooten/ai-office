// eslint-disable-next-line @typescript-eslint/no-require-imports
const packageInfo = require('../package.json') as { version: string };

/** The version of the office: its packages are released together. */
export const OFFICE_VERSION = packageInfo.version;
