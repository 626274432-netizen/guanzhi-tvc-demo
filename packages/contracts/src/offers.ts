export const DEFAULT_OFFER_DISPLAY = {
  enabled: true,
  autoOpen: true,
  contactName: "云创客服与商务合作",
  phone: "13274734329",
  headline: "没有找到适合你的套餐？和我们聊聊。",
  description:
    "如果现有套餐暂时无法满足你的创作需求，欢迎直接联系我们，沟通使用规模、制作需求与适合你的服务方案。套餐开通、团队使用、项目合作及商务合作，均可咨询。",
};
export type OfferDisplay = typeof DEFAULT_OFFER_DISPLAY;
export type OfferCatalog = {
  display: OfferDisplay;
  revision: number;
  qrUrl: string;
  registration: { enabled: boolean; video: number; image: number };
  plans: {
    id: string;
    name: string;
    priceFen: number;
    days: number;
    videos: number;
    imageUnlimited: boolean;
  }[];
};
