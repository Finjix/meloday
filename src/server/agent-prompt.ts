import { createAgentSession, createExtensionRuntime, ModelRuntime, SessionManager, SettingsManager, type ResourceLoader } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import type { Model } from "@earendil-works/pi-ai/compat";
import { assertProviderConfiguration, config } from "./config";
import { ProviderError } from "./tokenhub";

function buildResourceLoader(systemPrompt: string): ResourceLoader {
  return {
    getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => systemPrompt,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources: () => {},
    reload: async () => {},
  };
}

function tokenHubModel(): Model<"openai-completions"> {
  return {
    id: config.textModel,
    name: "DeepSeek Flash",
    api: "openai-completions",
    provider: "tokenhub",
    baseUrl: config.tokenHubBaseUrl,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 1_000_000,
    maxTokens: 4096,
    compat: {
      supportsDeveloperRole: false,
      maxTokensField: "max_tokens",
    },
  };
}

export async function runAgentPrompt(systemPrompt: string, prompt: string): Promise<string> {
  assertProviderConfiguration();
  const credentials = new InMemoryCredentialStore();
  const modelRuntime = await ModelRuntime.create({ credentials });
  modelRuntime.registerProvider("tokenhub", {
    name: "TokenHub",
    baseUrl: config.tokenHubBaseUrl,
    api: "openai-completions",
    authHeader: true,
    models: [{
      id: config.textModel,
      name: "DeepSeek Flash",
      reasoning: false,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 1_000_000,
      maxTokens: 4096,
      compat: { supportsDeveloperRole: false, maxTokensField: "max_tokens" },
    }],
  });
  await modelRuntime.setRuntimeApiKey("tokenhub", config.tokenHubApiKey);
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: true, reserveTokens: 12000, keepRecentTokens: 20000 },
    retry: { enabled: false },
  });
  const { session } = await createAgentSession({
    cwd: process.cwd(),
    model: tokenHubModel(),
    modelRuntime,
    thinkingLevel: "off",
    noTools: "all",
    resourceLoader: buildResourceLoader(systemPrompt),
    sessionManager: SessionManager.inMemory(),
    settingsManager,
  });

  let output = "";
  const unsubscribe = session.subscribe((event) => {
    if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") output += event.assistantMessageEvent.delta;
  });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      session.prompt(prompt),
      new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new ProviderError("tokenhub", 504, "文本服务响应超时。")), Math.min(config.generationTimeoutMs, 60000)); }),
    ]);
    return output;
  } finally {
    if (timeout) clearTimeout(timeout);
    unsubscribe();
    session.dispose();
  }
}
