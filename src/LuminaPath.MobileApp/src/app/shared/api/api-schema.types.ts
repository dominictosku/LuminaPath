import type { components, operations, paths } from './openapi.generated';

/** All OpenAPI-documented backend paths. */
export type ApiPaths = paths;

/** All OpenAPI component schemas emitted by the .NET 10 backend. */
export type ApiSchemas = components['schemas'];

/** All OpenAPI operation descriptors. */
export type ApiOperations = operations;

/** Extracts the JSON 200 response payload type for a given OpenAPI path and HTTP method. */
export type ApiJsonResponse<
  Path extends keyof paths,
  Method extends keyof paths[Path],
> = paths[Path][Method] extends {
  responses: { 200: { content: { 'application/json': infer Payload } } };
}
  ? Payload
  : never;

/** Extracts the JSON request body type for a given OpenAPI path and HTTP method. */
export type ApiRequestBody<
  Path extends keyof paths,
  Method extends keyof paths[Path],
> = paths[Path][Method] extends {
  requestBody?: { content: { 'application/json': infer Body } };
}
  ? Body
  : never;
