/**
 * Writes a TypeScript client for an OpenAPI description: a type per named
 * schema and a method per operation, on top of `api/transport`. It knows the
 * parts of JSON Schema our description uses.
 */
type Schema = Record<string, unknown>;

interface Parameter {
  name: string;
  in: 'path' | 'query' | 'header';
  required: boolean;
  schema: Schema;
}

interface Operation {
  operationId: string;
  summary: string;
  parameters?: Parameter[];
  requestBody?: {
    required: boolean;
    content: {
      'application/json'?: { schema: Schema };
      'application/octet-stream'?: { schema: Schema };
    };
  };
  responses: Record<
    string,
    {
      content?: {
        'application/json'?: { schema: Schema };
        'application/octet-stream'?: { schema: Schema };
      };
    }
  >;
}

export interface ApiDescription {
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

/** Names that would hide a type TypeScript already has. */
const TAKEN: Record<string, string> = { Error: 'ErrorBody', Event: 'ApiEvent' };

const typeName = (schema: string) => TAKEN[schema] ?? schema;

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const property = (name: string) =>
  IDENTIFIER.test(name) ? name : JSON.stringify(name);

const union = (types: string[]) => Array.from(new Set(types)).join(' | ');

function objectType(schema: Schema): string {
  const properties = Object.entries(
    (schema['properties'] ?? {}) as Record<string, Schema>
  );
  const rest = schema['additionalProperties'];
  if (properties.length === 0) {
    const values =
      typeof rest === 'object' && rest !== null
        ? typeOf(rest as Schema)
        : 'unknown';
    return rest === false
      ? 'Record<string, never>'
      : `Record<string, ${values}>`;
  }
  const required = new Set((schema['required'] ?? []) as string[]);
  const fields = properties.map(([name, value]) => {
    const note = value['description'];
    const comment = typeof note === 'string' ? `/** ${note} */\n` : '';
    return required.has(name)
      ? `${comment}${property(name)}: ${typeOf(value)};`
      : `${comment}${property(name)}?: ${typeOf(value)} | undefined;`;
  });
  return `{\n${fields.join('\n')}\n}`;
}

/** The TypeScript type of a schema. */
export function typeOf(schema: Schema): string {
  const ref = schema['$ref'];
  if (typeof ref === 'string') return typeName(ref.split('/').at(-1)!);
  if ('const' in schema) return JSON.stringify(schema['const']);
  const values = schema['enum'] as unknown[] | undefined;
  if (values !== undefined) return union(values.map(v => JSON.stringify(v)));
  const choices = (schema['anyOf'] ?? schema['oneOf']) as Schema[] | undefined;
  if (choices !== undefined) return union(choices.map(typeOf));
  const all = schema['allOf'] as Schema[] | undefined;
  if (all !== undefined) return all.map(s => `(${typeOf(s)})`).join(' & ');
  const type = schema['type'];
  if (Array.isArray(type)) {
    return union(type.map(t => typeOf({ ...schema, type: t as string })));
  }
  switch (type) {
    case 'string':
      return 'string';
    case 'number':
    case 'integer':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array': {
      const item = typeOf((schema['items'] ?? {}) as Schema);
      return `Array<${item}>`;
    }
    case 'object':
      return objectType(schema);
    default:
      return 'unknown';
  }
}

const pascal = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

function method(verb: string, path: string, operation: Operation) {
  const { operationId: id, parameters = [], requestBody } = operation;
  const [status, success] =
    Object.entries(operation.responses).find(([code]) => /^2/.test(code)) ?? [];
  // A WebSocket upgrade is not a request
  if (status === undefined) return undefined;
  // A file comes back as its bytes: a client fetches it itself
  if (success?.content?.['application/octet-stream'] !== undefined) {
    return undefined;
  }
  const types: string[] = [];
  const args: string[] = [];
  const request: string[] = [];

  const inPath = parameters.filter(p => p.in === 'path');
  for (const parameter of inPath) args.push(`${parameter.name}: string`);
  const url = inPath.reduce(
    (text, { name }) =>
      text.replace(`{${name}}`, `\${encodeURIComponent(${name})}`),
    path
  );

  if (requestBody !== undefined) {
    const name = `${pascal(id)}Body`;
    const json = requestBody.content['application/json'];
    // Anything else is a file, sent as its bytes
    types.push(
      `export type ${name} = ${json === undefined ? 'Uint8Array<ArrayBuffer> | Blob' : typeOf(json.schema)};`
    );
    args.push(
      requestBody.required ? `body: ${name}` : `body: ${name} | undefined = {}`
    );
    request.push('body');
  }

  const query = parameters.filter(p => p.in === 'query');
  if (query.length > 0) {
    const name = `${pascal(id)}Query`;
    types.push(
      `export type ${name} = ${objectType({
        properties: Object.fromEntries(query.map(p => [p.name, p.schema])),
        required: query.filter(p => p.required).map(p => p.name),
      })};`
    );
    args.push(
      query.some(p => p.required) ? `query: ${name}` : `query: ${name} = {}`
    );
    request.push('query');
  }
  args.push('options: RequestOptions = {}');

  const response = `${pascal(id)}Response`;
  types.push(
    `export type ${response} = ${typeOf(success?.content?.['application/json']?.schema ?? {})};`
  );
  // The route as the API names it, for a check that looks up its schema
  const given = [...request, '...options', `route: '${path}'`].join(', ');
  const code = `/** ${operation.summary} */
${id}(${args.join(', ')}): Promise<${response}> {
return this.request('${verb.toUpperCase()}', \`${url}\`, { ${given} });
}`;
  return { types, code };
}

/** The source of the client, before formatting. */
export function generateClient(api: ApiDescription): string {
  const types = Object.entries(api.components.schemas).map(
    ([name, schema]) =>
      `export type ${typeName(name)} = ${typeOf(schema as Schema)};`
  );
  const methods: string[] = [];
  for (const [path, operations] of Object.entries(api.paths)) {
    for (const [verb, operation] of Object.entries(operations)) {
      const made = method(verb, path, operation as Operation);
      if (made === undefined) continue;
      types.push(...made.types);
      methods.push(made.code);
    }
  }
  return `// Generated from openapi.json by \`npm run generate:openapi\`; do not edit.
import { ApiTransport, RequestOptions } from './transport';

${types.join('\n\n')}

export abstract class ApiClient extends ApiTransport {
${methods.join('\n\n')}
}
`;
}
