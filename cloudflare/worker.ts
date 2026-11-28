import { DurableObject } from "cloudflare:workers";
import app from "vinext/server/fetch-handler";
import { cleanupTransientData } from "../src/server/cleanup";
import { runWithDurableStorage } from "../src/server/durable-runtime";
import { restoreGenerationAlarm, runGenerationQueueAlarm } from "../src/server/generation-queue";

interface Env {
  DATABASE: DurableObjectNamespace<MelodayDatabase>;
  ASSETS: Fetcher;
}

export class MelodayDatabase extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Imported jobs and jobs left after exhausted alarm deliveries still need a wake-up.
    ctx.blockConcurrencyWhile(() => runWithDurableStorage(ctx.storage, restoreGenerationAlarm));
  }

  fetch(request: Request): Promise<Response> {
    return runWithDurableStorage(this.ctx.storage, () =>
      app.fetch(request, this.env, { waitUntil: this.ctx.waitUntil.bind(this.ctx) })
    );
  }

  cleanup() {
    return runWithDurableStorage(this.ctx.storage, async () => {
      await restoreGenerationAlarm();
      return cleanupTransientData();
    });
  }

  alarm(): Promise<void> {
    return runWithDurableStorage(this.ctx.storage, () =>
      runGenerationQueueAlarm(at => this.ctx.storage.setAlarm(at))
    );
  }
}

const worker = {
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    await env.DATABASE.getByName("meloday").cleanup();
  },

  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (!/^\/(?:api|media|health)(?:\/|$)/.test(url.pathname)) {
      return app.fetch(request, env, ctx);
    }
    const forwarded = new Request(request);
    forwarded.headers.set("x-forwarded-host", url.host);
    forwarded.headers.set("x-forwarded-proto", url.protocol.slice(0, -1));
    forwarded.headers.set("x-real-ip", request.headers.get("cf-connecting-ip") || "unknown");
    return env.DATABASE.getByName("meloday").fetch(forwarded);
  },
};

export default worker;
