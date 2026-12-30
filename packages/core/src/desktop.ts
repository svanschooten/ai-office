/** Opening a project's files on the computer the office runs on (ADR-029). */

/** The editors the office looks for; it starts no other program. */
export const EDITORS = {
  vscode: 'Visual Studio Code',
  cursor: 'Cursor',
  vscodium: 'VSCodium',
  zed: 'Zed',
  sublime: 'Sublime Text',
  notepadplusplus: 'Notepad++',
  kate: 'Kate',
  gnome_text_editor: 'GNOME Text Editor',
  gedit: 'gedit',
  textedit: 'TextEdit',
  notepad: 'Notepad',
} as const;

export type EditorId = keyof typeof EDITORS;
export const EDITOR_IDS = Object.keys(EDITORS) as [EditorId, ...EditorId[]];

/**
 * In the office's home, for a moment: who can read it is on the office's own
 * computer, which an address doesn't tell, as a tunnel is `localhost` too.
 */
export const DESKTOP_PROOF_FILE = 'desktop-proof';
