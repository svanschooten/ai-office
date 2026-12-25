import type { Migration } from './index';

/**
 * Whether the user gave a project its name, so that a new analysis leaves it.
 * For a project from before, a name that isn't the one its last analysis gave
 * is the user's.
 */
export const migration023: Migration = {
  version: 23,
  name: 'project-named-by-user',
  statements: [
    'ALTER TABLE projects ADD COLUMN named_by_user INTEGER NOT NULL DEFAULT 0',
    `UPDATE projects SET named_by_user = 1
      WHERE COALESCE(name, '') <> ''
        AND name IS NOT CASE WHEN json_valid(analysis)
          THEN json_extract(analysis, '$.formal_name') END`,
  ],
};
