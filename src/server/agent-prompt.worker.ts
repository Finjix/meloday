import { tokenHubChat } from "./tokenhub";

export function runAgentPrompt(systemPrompt: string, prompt: string): Promise<string> {
  return tokenHubChat(systemPrompt, prompt, 4096);
}
