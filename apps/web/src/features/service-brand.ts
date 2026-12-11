export const SERVICE_BRAND = "云创算力";
export const SERVICE_URL = "https://www.guanzhiyunchuang.cloud";
export const SERVICE_COMPANY = "鄂尔多斯观止云创科技发展有限公司";

// Presentation only: retain original provider receipts and audit data on the server.
// Apply to system messages, never to user prompts or AI provenance in media files.
export function serviceMessage(value: string): string {
  return value
    .replace(/https?:\/\/[^\s<>"']+/gi, "服务地址")
    .replace(
      /(?:www\.)?(?:128api\.com|guanzhiyunchuang\.cloud|ghostnode\.ai-wx\.cn)(?:\/[^\s]*)?/gi,
      "云创算力",
    )
    .replace(
      /(?:MiniMax[- ]?(?:H3|M3|Meta)?|128api|GPT[- ]?5\.6[- ]?sol|gpt-image-2|Midjourney)/gi,
      "云创算力",
    )
    .replace(/Image 2/g, "标准图片");
}
