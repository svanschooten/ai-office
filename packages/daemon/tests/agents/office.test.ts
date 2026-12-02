import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Office } from '../../src/agents/office';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { createTestOffice } from '../../../../tests/helpers/office';

describe('Office', () => {
  let office: Office;
  let testHome: string;

  beforeEach(async () => {
    testHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-test-office-'));
    office = createTestOffice();
    await office.initialize();
  });

  afterEach(async () => {
    await office.close();
    fs.rmSync(testHome, { recursive: true, force: true });
  });

  describe('Projects', () => {
    it('should manage projects', async () => {
      const project: any = {
        id: 'project-1',
        description: 'test',
        status: 'analyzing',
        rootDirectory: path.join(testHome, 'project'),
      };
      await office.addProject(project);

      expect(office.listProjects()).toHaveLength(1);
      expect(office.getProject('project-1')).toEqual(project);

      await office.updateProject('project-1', { description: 'updated' });
      expect(office.getProject('project-1')?.description).toBe('updated');

      await office.pauseProject('project-1');
      expect(office.getProject('project-1')?.status).toBe('paused');

      await office.deleteProject('project-1');
      expect(office.listProjects()).toHaveLength(0);
    });
  });
});
