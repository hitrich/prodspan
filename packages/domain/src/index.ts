import type { FastifyRequest } from "fastify";
import type { Roles } from "./enums";
export * from "./enums";
export * from "./model";
export * from "./contracts";

declare module "fastify" {
  interface FastifyRequest {
    /** Exact wire bytes. Verify signatures before consuming external request payloads. */
    rawBody?: Buffer;
  }
}

export interface Principal {
  workspace_id: string;
  user_id: string;
  role: Roles;
  agent_id?: string;
  api_key_id?: string;
  /** If present, every read or write must be confined to these workspace surface UUIDs. */
  surface_allowlist?: string[];
  scopes?: string[];
  session_id?: string;
  demo?: boolean;
}

export interface Proposal {
  entity_type: string;
  entity_id?: string | null;
  patch_ops: unknown[];
  tainted_context_warning: boolean;
  rationale: string;
  [key: string]: unknown;
}

export interface ApiHooks {
  auth(request: FastifyRequest, scope: string, write?: boolean): Principal;
  propose(actor: Principal, input: Proposal): Promise<Record<string, unknown>>;
  audit(
    actor: Principal,
    action: string,
    entity_type: string,
    entity_id: string | null,
    metadata?: object,
  ): Promise<void>;
  encrypt(value: string, workspaceId: string): Buffer;
  decrypt(value: Buffer, workspaceId: string): string;
  translateNl?(workspaceId: string, query: string): Promise<string>;
  extractChange?(workspaceId: string, text: string): Promise<unknown>;
}
