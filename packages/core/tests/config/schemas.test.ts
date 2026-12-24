import { describe, it, expect } from 'vitest';
import {
  PositionSchema,
  CEOPositionSchema,
  WorkerSchema,
  TeamSchema,
  BackendsConfigSchema,
  GlobalConfigSchema,
} from '../../src/config/schemas';

describe('Configuration Schemas', () => {
  describe('PositionSchema', () => {
    it('should validate a correct position configuration', () => {
      const validPosition = {
        id: 'coder',
        name: 'Software Developer',
        description: 'Writes code',
        icon: '💻',
        default_backend: 'openai',
        default_model: 'gpt-4',
        default_brave_mode: false,
        system_prompt:
          'You are a helpful coding assistant that helps with various programming projects and provides clean, efficient code.',
        variables: [
          {
            name: 'language',
            default: 'JavaScript',
            description: 'Programming language',
          },
        ],
        tools: {
          allowed: ['read_file', 'write_file'],
          execute_code: {
            languages: ['javascript'],
            timeout: 60000,
          },
        },
        workspace: {
          sandbox_path: './workspace',
          max_size_mb: 100,
        },
        limits: {
          max_concurrent_projects: 1,
          max_context_messages: 50,
        },
      };

      const result = PositionSchema.safeParse(validPosition);
      if (!result.success) {
        console.error(
          'Validation errors:',
          JSON.stringify(result.error.issues, null, 2)
        );
      }
      expect(result.success).toBe(true);
    });

    it('defaults the step limits of a turn, and keeps them in range', () => {
      const position = {
        id: 'coder',
        name: 'Coder',
        system_prompt: 'You write code, test it and hand it in when it works.',
        tools: { allowed: ['read_file'] },
        limits: {},
      };
      expect(PositionSchema.parse(position).limits).toMatchObject({
        max_task_steps: 20,
        max_message_steps: 8,
      });
      for (const steps of [0, 101, 2.5]) {
        expect(
          PositionSchema.safeParse({
            ...position,
            limits: { max_task_steps: steps },
          }).success
        ).toBe(false);
      }
    });

    it('should reject invalid position id', () => {
      const invalidPosition = {
        id: 'Invalid ID!', // Invalid characters
        name: 'Test Position',
        system_prompt: 'You are a test position...',
      };

      const result = PositionSchema.safeParse(invalidPosition);
      expect(result.success).toBe(false);
    });

    it('should reject too short system prompt', () => {
      const invalidPosition = {
        id: 'tester',
        name: 'Test Position',
        system_prompt: 'Too short', // Less than 50 characters
      };

      const result = PositionSchema.safeParse(invalidPosition);
      expect(result.success).toBe(false);
    });
  });

  describe('CEOPositionSchema', () => {
    it('should validate a correct CEO configuration', () => {
      const validCEO = {
        id: 'ceo',
        name: 'Chief Executive Officer',
        description: 'Office manager',
        icon: '👑',
        backend: 'openai',
        model: 'gpt-4',
        user_prompt_extension: 'Focus on security.',
        system_prompt:
          'You are the CEO. Your responsibility is to manage the office and ensure all projects are completed efficiently and correctly.',
        tools: {
          allowed: ['spawn_worker', 'create_team'],
          approval_required: ['create_team'],
        },
      };

      const result = CEOPositionSchema.safeParse(validCEO);
      expect(result.success).toBe(true);
    });

    it('should reject non-ceo id', () => {
      const invalidCEO = {
        id: 'not-ceo',
        name: 'Fake CEO',
        backend: 'openai',
        model: 'gpt-4',
        system_prompt:
          'You are not the CEO. This prompt is now long enough to fail on ID instead of prompt length.',
      };

      const result = CEOPositionSchema.safeParse(invalidCEO);
      expect(result.success).toBe(false);
    });
  });

  describe('WorkerSchema', () => {
    it('should validate a correct worker configuration', () => {
      const validWorker = {
        id: 'worker-coder-123',
        name: 'Alice',
        position: 'coder',
        root_directory: '/tmp/workspace',
        team: 'team-abc-456',
        backend: 'openai',
        model: 'gpt-4',
        brave_mode: false,
        spawned_by: 'ceo' as const,
        spawned_at: '2023-01-01T00:00:00Z',
        spawn_reason: 'Project requirement',
        status: 'active' as const,
        current_project: 'project-xyz-789',
        variables: {
          language: 'TypeScript',
        },
      };

      const result = WorkerSchema.safeParse(validWorker);
      expect(result.success).toBe(true);
    });

    it('should reject invalid worker id format', () => {
      const invalidWorker = {
        id: 'invalid-id', // Wrong format
        name: 'Alice',
        position: 'coder',
        spawned_by: 'ceo' as const,
        spawned_at: '2023-01-01T00:00:00Z',
        status: 'active' as const,
      };

      const result = WorkerSchema.safeParse(invalidWorker);
      expect(result.success).toBe(false);
    });
  });

  describe('TeamSchema', () => {
    it('should validate a correct team configuration', () => {
      const validTeam = {
        id: 'team-abc-123',
        name: 'Development Team',
        project: 'Website Redesign',
        status: 'executing' as const,
        created_at: '2023-01-01T00:00:00Z',
        approved_at: '2023-01-01T01:00:00Z',
        started_at: '2023-01-01T02:00:00Z',
        members: [
          {
            worker_id: 'worker-coder-456',
            position: 'coder',
            role: 'Frontend Developer',
            responsibilities: ['UI implementation', 'API integration'],
          },
        ],
        plan: {
          version: 1,
          created_at: '2023-01-01T00:30:00Z',
          approved_at: '2023-01-01T01:30:00Z',
          phases: [
            {
              id: 'phase-1',
              name: 'Design',
              description: 'Create UI mockups',
              assigned_to: 'worker-designer-789',
              status: 'completed' as const,
              dependencies: [],
              estimated_duration: '2 days',
            },
          ],
        },
        approvals: {
          team_composition: {
            requested_at: '2023-01-01T00:15:00Z',
            approved_at: '2023-01-01T01:15:00Z',
            approved_by: 'user' as const,
          },
        },
      };

      const result = TeamSchema.safeParse(validTeam);
      expect(result.success).toBe(true);
    });
  });

  describe('BackendsConfigSchema', () => {
    it('should validate correct backends configuration', () => {
      const validBackends = {
        backends: {
          openai: {
            type: 'openai' as const,
            api_key: 'sk-1234567890abcdef',
            priority: 1,
          },
          ollama: {
            type: 'ollama' as const,
            url: 'http://localhost:11434',
            timeout: 30000,
          },
        },
      };

      const result = BackendsConfigSchema.safeParse(validBackends);
      expect(result.success).toBe(true);
    });
  });

  describe('GlobalConfigSchema', () => {
    it('should validate correct global configuration', () => {
      const validGlobalConfig = {
        names_file: './config/names.txt',
        name_collision_strategy: 'numerical_suffix' as const,
        data_directory: '~/.ai-office',
        log_directory: '~/.ai-office/log',
        default_backend: 'openai',
        max_concurrent_teams: 3,
        max_workers_per_team: 5,
        max_total_workers: 15,
        features: {
          auto_terminate_idle_workers: true,
          idle_timeout_minutes: 60,
          require_plan_approval: true,
          require_team_approval: true,
        },
        logging: {
          level: 'info' as const,
          format: 'json' as const,
          retention_days: 30,
        },
      };

      const result = GlobalConfigSchema.safeParse(validGlobalConfig);
      expect(result.success).toBe(true);
    });

    it('should default execution to an isolated runner without network', () => {
      const config = GlobalConfigSchema.parse({});
      expect(config.execution).toEqual({
        runner: 'auto',
        network: 'none',
        image: 'node:22-bookworm',
        browser_image: 'mcr.microsoft.com/playwright:v1.66.1-noble',
        memory_mb: 512,
        cpus: 1,
        pids: 256,
        max_output_bytes: 1_000_000,
        env: {},
      });
    });

    it('should reject unknown execution runners and bad env names', () => {
      expect(
        GlobalConfigSchema.safeParse({ execution: { runner: 'host' } }).success
      ).toBe(false);
      expect(
        GlobalConfigSchema.safeParse({ execution: { env: { 'A-B': 'x' } } })
          .success
      ).toBe(false);
    });
  });
});
