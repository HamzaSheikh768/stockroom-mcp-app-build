export default {
  fetch(): Response {
    return new Response("local-only", { status: 200 });
  },
};

