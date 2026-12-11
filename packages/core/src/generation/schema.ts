import { z } from "zod";
import { VIDEO_PROMPT_MAX_LENGTH } from "../../../contracts/src/prompt";
export const inputSchema = z
  .object({
    mode: z.enum(["text", "frames", "reference"]),
    prompt: z.string().trim().min(1).max(VIDEO_PROMPT_MAX_LENGTH),
    resolution: z.enum(["768P", "2K"]),
    duration: z.number().int().min(4).max(15),
    ratio: z.enum(["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]),
    count: z.literal(1),
    assets: z
      .array(
        z
          .object({
            assetId: z.uuid(),
            role: z.enum([
              "first_frame",
              "last_frame",
              "reference_image",
              "reference_video",
              "reference_audio",
            ]),
          })
          .strict(),
      )
      .max(15),
    rightsConfirmed: z.literal(true),
    policyVersion: z.literal("2026-09-05.4"),
  })
  .strict()
  .superRefine((v, c) => {
    if (v.mode === "text" && (v.ratio === "adaptive" || v.assets.length))
      c.addIssue({
        code: "custom",
        message: "文字模式需要明确比例且不能携带图片",
      });
    if (v.mode === "frames" && (v.ratio !== "adaptive" || !v.assets.length))
      c.addIssue({
        code: "custom",
        message: "首尾帧模式需要图片，比例跟随输入",
      });
    const count = (role: string) =>
      v.assets.filter((a) => a.role === role).length;
    if (
      v.mode === "frames" &&
      (v.assets.length > 2 ||
        v.assets.some((a) => a.role.startsWith("reference_")) ||
        count("first_frame") > 1 ||
        count("last_frame") > 1)
    )
      c.addIssue({
        code: "custom",
        message: "首尾帧每种只允许一张，不能混用参考素材",
      });
    if (
      v.mode === "reference" &&
      (!v.assets.length ||
        v.assets.some((a) => !a.role.startsWith("reference_")) ||
        count("reference_image") > 9 ||
        count("reference_video") > 3 ||
        count("reference_audio") > 3 ||
        !v.assets.some((a) => a.role !== "reference_audio"))
    )
      c.addIssue({
        code: "custom",
        message: "多参考最多 9 图、3 视频、3 音频；音频必须搭配图片或视频",
      });
    if (new Set(v.assets.map((a) => a.assetId)).size !== v.assets.length)
      c.addIssue({ code: "custom", message: "不能重复选择同一素材" });
  });
export type GenerationInput = z.infer<typeof inputSchema>;
