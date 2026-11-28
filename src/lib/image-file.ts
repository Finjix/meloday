export function validateImageFile(file: File, kind: "avatar" | "photo"): string | null {
  const label = kind === "avatar" ? "头像" : "照片";
  const limit = kind === "avatar" ? 3 : 10;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type.toLowerCase())) {
    return `${label}仅支持 JPG、PNG 或 WebP。`;
  }
  if (!file.size) return "这张图片是空文件，请重新选择。";
  if (file.size > limit * 1024 * 1024) return `${label}不能超过 ${limit} MB。`;
  return null;
}
