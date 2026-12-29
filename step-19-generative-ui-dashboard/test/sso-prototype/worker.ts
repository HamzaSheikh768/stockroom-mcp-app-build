export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    return Response.json({ source: "typescript-worker-bundle", path: url.pathname });
  },
};
