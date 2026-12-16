import { htmlResponse } from "./html";

export function notFoundPage(): Response {
  return htmlResponse(
    "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>Page not found · Stockroom MCP</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1.25rem;color:#18212b}a{color:#0759c7}</style></head><body><main><h1>Page not found</h1><p>This address is not a Stockroom MCP page.</p><p><a href=\"/\">Go to the server home page</a></p></main></body></html>",
    404,
  );
}

