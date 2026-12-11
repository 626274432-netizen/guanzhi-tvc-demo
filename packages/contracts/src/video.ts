/** 共享契约 v0.1。运行时输入校验见 core/src/generation/schema.ts。 */
export type VideoMode = "text" | "frames" | "reference";
export type VideoResolution = "768P" | "2K";
export type VideoRatio = "21:9" | "16:9" | "4:3" | "1:1" | "3:4" | "9:16";
export type ProviderId = "mock" | "minimax-official" | "guanzhi-meta";
export type GenerationState =
  | "accepted"
  | "submitting"
  | "submission_unknown"
  | "queued"
  | "running"
  | "saving"
  | "save_failed"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface AssetReference {
  assetId: string;
  role:
    | "first_frame"
    | "last_frame"
    | "reference_image"
    | "reference_video"
    | "reference_audio";
}

interface GenerationBase {
  prompt: string;
  resolution: VideoResolution;
  /** 当前标准 H3 为 4–15 的整数；最终由服务端能力校验。 */
  duration: number;
  /** MVP 能力上限为 1；后续由服务端决定能否开放 2/4。 */
  count: 1 | 2 | 4;
  quoteId: string;
  rightsConfirmed: true;
  policyVersion: string;
  projectId?: string;
}

export type CreateGenerationRequest = GenerationBase &
  (
    | { mode: "text"; ratio: VideoRatio; assets: [] }
    | {
        mode: "frames";
        ratio: "adaptive";
        assets: Array<AssetReference & { role: "first_frame" | "last_frame" }>;
      }
    | {
        mode: "reference";
        ratio: VideoRatio | "adaptive";
        assets: Array<
          AssetReference & {
            role: "reference_image" | "reference_video" | "reference_audio";
          }
        >;
      }
  );

export interface CapabilitySnapshot {
  version: string;
  verifiedAt: string | null;
  isMock: boolean;
  modes: VideoMode[];
  resolutions: VideoResolution[];
  durations: number[];
  ratiosByMode: Record<VideoMode, Array<VideoRatio | "adaptive">>;
  maxBatchCount: 1 | 2 | 4;
  canCancel: boolean;
  pricingVersion: string | null;
}

export interface GenerationView {
  watermarkRemoved?: boolean;
  units: number;
  pricingVersion: number | string;
  billingUnit?: string;
  settledPoints?: number | null;
  billingSnapshot?: any;
  settlementDetail?: any;
  providerTaskId?: string;
  estimatedCostFen?: number;
  officialUsage?: Record<string, number>;
  id: string;
  batchId: string;
  prompt: string;
  mode: VideoMode;
  resolution: VideoResolution;
  duration: number;
  ratio: VideoRatio | "adaptive";
  deletedAt: string | null;
  starred: boolean;
  assets?: Array<{
    assetId: string;
    role: AssetReference["role"];
    name: string;
  }>;
  state: GenerationState;
  isMock: boolean;
  createdAt: string;
  updatedAt: string;
  message?: string;
  /** 短期授权地址；isMock=true 时仅可为明确标记的示例。 */
  output?: { playbackUrl: string; expiresAt?: string; duration?: number };
  allowedActions?: Array<
    "cancel" | "retry-save" | "download" | "trash" | "restore"
  >;
}

/** 仅用于服务端 Provider 适配层；不得向浏览器暴露密钥或原始凭证。 */
export interface ProviderJob {
  providerTaskId: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  outputUrl?: string;
  usage?: Record<string, number>;
  errorCode?: string;
}

export interface VideoProvider {
  readonly id: ProviderId;
  getCapabilities(): Promise<CapabilitySnapshot>;
  /** input 为适配器内部已校验、已解析素材的请求，不是浏览器原样请求。 */
  submit(input: unknown): Promise<{ providerTaskId: string }>;
  query(providerTaskId: string): Promise<ProviderJob>;
  cancel?(providerTaskId: string): Promise<{ confirmed: boolean }>;
}
