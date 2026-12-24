import type { Migration } from './index';

/**
 * What an analysis found unclear, to answer or dismiss like its questions.
 * Projects analyzed before keep theirs, from the stored analysis.
 */
export const migration022: Migration = {
  version: 22,
  name: 'project-ambiguities',
  statements: [
    'ALTER TABLE projects ADD COLUMN ambiguities TEXT',
    'ALTER TABLE projects ADD COLUMN dismissed TEXT',
    `UPDATE projects SET ambiguities = json_extract(analysis, '$.ambiguities')
      WHERE CASE WHEN json_valid(analysis)
        THEN json_array_length(analysis, '$.ambiguities') > 0 ELSE 0 END`,
  ],
};
