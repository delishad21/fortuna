export { API_TOKEN_SCOPES, DEFAULT_HERMES_SCOPES, type ApiTokenScope } from "../../shared/apiTokenScopes";

export interface ApiTokenSummary {
  id: string;
  name: string;
  scopes: string[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatedApiToken extends ApiTokenSummary {
  token: string;
}
