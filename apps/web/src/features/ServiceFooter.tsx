import { SERVICE_COMPANY } from "./service-brand";
import ServiceBrandLink from "./ServiceBrandLink";
export default function ServiceFooter() {
  return (
    <footer className="service-footer">
      <div>
        <span className="service-footer-mark" aria-hidden="true" />
        <ServiceBrandLink /> · 创作技术支持
      </div>
      <p>网站制作与服务提供：{SERVICE_COMPANY}</p>
      <nav aria-label="服务与隐私">
        <a href="/legal">用户协议</a>
        <span aria-hidden="true">·</span>
        <a href="/privacy">隐私与数据说明</a>
      </nav>
    </footer>
  );
}
