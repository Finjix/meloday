const worker = {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return Response.json({ error: { code: "HTTPS_REQUIRED", message: "请通过 HTTPS 访问。" } }, { status: 403 });
      }
      url.protocol = "https:";
      return Response.redirect(url.href, 308);
    }
    return env.APP.fetch(request);
  },
};

export default worker;
