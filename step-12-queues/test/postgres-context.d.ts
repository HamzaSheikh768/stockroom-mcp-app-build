import "vitest";

declare module "vitest" {
  export interface ProvidedContext {
    postgresConnectorUrl: string;
    postgresTestOwnerUrl: string;
  }
}
