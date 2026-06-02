import swaggerJsdoc from 'swagger-jsdoc';
import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '../shared/logger';

const options: swaggerJsdoc.Options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'AI.Office Daemon API',
      version: '0.1.0',
      description:
        'API for interacting with the AI.Office daemon, managing projects, workers, and the office status.',
    },
    servers: [
      {
        url: 'http://localhost:5300',
        description: 'Default daemon server',
      },
    ],
  },
  apis: [
    path.join(__dirname, '../daemon/resources/*.ts'),
    path.join(__dirname, '../daemon/http-server.ts'),
  ],
};

const openapiSpecification = swaggerJsdoc(options);

const outputPath = path.join(process.cwd(), 'openapi.json');

try {
  fs.writeFileSync(outputPath, JSON.stringify(openapiSpecification, null, 2));
  Logger.info(`OpenAPI specification generated successfully at ${outputPath}`);
} catch (error) {
  Logger.error('Failed to generate OpenAPI specification', {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
}
