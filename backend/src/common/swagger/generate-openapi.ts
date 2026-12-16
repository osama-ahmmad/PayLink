import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { configureApp } from '../../app.setup.js';
import { createSwaggerDocument } from './swagger.config.js';

const DEFAULT_FALLBACK_DATABASE_URL =
  'postgresql://openapi:openapi@localhost:5433/paylink?schema=public';

async function generateOpenApiSnapshot(): Promise<void> {
  if (!process.env.DATABASE_URL?.trim()) {
    process.env.DATABASE_URL = DEFAULT_FALLBACK_DATABASE_URL;
  }

  const { AppModule } = await import('../../app.module.js');
  const app = await NestFactory.create(AppModule, { logger: false });

  try {
    configureApp(app);
    const document = createSwaggerDocument(app);

    const outputPath = process.argv[2]
      ? resolve(process.cwd(), process.argv[2])
      : resolve(process.cwd(), '..', 'docs', 'openapi.json');

    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');

    const pathCount = Object.keys(document.paths ?? {}).length;
    const operationCount = Object.values(document.paths ?? {}).reduce(
      (count, pathItem) =>
        count +
        ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'].filter(
          (method) => Boolean((pathItem as Record<string, unknown>)[method]),
        ).length,
      0,
    );
    const schemaCount = Object.keys(document.components?.schemas ?? {}).length;

    console.log(
      `Generated ${outputPath} (${operationCount} operations across ${pathCount} paths, ${schemaCount} schemas)`,
    );
  } finally {
    await app.close();
  }
}

await generateOpenApiSnapshot();
