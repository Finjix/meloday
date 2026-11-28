const worker = {
  fetch(request, env) {
    return env.APP.fetch(request);
  },
};

export default worker;
