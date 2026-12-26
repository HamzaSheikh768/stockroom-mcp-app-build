import { htmlResponse } from "./html";

export function notFoundPage(): Response {
  // Why: The linked fallback page must remain readable on the same dark-black canvas.
  // Kyun: Linked fallback page ko bhi usi dark-black background par parhna asaan rehna chahiye.
  // Does: Gives the 404 page a black background, light text, and a visible blue return link.
  // Kya karta hai: 404 page ko black background, halka text aur saaf blue wapsi link deta hai.
  // If removed: The 404 page returns to a white background or unreadable dark text.
  // Agar hata dein: 404 page dobara white background ya mushkil se parhne wala dark text dikhayega.
  return htmlResponse(
    "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>Page not found · Stockroom MCP</title><style>html,body{min-height:100%;background:#050505}body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1.25rem;color:#f1f7ff}a{color:#7ebaff}</style></head><body><main><h1>Page not found</h1><p>This address is not a Stockroom MCP page.</p><p><a href=\"/\">Go to the server home page</a></p></main></body></html>",
    404,
  );
}

