/* eslint-disable no-control-regex -- terminal codes are what it removes */
/** The end of an output, without terminal codes. */
export function tail(text: string, max: number): string {
  const plain = text
    .replace(
      /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-_])/g,
      ''
    )
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
    .trim();
  return plain.length <= max ? plain : `…${plain.slice(1 - max)}`;
}
/* eslint-enable no-control-regex */
