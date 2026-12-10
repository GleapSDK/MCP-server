// A resource's OAuth metadata lives under the well-known path plus the resource's own path
// (/.well-known/oauth-protected-resource/mcp). Clients that leave the resource path out ask the host root.
// A host serves one resource here, so the root answers with that resource's document.
import type { RequestHandler } from "express";

const ROOT_METADATA_PATH = "/.well-known/oauth-protected-resource";

/** Wraps a host's metadata router so the root well-known path serves the document at `resourceMetadataUrl`. */
export const withRootResourceMetadata = (
  metadataRouter: RequestHandler,
  resourceMetadataUrl: string,
): RequestHandler => {
  const metadataPath = new URL(resourceMetadataUrl).pathname;
  return (req, res, next) => {
    if (req.path === ROOT_METADATA_PATH) req.url = metadataPath;
    metadataRouter(req, res, next);
  };
};
