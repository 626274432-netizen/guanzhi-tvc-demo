import { z } from "zod";
export const WATERMARK_POLICY_VERSION = "2026-09-06.1";
export const WATERMARK_TERMS = [
  "本设置仅控制本账户之后新提交的视频是否向 MiniMax 申请不添加画面中的 AI 显式水印；既有视频不受影响，不提供对已生成视频或第三方素材的抹除服务。",
  "开启功能前，我主动申请获得未添加显式标识的 AI 生成内容，并确认已经阅读和理解本规则。",
  "向抖音、视频号等网络传播平台上传或公开发布时，我会主动声明内容由 AI 生成，并使用发布平台提供的标识功能，按适用要求添加显式标识，避免公众混淆或误认。",
  "文件中的 AI 隐式标识与来源信息继续保留。我不会恶意删除、篡改、伪造或隐匿生成合成标识，不会利用该功能侵犯他人合法权益或误导公众。",
  "平台依法履行自身适用义务，不因用户确认而免除责任；我对自身的发布、传播与使用行为承担相应责任。",
  "平台记录账户标识、申请与确认时间、规则版本、任务编号和文件提供记录，相关日志至少保留六个月；日志不包含访问码或 API Key，仅管理员可以查看。",
  "开启本设置不会减免视频生成次数；若上游没有提供必要的隐式标识，平台将阻止该成片交付，并提示处理。关闭设置后，新任务恢复添加 AI 显式水印。",
];
export const watermarkSnapshotSchema = z.object({
  removeVisible: z.literal(true),
  consentId: z.uuid(),
  policyVersion: z.literal(WATERMARK_POLICY_VERSION),
});
export function shouldRemoveVisible(snapshot: unknown): boolean {
  return watermarkSnapshotSchema.safeParse(snapshot).success;
}
