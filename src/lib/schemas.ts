import { MAX_DIARY_BODY_LENGTH } from "./types";
import { z } from "zod";
import { HttpError } from "@/server/errors";

const password = z.string({ error: "请填写密码。" }).min(8, "密码至少需要 8 位。").max(128, "密码最多可填写 128 位。");
const credentialsSchema = z.object({
  username: z.string({ error: "请填写用户名。" }).trim().min(2, "用户名至少需要 2 位。").max(24, "用户名最多可填写 24 位。"),
  password,
});

export const registerSchema = credentialsSchema.extend({
  username: z.string().min(2, "用户名至少需要 2 位。").max(8, "用户名最多只能有 8 位。"),
  confirmPassword: password,
}).refine((input) => input.password === input.confirmPassword, {
  path: ["confirmPassword"],
  message: "两次输入的密码不一致。",
});

export const loginSchema = credentialsSchema;

export const recoverySchema = credentialsSchema.extend({
  code: z.string({ error: "请填写恢复码。" }).trim().min(1, "请填写恢复码。").max(64, "请核对恢复码。"),
});

export const recoverySetupSchema = z.object({ password });

export const draftEditSchema = z.object({
  base: z.string(),
  baseRevision: z.number().int().nonnegative().optional(),
  body: z.string().max(MAX_DIARY_BODY_LENGTH, "正文最多可写 30000 字。"),
});

export const messageSchema = z.object({
  polish: z.boolean().default(true),
  clientMessageId: z.uuid("消息标识无效，请重新发送。").optional(),
  content: z.string().max(5000, "这次内容有些长，可以分几次告诉我。").refine(text => Boolean(text.trim()), "请先写下一点今天的故事。"),
});

export const regenerateSchema = z.object({
  feedback: z.string().trim().max(1000).default(""),
});

export const profileSchema = z.object({
  displayName: z.string({ error: "请填写公开昵称。" }).trim().min(1, "请填写公开昵称。").max(40, "公开昵称最多可填写 40 个字。").optional(),
  agentName: z.string({ error: "请填写称呼。" }).trim().min(1, "请填写希望 Meloday 使用的称呼。").max(24, "称呼最多可填写 24 个字。").optional(),
});

export function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "INVALID_INPUT", result.error.issues[0]?.message ?? "请求参数不正确。");
  return result.data;
}
